"use strict";
/* Date helpers. All dates are ISO "YYYY-MM-DD" strings; Date objects are built at local noon to dodge DST.
   Ported from breeding-tracker.html so both tools agree on every date calculation. */
(function (MH) {
  const pad = n => String(n).padStart(2, "0");
  let todayOverride = null;

  function todayISO() {
    if (todayOverride) return todayOverride;
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function setToday(iso) { todayOverride = iso || null; }   // tests only
  function nowHM(d) { d = d || new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }   // local clock time "14:05" (weights are stamped with date + time)
  function parseISO(s) {
    if (!s) return null;
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  function toISO(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function addDays(iso, n) {
    const d = parseISO(iso);
    if (!d) return "";
    d.setDate(d.getDate() + n);
    return toISO(d);
  }
  function daysBetween(a, b) { return Math.round((parseISO(b) - parseISO(a)) / 86400000); }
  function ageDays(iso) {
    const d = parseISO(iso);
    return d ? Math.floor((parseISO(todayISO()) - d) / 86400000) : null;
  }
  function fmtMD(iso) { const d = parseISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : ""; }
  const WDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function fmtWDMD(iso) { const d = parseISO(iso); return d ? `${WDAYS[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}` : ""; }

  function mondayOfWeek(iso) { const d = parseISO(iso); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return toISO(d); }
  /* the first Monday AFTER the given day (today when none is given): the "Week of" of a printed list; on a Monday it is the Monday a week later */
  function nextMonday(iso) { const from = iso || todayISO(), d = parseISO(from); return addDays(from, ((8 - d.getDay()) % 7) || 7); }
  function ageStr(iso) { const a = ageDays(iso); return a == null || a < 0 ? "" : `${(a / 30.44).toFixed(1)} mo`; }
  /* calendar month arithmetic that clamps to the end of short months (Jan 31 + 1 month = Feb 28) */
  function addMonths(iso, n) {
    const d = parseISO(iso), y = d.getFullYear(), m = d.getMonth() + n, last = new Date(y, m + 1, 0).getDate();
    return toISO(new Date(y, m, Math.min(d.getDate(), last), 12, 0, 0));
  }
  /* age as whole months + whole weeks: "3M3W". Zero parts are dropped ("3M", "3W"); under a week it is days ("5d"). onISO = age on that date (default today). */
  function ageMW(dobISO, onISO) {
    if (!dobISO) return "";
    const end = onISO || todayISO(), a = parseISO(dobISO), b = parseISO(end);
    if (!a || !b || b < a) return "";
    let months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
    if (addMonths(dobISO, months) > end) months--;
    const rem = daysBetween(addMonths(dobISO, months), end), weeks = Math.floor(rem / 7), parts = [];
    if (months) parts.push(months + "M");
    if (weeks) parts.push(weeks + "W");
    return parts.length ? parts.join("") : `${rem}d`;
  }
  function fmtMDY(iso) { const d = parseISO(iso); return d ? `${pad(d.getMonth() + 1)}/${pad(d.getDate())}/${String(d.getFullYear()).slice(2)}` : ""; }
  /* loose date entry: "6/21" -> that month/day in `defYear`; "6/21/27" -> 2027; ISO passes through; null = unparseable, "" = empty */
  function parseLoose(str, defYear) {
    str = (str || "").trim(); if (!str) return "";
    let m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
    m = str.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?$/);
    if (m) { const mo = +m[1], da = +m[2]; let yr = m[3] !== undefined ? +m[3] : +defYear; if (yr < 100) yr += 2000;
      if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) return `${yr}-${pad(mo)}-${pad(da)}`; }
    return null;
  }
  function displayLoose(iso, defYear) { if (!iso) return ""; const p = iso.split("-"); if (p.length !== 3) return iso; return p[0] === String(defYear) ? `${+p[1]}/${+p[2]}` : `${+p[1]}/${+p[2]}/${p[0].slice(2)}`; }

  MH.dates = { todayISO, setToday, nowHM, parseISO, toISO, addDays, daysBetween, ageDays, fmtMD, fmtWDMD, mondayOfWeek, nextMonday, ageStr, addMonths, ageMW, fmtMDY, parseLoose, displayLoose };
})(window.MH = window.MH || {});
