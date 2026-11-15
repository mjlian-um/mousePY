"use strict";
/* MouseJ .msj reader.
   An .msj is .NET DataContractSerializer XML with object references (z:Id / z:Ref), so the same mouse can be
   defined once (e.g. inside a litter's "father") and referenced elsewhere. We resolve those references and
   return a flat, cage-centric "colony" object that the rest of the app (and the .json save file) uses.

   Colony shape:
     { format:"mousepy" (older files say "mousehub": still read), version:1, source:{...}, settings?:{...},
       strains:[{name,notes,dateCreated}],
       cages:[{id,short,prefix,type,starred,strain,dateCreated,notes,
               mice:[{uid,tag,sex:"F|M|U",dob,genotype,fur,strain,notes,motherTag,fatherTag,motherUid,fatherUid (family tree),isPregnant,isNewlyWeaned,
                      matings:[{date,hasPlug,partners:[tag],partnerUids:[uid]}],
                      weightRecords:[{date,weight,time?,source?}], injectionRecords:[{date,name}], ageReminders:[{type,age}], dateCreated}],
               litters:[{uid,dob,count,fur,motherTag,motherUid,fatherTag,fatherUid,strain,notes,dateCreated}]}],
       archive:[{uid,tag,sex,dob,genotype,fur,strain,cage,sacDate,reason,motherTag,fatherTag,motherUid,fatherUid,notes,isPregnant,matings,weightRecords,injectionRecords}] }
     A cage may also carry slot:{rack,row,col} (its place on the Rack tab; mousePY only), and settings.rackCount / rackRows / rackCols the rack size.
   NOTE: weight/injection/age-reminder record shapes come from MouseJ's class definitions; your current file has none, so that
   part of the reader is untested against real data. */
