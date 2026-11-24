"use strict";
/* Breeding-tracker data layer (ported from breeding-tracker.html).
   Breeding follow-up lives in colony.breeding, keyed by the DAM'S stable uid — so a record follows her when she is moved,
   her cage is renamed, or she is sacrificed and later restored:
     colony.breeding = { weekOf (kept for old files, no longer read: "Week of" is automatically the next Monday, MH.app.weekOf), strains:{name:{purpose,notes,collapsed}}, cages:{cageId:{notes,maleOverride}}, dams:{key:record} }
   key = dam uid · "cage:<cageId>" for a breeding cage with no dam · "man:<cageId>|<tag>" for a manually added dam.
   record = { timed, follow, plugSeen, preg, kids, plugFollow, folded, notes, weightLog:{date:grams}, sections[], plugDate, plugUnsure, pregStatus,
              pupsDob, pupsBorn, pupsCurrent, maleIntroDate, maleRecorded, maleUid, maleTag (the male put in: a mouse of the colony), plugMaleUid, plugMaleTag (the plug's male when
              not the same one), matings:[{male (ear tag), maleUid, maleGeno (a copy for the calendar), in,out,plug,confirmed,notPreg,collapsed,note}],
              hidden, manual, snap:{strain,cageId,cageShort,tag,genotype,dob}, src:{plug,pups,intro} }
   Cards are built from the live cages; a record whose dam is no longer in a breeding cage shows as "gone" (like your tracker). */
