"use strict";
/* Light / dark / system theme. Loaded in <head> so the right theme is applied before anything is drawn (no flash).
   The choice is kept in localStorage (browser) and — in the desktop app — in the per-computer settings file (files.js wires that up). */
(function (MH) {
  const KEY = "mousehub.theme", MODES = ["light", "dark", "system"], ICON = { light: "☀", dark: "☾", system: "◐" }, NAME = { light: "Light", dark: "Dark", system: "Match the system" };
  let mode = "light"; const listeners = [];   // light is the default
  try { const s = localStorage.getItem(KEY); if (MODES.includes(s)) mode = s; } catch (e) { /* storage may be unavailable */ }

  function apply() {
    document.documentElement.dataset.theme = mode;
    const b = document.getElementById("btnTheme");
    if (b) { b.textContent = ICON[mode]; b.title = `Theme: ${NAME[mode]} — click for ${NAME[MODES[(MODES.indexOf(mode) + 1) % MODES.length]]}`; }
  }
  function set(m, persist = true) {
    if (!MODES.includes(m)) return;
    const changed = m !== mode; mode = m; apply();
    try { localStorage.setItem(KEY, mode); } catch (e) { /* ignore */ }
    if (changed && persist) listeners.forEach(f => f(mode));
  }
  const cycle = () => set(MODES[(MODES.indexOf(mode) + 1) % MODES.length]);

  apply();
  document.addEventListener("DOMContentLoaded", () => { apply(); const b = document.getElementById("btnTheme"); if (b) b.onclick = cycle; });
  MH.theme = { get: () => mode, set, cycle, onChange: f => listeners.push(f), MODES };
})(window.MH = window.MH || {});
