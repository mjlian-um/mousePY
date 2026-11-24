"use strict";
/* Tiny DOM helpers shared by every screen. Strings become text nodes, so notes / tags can never inject markup. */
(function (MH) {
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    const add = k => { if (k == null || k === false) return; if (Array.isArray(k)) k.forEach(add); else e.append(k.nodeType ? k : document.createTextNode(String(k))); };
    kids.forEach(add);
    return e;
  }

  function download(name, text, mime) {
    if (MH.files && MH.files.native()) { MH.files.saveText(name, text); return; }   // desktop app: native Save dialog instead of Downloads
    const a = h("a", { href: URL.createObjectURL(new Blob([text], { type: mime || "text/plain" })), download: name });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* modal overlay; build(box, close) fills it. Escape closes. */
  function overlay(title, build, opts = {}) {
    const ov = h("div", { class: "overlay" });
    const box = h("div", { class: "modal" + (opts.wide ? " wide" : "") }, title ? h("h3", null, title) : null);
    const close = () => { ov.remove(); document.removeEventListener("keydown", onKey, true); };
    const onKey = e => {
      if (e.key !== "Escape") return;
      const all = document.querySelectorAll(".overlay"); if (all[all.length - 1] !== ov) return;   // Esc closes only the window on top (e.g. the weighing window, not the Records window under it)
      e.stopPropagation(); close();
    };
    document.addEventListener("keydown", onKey, true);
    ov.addEventListener("mousedown", e => { if (e.target === ov && !opts.sticky) close(); });
    build(box, close);
    ov.append(box); document.body.append(ov);
    const first = box.querySelector("input:not([type=checkbox]),select,textarea"); if (first) first.focus();
    return close;
  }

  /* generic form dialog.
     fields: [{key,label,type:"text|date|number|select|textarea|checkbox|custom",value,options,suggest,placeholder,required,hint,mixed, widget (custom), onchange(value) (optional)}]
     onOk(values) may throw Error(message) -> shown in the dialog, which stays open. */
  function form(title, fields, onOk, opts = {}) {
    return overlay(title, (box, close) => {
      const inputs = {}, err = h("div", { class: "form-err" }), grid = h("div", { class: "form-grid" });
      if (opts.intro) box.append(h("p", { class: "muted small" }, opts.intro));
      fields.forEach((f, i) => {
        let inp;
        if (f.type === "custom") {   // {widget:{el,get()}} — e.g. the mouse picker; value = widget.get()
          grid.append(h("div", { class: "fld pkf" }, f.label + (f.required ? " *" : ""), f.widget.el, f.hint ? h("span", { class: "hint" }, f.hint) : null));
          inputs[f.key] = { custom: f.widget };
          return;
        }
        if (f.type === "select") {
          inp = h("select", null, f.options.map(o => typeof o === "object" ? h("option", { value: o.value }, o.label) : h("option", { value: o }, o)));
        } else if (f.type === "textarea") inp = h("textarea", { rows: 3 });
        else if (f.type === "checkbox") inp = h("input", { type: "checkbox" });
        else inp = h("input", { type: f.type === "date" ? "date" : f.type === "number" ? "number" : "text", min: f.min, step: f.step });
        if (f.placeholder || f.mixed) inp.placeholder = f.mixed ? "(multiple values)" : f.placeholder;
        if (f.suggest) { const id = "dl_" + i + "_" + Math.random().toString(36).slice(2, 6); inp.setAttribute("list", id); grid.append(h("datalist", { id }, f.suggest.map(s => h("option", { value: s })))); }
        if (f.type === "checkbox") inp.checked = !!f.value; else if (f.value != null) inp.value = f.value;
        if (f.onchange) for (const ev of ["input", "change"]) inp.addEventListener(ev, () => f.onchange(f.type === "checkbox" ? inp.checked : inp.value));   // a field that another part of the dialog follows (e.g. the DOB → the father's warning)
        inputs[f.key] = inp;
        grid.append(h("label", { class: "fld" + (f.type === "checkbox" ? " chk" : "") }, f.type === "checkbox" ? [inp, f.label] : [f.label + (f.required ? " *" : ""), inp], f.hint ? h("span", { class: "hint" }, f.hint) : null));
      });
      const submit = () => {
        const vals = {};
        for (const f of fields) {
          if (f.type === "custom") {
            const v = f.widget.get();
            if (f.required && !v.length) { err.textContent = `${f.label} is required.`; return; }
            vals[f.key] = v; continue;
          }
          const el = inputs[f.key]; let v = f.type === "checkbox" ? el.checked : el.value;
          if (typeof v === "string" && f.type !== "textarea") v = v.trim();
          if (f.required && (v === "" || v == null)) { err.textContent = `${f.label} is required.`; el.focus(); return; }
          vals[f.key] = v;
        }
        try { onOk(vals, close); } catch (e) { err.textContent = e.message; return; }
        close();
      };
      box.append(grid, err, h("div", { class: "form-btns" }, h("button", { onclick: close }, "Cancel"), h("button", { class: "primary", onclick: submit }, opts.okLabel || "OK")));
      box.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.tagName !== "TEXTAREA" && e.target.tagName !== "BUTTON") { e.preventDefault(); submit(); } });
    }, { wide: !!opts.wide });
  }

  function confirmBox(title, message, okLabel, onOk, danger) {
    return overlay(title, (box, close) => {
      box.append(h("p", null, message), h("div", { class: "form-btns" }, h("button", { onclick: close }, "Cancel"),
        h("button", { class: danger ? "danger-btn" : "primary", onclick: () => { close(); onOk(); } }, okLabel || "OK")));
    });
  }

  MH.dom = { h, download, overlay, form, confirmBox };
})(window.MH = window.MH || {});