(function (MH) {
  const PREFIX_TYPE = { B: "breeding", E: "timed", F: "female", M: "male", SM: "stud" };

  function cagePrefix(id) { const m = (id || "").match(/^\*?([A-Za-z]+)/); return m ? m[1].toUpperCase() : ""; }
  function cageType(id) { return PREFIX_TYPE[cagePrefix(id)] || "other"; }
  function shortCage(id) {
    const m = (id || "").match(/(\d{3})(?=\D*$)/);
    return m ? m[1] : (id || "").replace(/^\*?[A-Za-z]+\d*_?/, "");
  }
  function cageFields(id) { return { short: shortCage(id), prefix: cagePrefix(id), type: cageType(id), starred: (id || "").startsWith("*") }; }
  const sexOf = g => (g === "Male" ? "M" : g === "Female" ? "F" : "U");
  const d10 = s => (s || "").slice(0, 10);

  function parseMsj(text, fileName) {
    // Drop namespaces and rename the prefixed attributes so plain selectors work.
    const x = text.replace(/xmlns(:\w+)?="[^"]*"/g, "")
      .replace(/z:Id/g, "zId").replace(/z:Ref/g, "zRef").replace(/i:nil/g, "inil").replace(/i:type/g, "itype");
    const doc = new DOMParser().parseFromString(x, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Could not parse .msj (invalid XML).");

    const idx = {};
    doc.querySelectorAll("[zId]").forEach(el => { idx[el.getAttribute("zId")] = el; });
    const resolve = el => { if (!el) return el; const r = el.getAttribute("zRef"); return r ? (idx[r] || el) : el; };
    const child = (el, tag) => {
      el = resolve(el); if (!el) return null;
      for (const c of el.children) if (c.localName === tag) return c;
      return null;
    };
    const field = (el, tag) => {
      const c = child(el, tag); if (!c || c.getAttribute("inil") === "true") return "";
      return (resolve(c).textContent || "").trim();
    };
    const kids = (el, tag) => { const c = child(el, tag); return c ? Array.from(c.children) : []; };
    const isNil = el => !el || el.getAttribute("inil") === "true";
    const tagOf = el => { el = resolve(el); return isNil(el) ? "" : field(el, "id"); };

    // Stable identity per XML element: the same mouse referenced from several places gets one uid.
    let uidN = 0; const uidMap = new Map();
    const uidOf = el => {
      el = resolve(el); if (isNil(el)) return "";
      if (!uidMap.has(el)) uidMap.set(el, "a" + (++uidN));
      return uidMap.get(el);
    };

    const root = doc.documentElement;

    // Family tree: MouseJ stores mother / father as references to the parent's own record. Link them to our uids — but only after everything is
    // parsed, and only for parents that still exist (live or sacrificed); a parent that was deleted keeps just its ear tag.
    const parentLinks = [];
    const linkParents = (obj, el) => { parentLinks.push([obj, "motherUid", child(el, "mother")], [obj, "fatherUid", child(el, "father")]); return obj; };

    const parseMatings = el => kids(el, "matingRecords").map(r => {
      const ps = kids(r, "MatingPartners");
      return { date: d10(field(r, "date")), hasPlug: field(r, "hasPlug") === "true",
               partners: ps.map(tagOf).filter(Boolean), partnerUids: ps.map(uidOf).filter(Boolean) };
    }).filter(r => r.date).sort((a, b) => a.date.localeCompare(b.date));

    const parseWeights = el => kids(el, "WeightRecords").map(r => ({ date: d10(field(r, "date")), weight: field(r, "weight") }));
    const parseInjections = el => kids(el, "injectionRecords").map(r => ({ date: d10(field(r, "date")), name: field(r, "name") }));
    function parseMouse(el) {
      return linkParents({
        uid: uidOf(el), tag: field(el, "id"), sex: sexOf(field(el, "gender")), dob: d10(field(el, "dob")),
        genotype: field(el, "genotype"), fur: field(el, "fur"), strain: field(el, "project"), notes: field(el, "notes"),
        motherTag: tagOf(child(el, "mother")), fatherTag: tagOf(child(el, "father")), motherUid: "", fatherUid: "",
        isPregnant: field(el, "isPregnant") === "true", isNewlyWeaned: field(el, "isNewlyWeaned") === "true",
        matings: parseMatings(el), dateCreated: d10(field(el, "DateCreated")),
        weightRecords: parseWeights(el),
        injectionRecords: parseInjections(el),
        ageReminders: kids(el, "AgeReminders").map(r => ({ type: field(r, "Type"), age: parseInt(field(r, "Age"), 10) || 0 })),
      }, el);
    }
    function parseLitter(el) {
      return linkParents({
        uid: uidOf(el), dob: d10(field(el, "dob")), count: parseInt(field(el, "count"), 10) || 0, fur: field(el, "fur"),
        motherTag: tagOf(child(el, "mother")), motherUid: uidOf(child(el, "mother")), fatherTag: tagOf(child(el, "father")), fatherUid: "",
        strain: field(el, "project"), notes: field(el, "notes"), dateCreated: d10(field(el, "DateCreated")),
      }, el);
    }

    const strains = [], cages = [];
    for (const proj of kids(root, "projects")) {
      const strain = field(proj, "id") || "(unnamed)";
      strains.push({ name: strain, notes: field(proj, "notes"), dateCreated: d10(field(proj, "DateCreated")) });
      for (const cage of kids(proj, "cages")) {
        const id = field(cage, "id");
        const c = { id, ...cageFields(id), strain, dateCreated: d10(field(cage, "DateCreated")), notes: field(cage, "notes"), mice: [], litters: [] };
        for (const a of kids(cage, "Mice")) {
          const r = resolve(a);
          if (r.getAttribute("itype") === "PupLitter") c.litters.push(parseLitter(r)); else c.mice.push(parseMouse(r));
        }
        cages.push(c);
      }
    }
    const archive = kids(root, "SacrificedMice2").map(resolve).map(el => linkParents({
      uid: uidOf(el), tag: field(el, "id"), sex: sexOf(field(el, "gender")), dob: d10(field(el, "dob")), genotype: field(el, "genotype"),
      fur: field(el, "fur"), strain: field(el, "project"), cage: field(el, "cageNum"), sacDate: d10(field(el, "SacDate")), reason: field(el, "SacReason"),
      motherTag: tagOf(child(el, "mother")), fatherTag: tagOf(child(el, "father")), motherUid: "", fatherUid: "", notes: field(el, "notes"),
      isPregnant: field(el, "isPregnant") === "true", matings: parseMatings(el), weightRecords: parseWeights(el), injectionRecords: parseInjections(el),
    }, el));
    for (const [obj, key, ref] of parentLinks) {   // known uids only (uidMap is complete now); a litter's motherUid was set above and is kept
      const r = resolve(ref); const u = isNil(r) ? "" : (uidMap.get(r) || "");
      if (u || !obj[key]) obj[key] = u;
    }

    return {
      format: FORMAT, version: 1,
      source: { kind: "msj", file: fileName || "", importedAt: new Date().toISOString(),
                lastModified: field(root, "lastModified"), lastModifiedUser: field(root, "lastModifiedUser") },
      strains, cages, archive,
    };
  }

  function colonyStats(col) {
    let mice = 0, litters = 0;
    col.cages.forEach(c => { mice += c.mice.length; litters += c.litters.length; });
    return { strains: col.strains.length, cages: col.cages.length, mice, litters, archive: col.archive.length };
  }

  const FORMAT = "mousepy", isOwnFormat = f => f === FORMAT || f === "mousehub";   // "mousehub" = data files written before the program was renamed: still opened (and saved as "mousepy" from then on)
  MH.msj = { parseMsj, colonyStats, cageType, cagePrefix, shortCage, cageFields, FORMAT, isOwnFormat };
})(window.MH = window.MH || {});
