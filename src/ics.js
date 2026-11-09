"use strict";
/* iCalendar (.ics) builders for Google / Apple / Outlook calendars.
   Event UIDs are IDENTICAL to your breeding tracker's ("<cage>-<tag>-e125@breeding"), so re-importing updates events you already have instead of duplicating them.
   Improvements over the tracker: text is escaped (a mouseline like "Scx IRFS; c9fgfr3" no longer breaks the SUMMARY) and long lines are folded at 75 bytes. */
(function (MH) {
  const D = MH.dates, T = MH.tracker, B = MH.breeding;
  const { addDays, fmtMD, fmtWDMD, todayISO } = D;

  const icsDate = iso => iso.replace(/-/g, "");
  const esc = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  function fold(line) {
    const enc = new TextEncoder(); if (enc.encode(line).length <= 75) return line;
    const out = []; let cur = "", bytes = 0;
    for (const ch of line) { const b = enc.encode(ch).length; if (bytes + b > 75) { out.push(cur); cur = " "; bytes = 1; } cur += ch; bytes += b; }
    out.push(cur); return out.join("\r\n");
  }
  function vevent(iso, summary, desc, uid) {
    return ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${icsDate(todayISO())}T000000Z`, `DTSTART;VALUE=DATE:${icsDate(iso)}`, `DTEND;VALUE=DATE:${icsDate(addDays(iso, 1))}`,
      `SUMMARY:${esc(summary)}`, desc ? `DESCRIPTION:${esc(desc)}` : "", "END:VEVENT"].filter(Boolean).map(fold).join("\r\n");
  }
  const wrap = events => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MouseHub//Breeding//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"].join("\r\n");

  /* entry = roster entry (see tracker.roster); sel = Set of types to include, or null for all */
  function momTypes(e) {
    const m = e.rec; if (m.timed) return [...new Set(T.timedStages(m).map(st => st.lab))];
    const o = T.compute(m), t = []; if (o.e125) t.push("e125"); if (o.targetDob) t.push("target"); if (o.est) t.push("est"); if (o.wean) t.push("wean"); return t;
  }
  function eventsForEntry(e, sel) {
    const m = e.rec, tag = e.tag || "—", who = `${e.strain} / cage ${e.short} / #${tag}`, b = `${e.cageId}-${e.tag}`, ok = t => !sel || sel.has(t);
    if (m.timed) {
      return T.timedStages(m).filter(st => ok(st.lab)).map(st => vevent(st.date, `${st.lab} timed — c${e.short} #${tag}${st.male ? ` ♂${st.male}` : ""} plug ${fmtMD(st.plug)} (${e.strain})${st.confirmed ? " ✓" : ""}`, who, `${b}-${st.plug}-${st.lab}@breeding`));
    }
    const o = T.compute(m), evs = [];
    if (o.e125 && ok("e125")) evs.push(vevent(o.e125, `E12.5 check — c${e.short} #${tag} (${e.strain})`, who, `${b}-e125@breeding`));
    if (o.targetDob && ok("target")) evs.push(vevent(o.targetDob, `Target DOB — c${e.short} #${tag} (${e.strain})`, who, `${b}-dob@breeding`));
    if (o.est && ok("est")) evs.push(vevent(addDays(o.est.from, 1), `Est. delivery ${fmtMD(o.est.from)}–${fmtMD(o.est.to)} — c${e.short} #${tag}`, who, `${b}-est@breeding`));
    if (o.wean && ok("wean")) evs.push(vevent(o.wean, `Wean P21 — c${e.short} #${tag} (${e.strain})`, who, `${b}-wean@breeding`));
    return evs;
  }
  /* picks = [{mt, lab, date}] chosen in the timed-mom dialog */
  function timedPickEvents(e, picks) {
    const tag = e.tag || "—", who = `${e.strain} / cage ${e.short} / #${tag}`, b = `${e.cageId}-${e.tag}`;
    return picks.map(x => vevent(x.date, `${x.lab} timed — c${e.short} #${tag} ♂${x.mt.male || "?"}${x.mt.maleGeno ? ` (${x.mt.maleGeno})` : ""} plug ${fmtMD(x.mt.plug)} (${e.strain})${x.mt.confirmed ? " ✓" : ""}`, who, `${b}-${x.mt.plug}-${x.lab}@breeding`));
  }
  /* an item picked on the calendar (see breeding_ui calIndex) */
  function itemEvent(it) {
    const tag = it.earTag || "—", who = `${it.strain} / cage ${it.cageShort} / #${tag}`, b = `${it.cageId}-${it.earTag}`;
    if (it.type === "est") return vevent(addDays(it.from, 1), `Est. delivery ${fmtMD(it.from)}–${fmtMD(it.to)} — c${it.cageShort} #${tag} (${it.strain})`, who, `${b}-est@breeding`);
    if (/^E\d/.test(it.type)) return vevent(it.date, `${it.type} timed — c${it.cageShort} #${tag} (${it.strain})`, who, `${b}-${it.plug}-${it.type}@breeding`);
    return vevent(it.date, `${T.TYPE_LABEL[it.type] || it.type} — c${it.cageShort} #${tag} (${it.strain})`, who, `${b}-${it.type === "target" ? "dob" : it.type}@breeding`);
  }

  MH.ics = { esc, fold, vevent, wrap, momTypes, eventsForEntry, timedPickEvents, itemEvent };
})(window.MH = window.MH || {});
