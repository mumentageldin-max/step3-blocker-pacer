/* EEG · Libenson core: the book, the study blocks, the saved state with its merge, and the "page I'm on" card.
   One copy for the EEG page (eeg.html) and the Home page (home.html). The state is the caller's: every function takes it. */
window.EegCore = (() => {
"use strict";
const P = window.Pacer, esc = P.esc;
const KEY = "step3pacer.eeg.v1";

/* ---------- the book (2nd edition, 2024; titles as Elsevier lists them) ---------- */
const CH = [
  [1, "Introduction to Electroencephalography", "مقدمة في تخطيط كهربية الدماغ"],
  [2, "Visual Analysis of the EEG: Wakefulness, Drowsiness, and Sleep", "القراءة البصرية للتخطيط: اليقظة والنعاس والنوم"],
  [3, "Introduction to Commonly Used Terms in Electroencephalography", "المصطلحات الشائعة في تخطيط الدماغ"],
  [4, "Electroencephalographic Localization", "تحديد موضع النشاط في التخطيط"],
  [5, "Electroencephalographic Electrodes, Channels, and Montages and How They Are Chosen", "الأقطاب والقنوات والمونتاج وكيف نختارها"],
  [6, "Electroencephalographic Artifacts", "الإشارات الدخيلة (الشوائب) في التخطيط"],
  [7, "Filters in the Electroencephalogram", "المرشِّحات (الفلاتر) في التخطيط"],
  [8, "The Structure and Philosophy of the EEG Report", "بناء تقرير التخطيط وفلسفته"],
  [9, "The Abnormal EEG", "التخطيط غير الطبيعي"],
  [10, "The EEG in Epilepsy", "التخطيط في الصرع"],
  [11, "Normal Variants in the Electroencephalogram", "المتغيرات الطبيعية في التخطيط"],
  [12, "EEG Patterns in Stupor and Coma", "أنماط التخطيط في الذهول والغيبوبة"],
  [13, "The Electroencephalogram of the Newborn", "تخطيط دماغ حديثي الولادة"],
  [14, "A Brief Introduction to Invasive EEG Monitoring for Epilepsy Surgery", "مقدمة موجزة في المراقبة الغازية لجراحة الصرع"]
];
const CHC = ["#2458D6", "#0A7C84", "#7A3DB8", "#B86E00", "#167A4E", "#B4307E", "#B8262F"];      // a colour per chapter, in turn
const chColor = n => CHC[(n - 1) % CHC.length];
const chTitle = n => (CH[n - 1] || [n, "Chapter " + n, ""])[1];
const chAr = n => (CH[n - 1] || [n, "", ""])[2];

/* ---------- the blocks (as on his calendar) ---------- */
const FIRST_SAT = "2026-12-12", FIRST_DAY = "2026-12-12", LAST_DAY = "2027-06-30", WEEKS_FROM = "2026-12-07";
const KIND = {
  section: { name: "One section", min: 30, at: [20, 0] },
  finish:  { name: "Finish the chapter", min: 90, at: [14, 0] },
  newch:   { name: "New chapter", min: 150, at: [9, 0] },
  extra:   { name: "Extra session", min: 30, at: null }
};
const KCLS = { section: "k-section", finish: "k-finish", newch: "k-new", extra: "k-extra", warm: "k-warm" };
const LETTER = { section: "S", finish: "F", newch: "N", extra: "+" };
function dayDate(key) { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); }
function keyOf(d) { return P.todayKey(d); }
function addDays(key, n) { const d = dayDate(key); d.setDate(d.getDate() + n); return keyOf(d); }
function daysBetween(a, b) { return Math.round((dayDate(b) - dayDate(a)) / 86400000); }
function planFor(key) {                                   // → { kind, min, at, warm } or null
  if (key < FIRST_DAY || key > LAST_DAY) return null;
  const wd = dayDate(key).getDay();
  if (wd === 6) { const n = daysBetween(FIRST_SAT, key); if (n >= 0 && n % 14 === 0) return { kind: "newch", min: 150, at: KIND.newch.at, warm: key === FIRST_SAT }; return null; }
  if (wd === 1 && key >= "2026-12-14") return { kind: "finish", min: 90, at: KIND.finish.at };
  if ((wd === 2 || wd === 3 || wd === 4) && key >= "2026-12-15") return { kind: "section", min: 30, at: KIND.section.at };
  return null;
}
function nextPlan(fromKey) { for (let i = 0; i < 21; i++) { const k = addDays(fromKey, i); const p = planFor(k); if (p) return { key: k, plan: p }; } return null; }
function clockOf(at) { if (!at) return ""; const h = at[0], m = at[1]; return ((h + 11) % 12 + 1) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM"); }
function dayName(key, long) { return dayDate(key).toLocaleDateString(undefined, long ? { weekday: "long", month: "short", day: "numeric" } : { weekday: "short" }); }
const study = () => P.studyDay(Date.now());                // the day turns at 4:00 AM, like the rest of the pacer

/* ---------- state ---------- */
function blank() {
  return { v: 1, chapters: { "1": { done: true, upd: 1 }, "2": { done: true, upd: 1 } },        // read in the autumn; untick if you want them back
    notes: {}, cur: null, curUpd: 0, sessions: [], gone: {}, skips: {}, run: null, runUpd: 0, page: null, pageUpd: 0,                       // page: { n, ch } = the book page he is on
   
    settings: { focus: 25, brk: 5 }, setUpd: 0, updatedAt: 0 };
}
function norm(s) {
  const b = blank(); s = (s && typeof s === "object") ? s : {};
  const o = Object.assign(b, s);
  ["chapters", "notes", "gone", "skips"].forEach(k => { if (!o[k] || typeof o[k] !== "object") o[k] = {}; });
  if (!Array.isArray(o.sessions)) o.sessions = [];
  o.settings = Object.assign({ focus: 25, brk: 5 }, o.settings || {});
  return o;
}

/* merge: nothing ticked, written or measured on either device is lost */
function newer(a, b, f) { return ((a && a[f || "upd"]) || 0) >= ((b && b[f || "upd"]) || 0) ? a : b; }
function merge(a, b) {
  a = norm(a); b = norm(b);
  const m = norm({});
  ["chapters", "notes", "skips"].forEach(k => {
    m[k] = {};
    new Set(Object.keys(a[k]).concat(Object.keys(b[k]))).forEach(id => { const x = a[k][id], y = b[k][id]; m[k][id] = !x ? y : !y ? x : newer(x, y); });
  });
  m.gone = Object.assign({}, b.gone);
  Object.keys(a.gone).forEach(id => { m.gone[id] = Math.max(a.gone[id] || 0, m.gone[id] || 0); });
  const byId = {};
  a.sessions.concat(b.sessions).forEach(s => { if (!s || !s.id || m.gone[s.id]) return; byId[s.id] = byId[s.id] ? newer(byId[s.id], s) : s; });
  m.sessions = Object.keys(byId).map(k => byId[k]).sort((x, y) => (x.startAt || 0) - (y.startAt || 0));
  const cr = (a.curUpd || 0) >= (b.curUpd || 0) ? a : b; m.cur = cr.cur; m.curUpd = cr.curUpd || 0;
  const rr = (a.runUpd || 0) >= (b.runUpd || 0) ? a : b; m.run = rr.run; m.runUpd = rr.runUpd || 0;
  const pg = (a.pageUpd || 0) >= (b.pageUpd || 0) ? a : b; m.page = pg.page || null; m.pageUpd = pg.pageUpd || 0;
  const sr = (a.setUpd || 0) >= (b.setUpd || 0) ? a : b; m.settings = sr.settings; m.setUpd = sr.setUpd || 0;
  m.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return m;
}
/* the same state written the same way whatever the key order, nested values included, so a tick, a note or a page changed on another device is always seen */
function stable(v) { return Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.keys(v).sort().reduce((o, k) => { if (v[k] !== undefined) o[k] = stable(v[k]); return o; }, {}) : v; }
function canon(s) { const c = Object.assign({}, norm(s)); delete c.updatedAt; return JSON.stringify(stable(c)); }

/* ---------- chapters ---------- */
function isDone(S, n) { return !!(S.chapters[n] && S.chapters[n].done); }
function curCh(S) {
  if (S.cur && !isDone(S, S.cur)) return S.cur;
  for (let i = 1; i <= CH.length; i++) if (!isDone(S, i)) return i;
  return S.cur || CH.length;                              // every chapter ticked: stay on the last one chosen (the book is yours to reread)
}
function lastStop(S, n) { const l = S.sessions.filter(s => s.ch === n && s.stop).slice(-1)[0]; return l ? l.stop : ""; }

/* ---------- where a running session is ---------- */
function runElapsed(r, now) { now = now || Date.now(); const until = r.pausedAt || now; return Math.max(0, (until - r.startAt - (r.pausedMs || 0)) / 1000); }
function runTotal(r) { return r.segs.reduce((a, s) => a + s.min * 60, 0); }
function runPos(r, now) {                                  // → { i, seg, left, into, over }
  let el = runElapsed(r, now), acc = 0;
  for (let i = 0; i < r.segs.length; i++) {
    const d = r.segs[i].min * 60;
    if (el < acc + d) return { i, seg: r.segs[i], left: acc + d - el, into: el - acc, over: false };
    acc += d;
  }
  return { i: r.segs.length, seg: null, left: 0, into: 0, over: true };
}

/* ---------- the "page I'm on" card ----------
   A bookmark, nothing more: no total, no pages left, no percent. Every tap saves by itself.
   o = { get() → state, save(state) } */
function pageNow(S) { return S.page && S.page.n > 0 ? S.page.n : 0; }
function setPage(S, n) { n = Math.max(0, Math.min(9999, Math.round(+n) || 0)); S.page = n ? { n, ch: curCh(S) } : null; S.pageUpd = Date.now(); }
function spot(el, o) {
  let savedT = 0;
  function saved() { const m = el.querySelector(".spot-ok"); if (!m) return; m.classList.add("on"); clearTimeout(savedT); savedT = setTimeout(() => m.classList.remove("on"), 1800); }
  function put(n) { const S = o.get(); if (n === pageNow(S)) return; setPage(S, n); o.save(S); draw(); saved(); }
  function draw() {
    const S = o.get(), n = pageNow(S), ch = curCh(S), inp = el.querySelector("#spotIn");
    if (inp && document.activeElement === inp) return;                     // typing: leave it alone
    const focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.act : "";
    el.className = "spot"; el.style.setProperty("--spot", chColor(ch));
    el.innerHTML = '<div class="spot-top"><h2>📖 I\'m on page</h2><span class="spot-ok" role="status">✓ Saved</span></div>' +
      '<div class="spot-row"><button type="button" data-act="-1" aria-label="One page back">−</button>' +
      '<input id="spotIn" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" enterkeyhint="done" aria-label="The page I\'m on" placeholder="?" value="' + (n || "") + '">' +
      '<button type="button" data-act="1" aria-label="Next page">+</button></div>' +
      '<label class="spot-ch"><span>Chapter</span><select aria-label="The chapter I\'m in">' + CH.filter(c => !isDone(S, c[0]) || c[0] === ch).map(c => '<option value="' + c[0] + '"' + (c[0] === ch ? " selected" : "") + ">" + c[0] + " · " + esc(c[1]) + "</option>").join("") + "</select></label>";
    const i = el.querySelector("#spotIn");
    i.onfocus = () => i.select();
    i.oninput = () => { i.value = i.value.replace(/\D/g, ""); };
    i.onchange = () => { const v = i.value; i.blur(); put(+v || 0); };
    i.onkeydown = e => { if (e.key === "Enter") i.blur(); };
    el.querySelectorAll("[data-act]").forEach(b => b.onclick = () => put(Math.max(1, pageNow(o.get()) + +b.dataset.act)));
    el.querySelector("select").onchange = e => { const S = o.get(); S.cur = +e.target.value; S.curUpd = Date.now(); if (S.page) setPage(S, S.page.n); o.save(S); draw(); saved(); };
    if (focus) { const b = el.querySelector('[data-act="' + focus + '"]'); if (b) b.focus(); }
  }
  draw();
  return { draw };
}
return { KEY, CH, chColor, chTitle, chAr, FIRST_DAY, LAST_DAY, WEEKS_FROM, KIND, KCLS, LETTER, dayDate, keyOf, addDays, planFor, nextPlan, clockOf, dayName, study, norm, merge, canon, isDone, curCh, lastStop, runElapsed, runTotal, runPos, pageNow, setPage, spot };
})();