(function (MH) {
  const D = MH.dates, B = MH.breeding;
  const { addDays, todayISO, fmtMD } = D;

  const SECTIONS = [{ k: "male", label: "Male introduced" }, { k: "plug", label: "Plug date" },
    { k: "preg", label: "Pregnancy status (no/unsure plug)" }, { k: "pups", label: "Pups / DOB" }];
  const TYPE_LABEL = { e125: "E12.5 check", target: "Target DOB", est: "Est. delivery", wean: "Wean P21" };
  const TYPE_SHORT = { e125: "E12.5", target: "DOB", est: "~del", wean: "wean" };
  const TYPE_CLS = { e125: "c-e125", target: "c-target", est: "c-est", wean: "c-wean" };
  const ES_CLS = Object.fromEntries(B.ESTAGES.map(([l, , c]) => [l, c]));

  function cmpET(a, b) {
    a = (a || "").trim(); b = (b || "").trim();
    const na = parseFloat(a), nb = parseFloat(b), an = !isNaN(na), bn = !isNaN(nb);
    if (an && bn) return na - nb || a.localeCompare(b); if (an) return -1; if (bn) return 1; return a.localeCompare(b);
  }

  /* ---------- records ---------- */
  function ensureBreeding(col) {
    if (!col.breeding) col.breeding = {};
    const b = col.breeding; b.weekOf = b.weekOf || ""; b.strains = b.strains || {}; b.cages = b.cages || {}; b.dams = b.dams || {};
    return b;
  }
  function ensureRec(m) {
    if (m.sections === undefined) {
      const s = [];
      if (m.maleIntroDate || m.maleRecorded) s.push("male");
      if (m.plugDate) s.push("plug");
      if (m.pregStatus) s.push("preg");
      if (m.pupsDob || m.pupsBorn || m.pupsCurrent) s.push("pups");
      m.sections = s;
    }
    const def = { folded: false, plugUnsure: false, timed: false, follow: false, plugSeen: false, preg: false, kids: false, plugFollow: false, hidden: false, manual: false,
      notes: "", plugDate: "", pregStatus: "", pupsDob: "", pupsBorn: "", pupsCurrent: "", maleIntroDate: "", maleRecorded: false, maleUid: "", maleTag: "", plugMaleUid: "", plugMaleTag: "" };
    for (const [k, v] of Object.entries(def)) if (m[k] === undefined) m[k] = v;
    if (!Array.isArray(m.matings)) m.matings = [];
    if (!m.src || typeof m.src !== "object") m.src = {};
    // legacy single-plug timed record -> one mating chance
    if (m.timed && m.matings.length === 0 && (m.plugDate || m.maleIntroDate || m.maleOutDate || m.maleUsed)) {
      m.matings.push({ male: m.maleUsed || "", maleGeno: "", in: m.maleIntroDate || "", out: m.maleOutDate || "", plug: m.plugDate || "", confirmed: false, note: "" });
      m.plugDate = ""; m.maleIntroDate = ""; delete m.maleOutDate; delete m.maleUsed;
    }
    if (!m.weightLog || typeof m.weightLog !== "object") m.weightLog = {};
    if (Array.isArray(m.plugWeights)) { m.plugWeights.forEach((w, i) => { if (w !== "" && w != null && m.plugDate) { const d = addDays(m.plugDate, i); if (d && m.weightLog[d] == null) m.weightLog[d] = w; } }); delete m.plugWeights; }
    m.matings.forEach(mt => { if (Array.isArray(mt.weights)) { mt.weights.forEach((w, i) => { if (w !== "" && w != null && mt.plug) { const d = addDays(mt.plug, i); if (d && m.weightLog[d] == null) m.weightLog[d] = w; } }); delete mt.weights; } });
    return m;
  }

  /* ---------- stage of a cage (the horizontal selector above the weights) ----------
     "no plug/preg" · "plug+" · "preg" · "kids+". plug+, preg and kids+ are independent flags that CAN be on together (a plugged female is
     usually pregnant too; a cage with kids may still be marked preg until you clear it). "no plug/preg" is simply "all three off", and
     clicking it switches all three off. Card colours do not depend on plug+ (rule: yellow follow · purple preg · green kids · blue timed). */
  const STAGES = [["none", "no plug/preg", "no plug seen, not pregnant, no kids"], ["plugSeen", "plug+", "a plug was seen (E0.5)"], ["preg", "preg", "pregnant — colours the cage purple"], ["kids", "kids+", "pups born — colours the cage green"]];
  const stageOn = (m, k) => k === "none" ? !m.plugSeen && !m.preg && !m.kids : !!m[k];
  function setStage(m, k) {   // click on a stage: "none" clears all three, the others flip on / off on their own
    if (k === "none") { m.plugSeen = false; m.preg = false; m.kids = false; } else m[k] = !m[k];
    return STAGES.filter(([s]) => stageOn(m, s)).map(([s]) => s);
  }

  /* ---------- computed (verbatim rules from the tracker) ---------- */
  function compute(m) {
    const plug = m.plugDate || "";
    const o = { plug, plugUnsure: !!m.plugUnsure, e125: "", targetDob: "", pupsDob: m.pupsDob || "", wean: "", est: null };
    if (plug) { const f = B.fromPlug(plug); o.e125 = f.e125; o.targetDob = f.targetDob; }
    if (o.pupsDob) o.wean = B.weanDate(o.pupsDob);
    if (!o.pupsDob && (!plug || m.plugUnsure) && m.pregStatus && B.PREG_EST[m.pregStatus]) {
      const e = B.PREG_EST[m.pregStatus]; o.est = { from: addDays(todayISO(), e.from), to: addDays(todayISO(), e.to), label: e.label };
    }
    return o;
  }
  function pupCounts(m) {
    const cur = (m.pupsCurrent !== "" && m.pupsCurrent != null) ? m.pupsCurrent : m.pupsBorn;
    return (m.pupsBorn !== "" && m.pupsBorn != null) ? `${m.pupsBorn}${(cur !== "" && cur != null && cur != m.pupsBorn) ? `→${cur}` : ""}` : "";
  }
  /* The cage and the card each keep the pups (DOB + number); this tells when they disagree.  Two kinds:
       · the cage HAS a litter for this dam and it differs from the card (DOB or number)      → { mDob, mCount, dobDiff, cntDiff }
       · the cage has NO litter with the card's DOB (pups you typed on the card that the cage does not know) → same shape + noLitter:true
     (cards of timed matings have no pups of their own; a litter of the cage under another mother with the card's DOB counts as "the cage has it") */
  function pupsMismatch(m, info) {
    if (!info) return null;
    const lit = info.dam.litter, recDob = m.pupsDob || "", others = info.cage.litters;
    if (!lit) {
      if (m.timed || !recDob || others.some(l => l.dob === recDob)) return null;
      return { mDob: "", mCount: "", dobDiff: true, cntDiff: false, noLitter: true };
    }
    if (recDob && others.some(l => l.uid !== lit.uid && l.dob === recDob)) return null;   // the card follows another litter of this cage (two litters in one cage)
    const mDob = lit.dob || "", mCount = lit.count ? String(lit.count) : "";
    if (!mDob && mCount === "") return null;
    const recCount = String((m.pupsCurrent !== "" && m.pupsCurrent != null) ? m.pupsCurrent : (m.pupsBorn ?? ""));
    const dobDiff = mDob && mDob !== recDob, cntDiff = mCount !== recCount;   // both ways: the cage has a number the card lacks, or the card has one the cage does not know yet (litter added without a number)
    return (dobDiff || cntDiff) ? { mDob, mCount, dobDiff, cntDiff } : null;
  }
  /* "Update cage" = the opposite of "use cage data": what this record's pups would do to the cage.  The cage has a litter for her:
       record has a DOB    → { edit:{dob?, count?} }  the litter takes the record's DOB, and its number when the record has one (pups now, else born)
       record has no DOB   → { remove:true }          the litter would be deleted from the cage (pups that died early: you cleared the DOB)
     The cage has no litter for her:
       record has a DOB    → { add:{dob, count} }     a new litter would be created in the cage (count "" = not entered; the number is optional)
       record has no DOB, or a timed record, or the cage already has a litter with that DOB under another mother → null (nothing to send)
     `was` = the cage's litter as it is now (null when there is none). The UI always asks first and one Ctrl+Z undoes it. */
  function pupsToCage(m, info) {
    if (m.timed || !info || !info.dam) return null;
    const lit = info.dam.litter, others = info.cage.litters, dob = m.pupsDob || "";
    const cur = (m.pupsCurrent !== "" && m.pupsCurrent != null) ? m.pupsCurrent : m.pupsBorn, count = (cur === "" || cur == null) ? "" : String(cur).trim();
    if (!lit) {
      if (!dob || others.some(l => l.dob === dob)) return null;
      return { add: { dob, count }, was: null, mother: { uid: info.dam.uid || "", tag: info.dam.tag || "" } };
    }
    if (!lit.uid) return null;
    if (dob && others.some(l => l.uid !== lit.uid && l.dob === dob)) return null;
    const was = { dob: lit.dob || "", count: lit.count || 0 };
    if (!dob) return { uid: lit.uid, remove: true, was };
    const edit = {}; if (dob !== was.dob) edit.dob = dob; if (count !== "" && count !== String(was.count)) edit.count = count;
    return Object.keys(edit).length ? { uid: lit.uid, edit, was } : null;
  }
  function timedStages(m) {   // stages across ALL mating chances; not-pregnant matings contribute nothing
    const out = [];
    (m.matings || []).forEach((mt, mi) => {
      if (!mt.plug || mt.notPreg) return;
      B.ESTAGES.forEach(([lab, off, cls]) => out.push({ lab, off, cls, date: addDays(mt.plug, off), plug: mt.plug, confirmed: !!mt.confirmed, male: mt.male || "", maleGeno: mt.maleGeno || "", mi }));
    });
    return out;
  }

  /* ---------- roster: one entry per dam card ---------- */
  function damInfos(colony) {
    const out = [], seen = new Set();
    for (const cage of colony.cages) {
      if (cage.type !== "breeding" && cage.type !== "timed") continue;
      const b = B.cageBreeding(cage), maleInCage = b.males.length > 0;
      const dams = b.dams.length ? b.dams : [{ uid: "", tag: "", genotype: "", dob: "", msjPreg: false, setup: "", plug: "", e125: "", targetDob: "", litter: null }];
      for (const dam of dams) {
        const key = dam.uid || `cage:${cage.id}`; if (seen.has(key)) continue; seen.add(key);
        out.push({ key, cage, dam, maleInCage });
      }
    }
    return out;
  }
  const addSection = (m, k) => { if (!m.sections.includes(k)) m.sections.push(k); };
  /* cage data supplements a record ONLY when the record is empty and the data is new (so clearing a field sticks) */
  function supplement(rec, info, colony) {
    if (rec.timed) return;
    const d = info.dam;
    const partnerOf = r => ({ uid: ((r && r.partnerUids) || [])[0] || "", tag: ((r && r.partners) || [])[0] || "" });
    if (!rec.plugDate && d.plug && rec.src.plug !== d.plug) {
      rec.plugDate = d.plug; rec.src.plug = d.plug; addSection(rec, "plug");
      const p = partnerOf((d.matings || []).find(r => r.hasPlug && r.date === d.plug)); rec.plugMaleUid = p.uid; rec.plugMaleTag = p.tag;   // the male of that record comes along
    }
    /* The male put in.  The cage page's latest "male put in" record fills an empty "Male introduced" (date + male) — unless that mating has already produced pups (a litter in the cage,
       a weaned or sacrificed pup of hers, or the card's own pups born on or after it): then it belongs to an earlier litter and the card is left alone (its "use cage data" button still
       brings it in).  A record is looked at once (src.intro remembers it), so clearing the date on the card sticks. */
    const intros = (d.matings || []).filter(r => !r.hasPlug), lastIntro = intros[intros.length - 1];
    if (lastIntro && rec.src.intro !== lastIntro.date) {
      const date = lastIntro.date, born = x => (x.dob || "") >= date, uid = d.uid;
      const had = (info.cage.litters || []).some(born) || (!!rec.pupsDob && rec.pupsDob >= date) || (!!uid && ((colony ? colony.cages.some(c => c.mice.some(m => m.motherUid === uid && born(m))) : false) || ((colony && colony.archive) || []).some(e => e.motherUid === uid && born(e))));
      if (!rec.maleIntroDate && !had) { const p = partnerOf(lastIntro); rec.maleIntroDate = date; rec.maleUid = p.uid; rec.maleTag = p.tag; rec.maleRecorded = true; addSection(rec, "male"); }
      rec.src.intro = date;
    }
    if (!rec.pupsDob && d.litter && rec.src.pups !== d.litter.dob) {
      rec.pupsDob = d.litter.dob; rec.src.pups = d.litter.dob;
      if (rec.pupsBorn === "") rec.pupsBorn = d.litter.count ? String(d.litter.count) : "";
      if (rec.pupsCurrent === "") rec.pupsCurrent = d.litter.count ? String(d.litter.count) : "";
      addSection(rec, "pups");
    } else if (rec.pupsDob && d.litter && d.litter.dob === rec.pupsDob && rec.src.pups !== rec.pupsDob) rec.src.pups = rec.pupsDob;   // typed by hand and now the same as the cage's litter: remember the cage has it (so weaning it later clears the card)
  }
  /* The other half of "stay in step with the cage": pups that the cage no longer has.  The record's pups (DOB / born / now) are a copy of the cage's
     litter; once that litter is weaned (or removed) the card must not keep showing pups that are not there.  A record's pups are cleared when
       · the cage has NO litter with that DOB any more, and
       · the pups are known to be gone from the cage, not just changed:  they exist as weaned mice (a mouse born on that DOB whose mother is this
         dam), or the record had them from the cage (src.pups === pupsDob) and the cage has no litter at all now.
     (A cage that still has a litter of another DOB with no weaned mice for the record's DOB is a CHANGED litter, e.g. after Ctrl+Z on "Update cage":
     the record keeps what you typed and the ⚠ shows.)  Pups you typed by hand that were never in the cage are left alone.  Only the pups fields are
     cleared (and the Pups section closed): notes, plug dates and the stage buttons (kids+ ...) stay as you set them.  src.pups is reset, so if the
     litter comes back (Ctrl+Z on the wean) the record is filled again, and a NEW litter fills it as usual.  Returns true when it cleared. */
  function reconcilePups(rec, info, colony) {
    if (rec.timed || !rec.pupsDob) return false;
    if (info.cage.litters.some(l => l.dob === rec.pupsDob)) return false;           // still in the cage (any litter of the cage: conservative in multi-dam cages)
    const uid = info.dam.uid, seen = !!rec.src && rec.src.pups === rec.pupsDob;
    const weaned = !!uid && colony.cages.some(c => c.mice.some(m => m.motherUid === uid && m.dob === rec.pupsDob));
    if (!weaned && !(seen && !info.cage.litters.length)) return false;
    rec.pupsDob = ""; rec.pupsBorn = ""; rec.pupsCurrent = ""; rec.src.pups = "";
    rec.sections = rec.sections.filter(k => k !== "pups");
    return true;
  }
  /* ---------- the link between a card and the cage's mating records ----------
     On the cage page a dam's matings are records {date, hasPlug, partners, partnerUids}: one without plug = the day the male was put in, one with "Plug seen" = the plug day.
     A card holds the same two facts itself.  A SLOT is one such date + male on the card:
       regular card  → "intro" (Male introduced: date + male) and "plug" (Plug date + the male, which is the introduced one unless you picked another)
       timed card    → for every mating chance an "intro" (in) and a "plug" slot, both with that chance's male
     Its cage side is the record of the same kind (plug / no plug) on the same date.  matingPlan says how the two stand:
       ok       the cage has that record and the male is one of its partners
       missing  a date and a male on the card, no such record in the cage            → "Add to cage"
       needmale a date but no male picked on the card                                → pick the male
       partner  the cage has the record, but with other partners than the male here → "Update cage" / "use cage data"
       empty    no date on the card (the cage's latest record of that kind comes along as `last`)
     `other` = the cage's latest record of that kind when it is on another date than the card (for "use cage data"). */
  function matingSlots(m) {
    const mk = (uid, tag) => (uid || tag ? { uid: uid || "", tag: tag || "" } : null), out = [];
    if (m.timed) (m.matings || []).forEach((mt, i) => {
      const male = mk(mt.maleUid, mt.male);
      out.push({ id: `t${i}in`, kind: "intro", date: mt.in || "", male, store: mt, key: "in", n: i + 1 }, { id: `t${i}plug`, kind: "plug", date: mt.plug || "", male, store: mt, key: "plug", n: i + 1 });
    });
    else {
      const intro = mk(m.maleUid, m.maleTag);
      out.push({ id: "intro", kind: "intro", date: m.maleIntroDate || "", male: intro, store: m, key: "maleIntroDate" }, { id: "plug", kind: "plug", date: m.plugDate || "", male: mk(m.plugMaleUid, m.plugMaleTag) || intro, store: m, key: "plugDate" });
    }
    return out;
  }
  function matingPlan(slot, dam) {
    const recs = (dam && dam.matings) || [], plug = slot.kind === "plug", same = recs.filter(r => !!r.hasPlug === plug), last = same[same.length - 1] || null;
    if (!slot.date) return { state: "empty", last };
    const hit = same.find(r => r.date === slot.date), other = last && last.date !== slot.date ? last : null;
    if (!hit) return { state: slot.male ? "missing" : "needmale", other };
    if (!slot.male) return { state: "needmale", rec: hit, other };
    const m = slot.male, ok = m.uid ? (hit.partnerUids || []).includes(m.uid) : (hit.partners || []).includes(m.tag);
    return { state: ok ? "ok" : "partner", rec: hit, other };
  }
  /* The male on a card is a link to a mouse of the colony (his uid), plus copies of his ear tag and genotype so the calendar text and the male-usage table work without the colony.
     Every time the roster is built the copies are brought up to date (re-tagged, new genotype), and a male that was only typed as an ear tag (older records, or a cage record that
     has a tag but no uid) is linked when exactly one male of the dam's mouseline has that tag. */
  function refreshMales(rec, colony) {
    const P = MH.pick; if (!P) return;
    const strain = (rec.snap && rec.snap.strain) || "";
    const link = (uid, tag) => {
      if (uid) { const x = P.lookup(colony, uid); return x ? { uid, tag: x.tag || tag, geno: x.genotype || "" } : { uid, tag, geno: "" }; }
      if (!tag) return { uid: "", tag: "", geno: "" };
      const r = P.resolve(colony, tag, "", { sex: "M", strain }), x = r.uid ? P.lookup(colony, r.uid) : null;
      return { uid: r.uid, tag: r.tag || tag, geno: x ? x.genotype || "" : "" };
    };
    if (rec.maleUid || rec.maleTag) { const x = link(rec.maleUid, rec.maleTag); rec.maleUid = x.uid; rec.maleTag = x.tag; }
    if (rec.plugMaleUid || rec.plugMaleTag) { const x = link(rec.plugMaleUid, rec.plugMaleTag); rec.plugMaleUid = x.uid; rec.plugMaleTag = x.tag; }
    (rec.matings || []).forEach(mt => {
      if (!mt.maleUid && !mt.male) return;
      const x = link(mt.maleUid || "", mt.male || ""); mt.maleUid = x.uid; mt.male = x.tag; if (x.uid && x.geno) mt.maleGeno = x.geno;
    });
  }
  function recordFor(colony, info) {
    const br = ensureBreeding(colony);
    const snap = { strain: info.cage.strain, cageId: info.cage.id, cageShort: info.cage.short, tag: info.dam.tag, genotype: info.dam.genotype, dob: info.dam.dob };
    let rec = br.dams[info.key];
    if (!rec) rec = br.dams[info.key] = ensureRec({ timed: info.cage.type === "timed", snap }); else { ensureRec(rec); rec.snap = snap; }
    reconcilePups(rec, info, colony);   // first: pups that were weaned / removed go, so a newer litter of the cage can fill the record in the same pass
    supplement(rec, info, colony);
    refreshMales(rec, colony);
    return rec;
  }
  function roster(colony, opts = {}) {
    const br = ensureBreeding(colony), infos = damInfos(colony), live = new Set(infos.map(i => i.key)), out = [];
    for (const info of infos) {
      const rec = recordFor(colony, info);
      out.push({ key: info.key, strain: info.cage.strain, cageId: info.cage.id, short: info.cage.short, tag: info.dam.tag, genotype: info.dam.genotype, dob: info.dam.dob, rec, info, gone: false, manual: !!rec.manual });
    }
    for (const [key, rec0] of Object.entries(br.dams)) {
      if (live.has(key)) continue;
      const rec = ensureRec(rec0), s = rec.snap || {};
      out.push({ key, strain: s.strain || "(unknown)", cageId: s.cageId || "", short: s.cageShort || (s.cageId ? MH.msj.shortCage(s.cageId) : "?"), tag: s.tag || "", genotype: s.genotype || "", dob: s.dob || "", rec, info: null, gone: !rec.manual, manual: !!rec.manual });
    }
    return opts.showHidden ? out : out.filter(e => !e.rec.hidden);
  }
  function strainNames(colony, entries) {
    const set = new Set(colony.cages.map(c => c.strain)); Object.keys(ensureBreeding(colony).strains).forEach(n => set.add(n)); entries.forEach(e => set.add(e.strain)); return [...set];
  }
  const cageMale = (colony, e) => { const o = (ensureBreeding(colony).cages[e.cageId] || {}).maleOverride; return o == null ? !!(e.info && e.info.maleInCage) : o; };

  /* ---------- calendar events ---------- */
  function collectEvents(entries) {
    const evs = [];
    for (const e of entries) {
      if (e.gone) continue;
      const m = e.rec, o = compute(m), tag = `c${e.short} #${e.tag}`;
      if (m.timed) {
        timedStages(m).forEach(st => evs.push({ date: st.date, type: st.lab, plug: st.plug, cls: st.cls, tent: (!st.confirmed && st.lab !== "E12.5"), strain: e.strain, cageShort: e.short, cageId: e.cageId, earTag: e.tag, short: st.lab,
          id: `${e.cageId}|${e.tag}|${st.plug}|${st.lab}`, entry: e,
          text: `${tag} · ${st.lab} (plug ${fmtMD(st.plug)}${st.male ? ` ♂${st.male}${st.maleGeno ? ` ${st.maleGeno}` : ""}` : ""}, ${e.strain})${st.confirmed ? " ✓ confirmed" : " — target/unconfirmed"}` }));
        continue;
      }
      const push = (date, type) => evs.push({ date, type, cls: TYPE_CLS[type], strain: e.strain, cageShort: e.short, cageId: e.cageId, earTag: e.tag, short: TYPE_SHORT[type], id: `${e.cageId}|${e.tag}|${type}`, entry: e, text: `${tag} · ${TYPE_LABEL[type]} (${e.strain})` });
      if (o.e125) push(o.e125, "e125");
      if (o.targetDob) push(o.targetDob, "target");
      if (o.wean) push(o.wean, "wean");
    }
    return evs;
  }
  function collectEstRanges(entries) {
    const rs = [];
    for (const e of entries) {
      if (e.gone) continue; const o = compute(e.rec);
      if (o.est) rs.push({ from: o.est.from, to: o.est.to, strain: e.strain, cageShort: e.short, cageId: e.cageId, earTag: e.tag, id: `${e.cageId}|${e.tag}|est`, text: `c${e.short} #${e.tag} · est delivery ${fmtMD(o.est.from)}–${fmtMD(o.est.to)} (${e.strain})` });
    }
    return rs;
  }
  function maleUsage(entries) {
    const males = {};
    for (const e of entries) {
      if (e.gone || !e.rec.timed) continue;
      for (const mt of e.rec.matings) {
        const male = (mt.male || "").trim(); if (!male) continue;
        const g = males[male] || (males[male] = { tag: male, geno: mt.maleGeno || "", last: "", count: 0, users: new Set() });
        if (mt.maleGeno && !g.geno) g.geno = mt.maleGeno;
        g.count++;
        const d = [mt.plug, mt.out, mt.in].filter(Boolean).sort().pop() || ""; if (d > g.last) g.last = d;
        g.users.add(`c${e.short} #${e.tag || "—"}`);
      }
    }
    return Object.values(males).sort((a, b) => (b.last || "").localeCompare(a.last || "") || a.tag.localeCompare(b.tag));
  }
  /* to-do list for the Cages tab: overdue weans (litter still in its cage) + everything due within `horizon` days */
  function upcoming(colony, horizon = 21) {
    const today = todayISO(), end = addDays(today, horizon), overdue = [], items = [];
    for (const ev of collectEvents(roster(colony))) {
      const who = ev.earTag ? `#${ev.earTag} ` : "", e = ev.entry;
      const kind = ev.type === "target" ? "dob" : ev.type === "e125" || ev.type === "E12.5" ? "e125" : ev.type === "wean" ? "wean" : "es";
      const label = kind === "wean" ? "WEAN" : kind === "dob" ? "DOB" : kind === "e125" ? "E12.5" : ev.type;
      const text = kind === "wean" ? `${who}wean P21${pupCounts(e.rec) ? ` · ${pupCounts(e.rec)} pups` : ""} (born ${fmtMD(e.rec.pupsDob)})`
        : kind === "dob" ? `${who}target DOB (plug ${fmtMD(e.rec.plugDate)})` : kind === "e125" ? `${who}E12.5 check${e.rec.timed ? "" : ` (plug ${fmtMD(e.rec.plugDate)})`}` : `${who}${ev.type} timed${ev.tent ? " · unconfirmed" : ""}`;
      const it = { cageId: ev.cageId, short: ev.cageShort, strain: ev.strain, kind, label, date: ev.date, text };
      if (kind === "wean" && ev.date < today && e.info && e.info.dam.litter) overdue.push(it);
      else if (ev.date >= today && ev.date <= end) items.push(it);
    }
    overdue.sort((a, b) => a.date.localeCompare(b.date));
    items.sort((a, b) => a.date.localeCompare(b.date) || a.short.localeCompare(b.short));
    return { overdue, items };
  }

  /* ---------- plain-text status (print worksheet) ---------- */
  function plainStatus(m) {
    const o = compute(m), parts = [];
    if (m.timed) {
      parts.push("TIMED");
      const plugged = m.matings.filter(x => x.plug && !x.notPreg);
      if (plugged.length) plugged.forEach(x => parts.push(`${x.male ? "♂" + x.male + (x.maleGeno ? ` (${x.maleGeno})` : "") + " " : ""}plug ${fmtMD(x.plug)} → E12.5 ${fmtMD(addDays(x.plug, 12))}, E14.5 ${fmtMD(addDays(x.plug, 14))}, E16.5 ${fmtMD(addDays(x.plug, 16))}, E19.5 ${fmtMD(addDays(x.plug, 19))}${x.confirmed ? " ✓" : ""}`));
      else { const inCage = m.matings.filter(x => x.in && !x.notPreg); parts.push(inCage.length ? `${inCage.length} mating set-up, no plug` : "no mating / not pregnant"); }
      const np = m.matings.filter(x => x.notPreg).length; if (np) parts.push(`${np} not pregnant ✗`);
      return parts.join("; ");
    }
    if (o.pupsDob) { const c = pupCounts(m); parts.push(`DOB ${fmtMD(o.pupsDob)}${c ? `, ${c}` : ""}, wean ${fmtMD(o.wean)}`); }
    else {
      if (o.plug) parts.push(`plug${o.plugUnsure ? "?" : ""} ${fmtMD(o.plug)} → E12.5 ${fmtMD(o.e125)}, target DOB ${fmtMD(o.targetDob)}`);
      if (o.est) parts.push(`${o.plug ? "alt " : ""}est DOB ${fmtMD(o.est.from)}–${fmtMD(o.est.to)} [${o.est.label}]`);
    }
    if (m.maleRecorded && m.maleIntroDate && !o.plug && !o.pupsDob) parts.push(`male in ${fmtMD(m.maleIntroDate)}`);
    return parts.join("; ");
  }

  /* records are created automatically for every dam; only count the ones you have actually edited (used to decide whether an import would overwrite your work) */
  const pristine = r => !r.notes && !r.follow && !r.plugSeen && !r.preg && !r.kids && !r.plugFollow && !r.manual && !r.hidden && !r.matings.length && !Object.keys(r.weightLog).length
    && !r.pregStatus && !r.plugUnsure && (r.plugDate || "") === (r.src.plug || "") && (r.pupsDob || "") === (r.src.pups || "")
    && ((!r.maleIntroDate && !r.maleRecorded && !r.maleUid) || (!!r.maleIntroDate && r.maleIntroDate === r.src.intro)) && (!r.plugMaleUid || (!!r.plugDate && r.plugDate === r.src.plug));   // the male put in / the plug's male count as yours only when they are not just a copy of the cage's mating record
  function meaningfulCount(colony) { return Object.values(ensureBreeding(colony).dams).filter(r => !pristine(ensureRec(r))).length; }

  /* ---------- mutations used by the UI ---------- */
  function addManualDam(colony, strain, short, tag, genotype) {
    const br = ensureBreeding(colony), cageId = `B_${short}`, key = `man:${cageId}|${tag}`;
    if (br.dams[key] || damInfos(colony).some(i => i.cage.id === cageId && i.dam.tag === tag)) throw new Error("That cage / ear tag is already tracked.");
    br.dams[key] = ensureRec({ manual: true, snap: { strain, cageId, cageShort: short, tag, genotype: genotype || "", dob: "" } });
    br.strains[strain] = br.strains[strain] || { purpose: "", notes: "", collapsed: false }; return key;
  }
  function removeEntry(colony, e) {   // live dam -> hide (cage data is untouched); gone / manual -> delete the record
    const br = ensureBreeding(colony);
    if (e.info && !e.manual) br.dams[e.key].hidden = true; else delete br.dams[e.key];
  }

  /* re-opening an .msj: carry your breeding records over to the new colony (match cage + tag, else the same tag moved within the mouseline) */
  function carryBreeding(old, fresh) {
    const ob = old && old.breeding; if (!ob || !Object.keys(ob.dams || {}).length) return 0;
    const nb = ensureBreeding(fresh); nb.weekOf = ob.weekOf || ""; nb.strains = ob.strains || {}; nb.cages = ob.cages || {};
    const infos = damInfos(fresh); let n = 0;
    for (const [key, rec] of Object.entries(ob.dams)) {
      const s = rec.snap || {};
      const hit = rec.manual ? null : infos.find(i => i.cage.id === s.cageId && i.dam.tag === s.tag) || (s.tag ? infos.find(i => i.dam.tag === s.tag && i.cage.strain === s.strain && !(i.key in ob.dams)) : null);
      const nk = hit ? hit.key : key; if (!(nk in nb.dams)) { nb.dams[nk] = rec; n++; }
    }
    return n;
  }

  /* ---------- import a breeding-tracker .json (cage id + ear tag -> dam uid) ---------- */
  const isTrackerJson = o => !!o && !MH.msj.isOwnFormat(o.format) && Array.isArray(o.strains) && o.strains.every(s => Array.isArray(s.cages));
  function importTrackerJson(colony, obj) {
    const br = { weekOf: obj.weekOf || "", strains: {}, cages: {}, dams: {} }, infos = damInfos(colony);
    let moms = 0, matched = 0, moved = 0;
    const used = new Set(), pending = [];
    for (const s of obj.strains) {
      br.strains[s.name] = { purpose: s.purpose || "", notes: s.notes || "", collapsed: !!s.collapsed };
      for (const c of s.cages) {
        br.cages[c.cageId] = { notes: c.notes || "", maleOverride: c.maleOverride == null ? null : !!c.maleOverride };
        for (const m of c.moms || []) {
          moms++;
          const { earTag, genotype, dob, fromMsj, msjSetup, msjPupsDob, msjPupsCount, msjPreg, gone, lastEdited, matingRecords, ...rest } = m;
          const rec = ensureRec(structuredClone(rest));
          if (msjPupsDob) rec.src.pups = msjPupsDob;   // the litter the old tracker had already seen: pups you cleared there stay cleared here (only a NEW litter fills them again)
          const hit = infos.find(i => i.cage.id === c.cageId && i.dam.tag === (earTag || ""));
          rec.snap = { strain: s.name, cageId: c.cageId, cageShort: c.cageShort || MH.msj.shortCage(c.cageId), tag: earTag || "", genotype: genotype || "", dob: dob || "" };
          if (hit) { br.dams[hit.key] = rec; used.add(hit.key); matched++; } else pending.push(rec);
        }
      }
    }
    /* second chance for a mom whose cage + tag found nothing: she was MOVED to another cage after the tracker was saved (e.g. a plugged female separated
       into a new cage). Same ear tag + same mouseline, only when that is unambiguous and no other record already owns the dam. Otherwise she stays a 'gone' card. */
    for (const rec of pending) {
      const tag = rec.snap.tag, cand = tag ? infos.filter(i => i.dam.tag === tag && i.cage.strain === rec.snap.strain && !used.has(i.key)) : [];
      if (cand.length === 1 && !pending.some(o => o !== rec && o.snap.tag === tag && o.snap.strain === rec.snap.strain)) { used.add(cand[0].key); br.dams[cand[0].key] = rec; matched++; moved++; }
      else br.dams[`orph:${rec.snap.cageId}|${tag}`] = rec;
    }
    colony.breeding = br; return { moms, matched, gone: moms - matched, moved };
  }

  MH.tracker = { SECTIONS, STAGES, stageOn, setStage, TYPE_LABEL, TYPE_SHORT, TYPE_CLS, ES_CLS, cmpET, ensureBreeding, ensureRec, compute, pupCounts, pupsMismatch, pupsToCage, reconcilePups, matingSlots, matingPlan, timedStages, damInfos, recordFor, roster, strainNames, cageMale,
    collectEvents, collectEstRanges, maleUsage, upcoming, plainStatus, meaningfulCount, addManualDam, removeEntry, carryBreeding, isTrackerJson, importTrackerJson };
})(window.MH = window.MH || {});
