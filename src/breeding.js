"use strict";
/* Breeding rules, ported from breeding-tracker.html.
     plug (E0.5) + 12 = E12.5 check, + 19 = target DOB; litter DOB + 21 = wean (P21).
     A "dam" in a breeding cage = tagged female, or pregnant, or has mating records, or an untagged adult (>= 42 d) that is not newly weaned.
     An adult male = male >= 42 days old (the tracker's rule; MouseJ's own male mating age is 56 — see MOUSEJ_FEATURES.md).
     Timed (E) cages: plug dates are NOT taken from mating records (you record those yourself in the Breeding tab). */
(function (MH) {
  const { addDays, ageDays, todayISO, daysBetween } = MH.dates;

  const OFFSET = { E125: 12, TARGET_DOB: 19, WEAN: 21 };
  const MALE_ADULT_DAYS = 42;
  const ESTAGES = [["E12.5", 12, "c-es-a"], ["E14.5", 14, "c-es-b"], ["E16.5", 16, "c-es-c"], ["E19.5", 19, "c-es-d"]];
  const PREG_EST = { wk1_2: { label: "1.5–2 wk", from: 5, to: 9 }, wk2_3: { label: "2–3 wk", from: 0, to: 6 } };

  function fromPlug(plug) {
    return plug ? { e125: addDays(plug, OFFSET.E125), targetDob: addDays(plug, OFFSET.TARGET_DOB) } : { e125: "", targetDob: "" };
  }
  function weanDate(dob) { return dob ? addDays(dob, OFFSET.WEAN) : ""; }
  function stages(plug) { return ESTAGES.map(([label, offset, cls]) => ({ label, offset, cls, date: addDays(plug, offset) })); }

  const isAdultMale = m => m.sex === "M" && (ageDays(m.dob) ?? 0) >= MALE_ADULT_DAYS;
  function isDam(m) {
    if (m.sex !== "F") return false;
    if (m.tag) return true;
    if (m.isPregnant) return true;
    if (m.matings.length > 0) return true;
    const a = ageDays(m.dob);
    return a != null && a >= MALE_ADULT_DAYS && !m.isNewlyWeaned;
  }

  /* wean state of a litter that is still in the cage (weaning removes the litter) */
  function litterInfo(l) {
    const wean = weanDate(l.dob);
    const left = wean ? daysBetween(todayISO(), wean) : null;   // negative = overdue
    return { uid: l.uid || "", dob: l.dob, count: l.count, motherTag: l.motherTag, motherUid: l.motherUid || "", fatherTag: l.fatherTag || "", wean, daysToWean: left,
             state: left == null ? "" : left < 0 ? "overdue" : left <= 3 ? "due" : "ok" };
  }

  /* what the cage data alone tells us about a breeding cage */
  function cageBreeding(cage) {
    const timed = cage.type === "timed";
    const males = cage.mice.filter(isAdultMale).map(m => m.tag);
    const litters = cage.litters.map(litterInfo).sort((a, b) => b.dob.localeCompare(a.dob));
    const dm = cage.mice.filter(isDam);
    const pick = d => {   // litter of this dam: by mother id, else the newest litter if she is the only dam
      const mine = litters.filter(l => (l.motherUid ? l.motherUid === d.uid : (d.tag && l.motherTag === d.tag)));
      if (mine[0]) return mine[0];
      return dm.length === 1 && litters[0] ? litters[0] : null;
    };
    const dams = dm.map(m => {
      const setup = m.matings.length ? m.matings[0].date : "";
      const plug = (m.matings.find(r => r.hasPlug) || {}).date || "";
      return { uid: m.uid, tag: m.tag, genotype: m.genotype, dob: m.dob, msjPreg: m.isPregnant, setup, plug, ...fromPlug(plug), litter: pick(m), matings: m.matings || [] };   // matings: her mating records of the cage page (the Breeding card links to them)
    });
    return { timed, males, dams, litters };
  }

  MH.breeding = { OFFSET, MALE_ADULT_DAYS, ESTAGES, PREG_EST, fromPlug, weanDate, stages, isAdultMale, isDam, litterInfo, cageBreeding };
})(window.MH = window.MH || {});
