/* Step 3 Pacer — shared module: time helpers, session store, gist sync, sound, wake lock, theme, nav,
   device id, live sync of a run in progress, background helpers (catch-up, notifications, keep-alive, PiP). */
window.Pacer = (() => {
  const KEYS = {
    sessions: "step3pacer.sessions.v1",
    theme: "step3pacer.theme.v1",
    sync: "step3pacer.sync.v1",
    parking: "step3pacer.parking.v1",
    device: "step3pacer.device.v1",
    volume: "step3pacer.volume.v1",
    bg: "step3pacer.background.v1"
  };
  const GIST_FILE = "step3-pacer-sessions.json";
  const LIVE_FILE = "step3-pacer-live.json";

  /* ---------- time ---------- */
  function fmt(sec) {
    sec = Math.max(0, Math.round(sec));
    const m = Math.floor(sec / 60), s = sec % 60;
    return m + ":" + String(s).padStart(2, "0");
  }
  function fmtSigned(sec) { return (sec < 0 ? "−" : "+") + fmt(Math.abs(sec)); }
  function parseMS(str) {
    const m = String(str).trim().match(/^(\d{1,3})(?::([0-5]?\d))?$/);
    if (!m) return null;
    return (+m[1]) * 60 + (m[2] ? +m[2] : 0);
  }
  function todayKey(d) { // local calendar day, YYYY-MM-DD
    d = d ? new Date(d) : new Date();
    const p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function fmtDate(iso, withTime) {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const opts = withTime ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" };
    return d.toLocaleString(undefined, opts);
  }
  function fmtDay(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }
  function fmtClock(ms, withSec) { // wall-clock time of day, e.g. 10:14 or 10:14:03
    const d = new Date(ms);
    if (isNaN(d)) return "";
    return d.toLocaleTimeString(undefined, withSec ? { hour: "numeric", minute: "2-digit", second: "2-digit" } : { hour: "numeric", minute: "2-digit" });
  }
  function newId() { return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

  /* ---------- storage ---------- */
  function readJSON(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }

  /* ---------- sessions ---------- */
  function loadSessions() {
    const arr = readJSON(KEYS.sessions, []);
    return Array.isArray(arr) ? arr.filter(s => s && s.id && s.type && s.date) : [];
  }
  function saveSessions(arr) { writeJSON(KEYS.sessions, arr); }
  function saveSession(s) {
    const arr = loadSessions();
    s.updatedAt = Date.now();
    const i = arr.findIndex(x => x.id === s.id);
    if (i >= 0) arr[i] = s; else arr.push(s);
    saveSessions(arr);
    return s;
  }
  function deleteSession(id) {
    const arr = loadSessions().filter(x => x.id !== id);
    saveSessions(arr);
  }
  function mergeSessions(a, b) {
    const map = new Map();
    [...a, ...b].forEach(s => {
      if (!s || !s.id) return;
      const cur = map.get(s.id);
      if (!cur || (s.updatedAt || 0) > (cur.updatedAt || 0)) map.set(s.id, s);
    });
    return Array.from(map.values()).sort((x, y) => new Date(x.date) - new Date(y.date));
  }

  /* ---------- scores: typed as a percent (what UWorld shows), kept as a count ---------- */
  function pctOf(correct, nQ) { nQ = nQ > 0 ? nQ : 20; return correct == null || isNaN(correct) ? null : Math.round(correct / nQ * 100); }
  function countOf(pct, nQ) { nQ = nQ > 0 ? nQ : 20; return pct == null || isNaN(pct) ? null : Math.max(0, Math.min(nQ, Math.round(pct / 100 * nQ))); }
  function parsePct(raw) { // "65", "65%", " 65 % ", "62.5" → the number; empty, or not a number from 0 to 100 → null
    const m = /^\s*(\d{1,3}(?:[.,]\d+)?)\s*%?\s*$/.exec(String(raw == null ? "" : raw));
    if (!m) return null;
    const v = parseFloat(m[1].replace(",", "."));
    return v >= 0 && v <= 100 ? v : null;
  }
  function repairScores() { // a percent that an earlier version kept as a count ("55 correct of 20"): the count is put back (11 of 20)
    try {
      const arr = loadSessions(); let n = 0;
      arr.forEach(s => {
        if (s.type !== "block" || s.correct == null) return;
        const nQ = s.nQ > 0 ? s.nQ : 20;
        if (s.correct > nQ && s.correct <= 100) { s.correct = countOf(s.correct, nQ); s.updatedAt = Date.now(); n++; }
      });
      if (n) saveSessions(arr);
      return n;
    } catch (e) { return 0; }
  }

  /* ---------- CCS cases done since the plan began (Oct 13, 2026) ----------
     The pacer only knows the cases that were run or logged in it; ccscases.com knows all of them. So the count starts
     from the list ccscases showed on Nov 13 at 5:31 PM (Completed Cases, by completion date): the case number, the day
     it was last completed, its length (L = 25:00). Numbers only — no titles, no grades. After that moment the pacer adds
     what it sees: a case saved in CCS review, or a CCS step of the Day page finished on its own timer or ticked by hand.
     One case counts once, however many times it was repeated — the same way the ccscases list counts. */
  const CCS_SINCE = "2026-10-13", CCS_BASE_AT = Date.UTC(2026, 10, 14, 0, 31, 0);   // Nov 13, 5:31 PM in Phoenix
  const CCS_BASE = ("11-13:75,116L 11-12:126,48L 11-11:8,94L 11-10:125,46L 11-09:47,18L 11-08:77,21L 11-07:10L 11-06:122 11-05:113,90L 11-04:28 11-03:115,107L 11-02:40,37,11L,101,1 " +
    "10-31:112L 10-30:53 10-29:20 10-28:19,14L 10-27:13,93L,15 10-26:9 10-24:39 10-23:35,124 10-22:55 10-21:32,6L 10-13:5L")
    .split(" ").reduce((a, d) => { const p = d.split(":"); p[1].split(",").forEach(c => a.push(["2026-" + p[0], parseInt(c, 10), /L$/.test(c) ? 1500 : 750])); return a; }, []);
  function caseNumOf(label) { // "#116", "116", "case 116", "№ 116", "39 retry" → the number; no case number in it → null
    const s = String(label == null ? "" : label);
    let m = /#\s*(\d{1,3})(?!\d)/.exec(s); if (m) return +m[1];
    m = /^\s*(?:ccs\s*)?(?:case\s*)?(?:no\.?\s*|№\s*|number\s*)?(\d{1,3})(?![\d:])/i.exec(s);
    return m ? +m[1] : null;
  }
  function studyDay(ts) { return todayKey(ts - 4 * 3600 * 1000); }   // the pacer's day turns at 4:00 AM
  function dayCcs(d, sessIds) { // the CCS steps of a Day sheet finished on its own timer or ticked by hand → { number: [when, length] }. A step that a saved case ticked is left to that case's own record.
    const out = {}; if (!d || !d.steps) return out;
    const linked = {}; Object.keys(d.consumed || {}).forEach(sid => { const to = d.consumed[sid]; if (to && to !== "-" && (!sessIds || sessIds[sid])) linked[to] = 1; });
    Object.keys(d.steps).forEach(id => {
      const r = d.steps[id]; if (!r || !r.done || r.case == null || r.src === "skip" || r.src === "tool" || linked[id]) return;
      const n = caseNumOf(r.case); if (n == null) return;
      if (!out[n] || (r.at || 0) > out[n][0]) out[n] = [r.at || 0, r.csec || 0];
    });
    return out;
  }
  function ccsDone() { // → { n, base, added (new cases since the list), again (cases of the list done again since), cases: [{ num, day, sec, src, again }] newest first, unnumbered }
    const by = {}; CCS_BASE.forEach(c => { by[c[1]] = { num: c[1], day: c[0], sec: c[2], src: "ccscases", again: false }; });
    const add = (num, ts, sec, src) => {
      if (!(ts > CCS_BASE_AT)) return;                               // up to the moment of the list, ccscases is the record
      const day = studyDay(ts), cur = by[num];
      if (cur) { if (day > cur.day) { cur.day = day; cur.again = true; if (sec) cur.sec = sec; } }
      else by[num] = { num: num, day: day, sec: sec || 750, src: src, again: false };
    };
    let un = 0; const ids = {};
    loadSessions().forEach(s => {
      if (s.type !== "ccs") return; ids[s.id] = 1;
      const ts = new Date(s.date).getTime(), num = caseNumOf(s.label);
      if (num == null) { if (ts > CCS_BASE_AT) un++; return; }
      add(num, ts, s.limitSec, "pacer");
    });
    const d = readJSON("step3pacer.day.v1", null);
    if (d && typeof d === "object") {
      const log = d.ccsLog && typeof d.ccsLog === "object" ? d.ccsLog : {};
      Object.keys(log).forEach(k => { const m = log[k]; if (m && typeof m === "object") Object.keys(m).forEach(n => { if (Array.isArray(m[n])) add(+n, m[n][0], m[n][1], "day"); }); });
      const t = dayCcs(d, ids); Object.keys(t).forEach(n => add(+n, t[n][0], t[n][1], "day"));
    }
    const cases = Object.keys(by).map(k => by[k]).sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : a.num - b.num);
    return { n: cases.length, base: CCS_BASE.length, added: cases.filter(c => c.src !== "ccscases").length, again: cases.filter(c => c.again).length, cases: cases, unnumbered: un, since: CCS_SINCE, baseAt: CCS_BASE_AT };
  }

  /* ---------- UWorld blocks done since the plan began (Oct 14, 2026) ----------
     UWorld knows every block; the pacer only the ones that were run or ticked in it. So the count starts from the list
     UWorld showed on Nov 13 at 6:09 PM (Previous Tests): the test number, the day UWorld created the test, what it was
     on. Numbers, days and subjects only — no scores. A block is a finished 20-question test: test 45 (4 questions) and
     test 46 (never taken) are not in the list. From the next study day on (Nov 14) the pacer adds what it sees: a block
     saved on the Block page, or a block step of the Day page that ended on its own timer or was ticked by hand. */
  const UW_SINCE = "2026-10-14", UW_BASE_DAY = "2026-11-13";
  const UW_KINDS = { R: "Random", Bio: "Biostatistics", Eth: "Ethics", CV: "Cardiovascular", Pul: "Pulmonary", GI: "GI", Ren: "Renal", End: "Endocrine", ID: "Infectious diseases", Hem: "Heme/Onc", Neu: "Nervous system", Psy: "Psychiatry", Ob: "Ob/Gyn", Ped: "Pediatrics" };
  const UW_BASE = ("11-13:65-70R 11-12:59-64R 11-11:53-58R 11-10:47-52R 11-08:41-44R 11-07:36Bio,37-39R,40Bio 11-05:34-35Ped 11-04:32-33Ob 11-03:30-31Psy 11-02:27Hem,28-29Neu 11-01:26Hem " +
    "10-30:22-23ID 10-29:19End,21End 10-28:15-16Ren 10-27:13-14GI 10-26:11-12GI 10-24:9-10Pul 10-23:7-8CV 10-22:5-6CV 10-21:3-4Eth 10-20:2Bio 10-14:1Bio")
    .split(" ").reduce((a, d) => { const p = d.split(":"); p[1].split(",").forEach(g => { const m = /^(\d+)(?:-(\d+))?([A-Za-z]+)$/.exec(g); for (let n = +m[1]; n <= +(m[2] || m[1]); n++) a.push(["2026-" + p[0], n, m[3]]); }); return a; }, []);   // → [day, test number, kind]
  function dayBlocks(d) { // the UWorld block steps (b1, b2 …) of a Day sheet that are done and were not skipped → { step: [when, the id of the block saved for it on the Block page, or ""] }
    const out = {}; if (!d || !d.steps) return out;
    const sess = {}; Object.keys(d.consumed || {}).sort().forEach(sid => { const to = d.consumed[sid]; if (to && to !== "-" && !sess[to]) sess[to] = sid; });
    Object.keys(d.steps).forEach(id => {
      const r = d.steps[id]; if (!/^b\d+$/.test(id) || !r || !r.done || r.src === "skip" || r.src === "fit") return;
      out[id] = [r.at || 0, sess[id] || ""];
    });
    return out;
  }
  function uwDone() { // → { n, base, added (blocks the pacer has seen since the list), sys, rnd, days: [{ day, n, seen, groups: [{ kind, name, nums }] }] newest first }
    const days = {}, at = k => days[k] || (days[k] = { day: k, n: 0, seen: 0, groups: [] });
    UW_BASE.forEach(b => { const d = at(b[0]); d.n++; let g = d.groups.filter(x => x.kind === b[2])[0]; if (!g) d.groups.push(g = { kind: b[2], name: UW_KINDS[b[2]] || b[2], nums: [] }); g.nums.push(b[1]); });
    const ids = {}, per = {};
    loadSessions().forEach(s => {
      if (s.type !== "block") return; ids[s.id] = 1;
      if ((s.nQ > 0 ? s.nQ : 20) < 10) return;                       // a 4-question test is not a block
      const ts = new Date(s.date).getTime(); if (!(ts > 0)) return;
      const k = studyDay(ts); per[k] = (per[k] || 0) + 1;
    });
    const steps = {}, put = (day, m) => {                            // day → { step: 1 }: a block step counts once, whether today's sheet or the log of the earlier days knows it
      if (!m || typeof m !== "object" || Array.isArray(m)) return;
      Object.keys(m).forEach(id => { const v = m[id], sid = Array.isArray(v) ? v[1] : ""; if (!/^b\d+$/.test(id) || (sid && ids[sid])) return; (steps[day] = steps[day] || {})[id] = 1; });   // a step that a saved block ticked is that block: counted above
    };
    const d = readJSON("step3pacer.day.v1", null);
    if (d && typeof d === "object") {
      const log = d.uwLog && typeof d.uwLog === "object" && !Array.isArray(d.uwLog) ? d.uwLog : {};
      Object.keys(log).forEach(k => put(k, log[k]));
      if (d.date) put(d.date, dayBlocks(d));
    }
    Object.keys(steps).forEach(k => { per[k] = (per[k] || 0) + Object.keys(steps[k]).length; });
    let added = 0;
    Object.keys(per).forEach(k => { if (!(k > UW_BASE_DAY)) return; const x = at(k); x.n += per[k]; x.seen += per[k]; added += per[k]; });   // up to the day of the list, UWorld is the record
    const rnd = UW_BASE.filter(b => b[2] === "R").length;
    return { n: UW_BASE.length + added, base: UW_BASE.length, added: added, sys: UW_BASE.length - rnd, rnd: rnd, since: UW_SINCE, baseDay: UW_BASE_DAY,
      days: Object.keys(days).map(k => days[k]).sort((a, b) => a.day < b.day ? 1 : a.day > b.day ? -1 : 0) };
  }

  /* ---------- theme ---------- */
  function getTheme() { const t = readJSON(KEYS.theme, "system"); return (t === "light" || t === "dark") ? t : "system"; }
  function setTheme(t) { writeJSON(KEYS.theme, t); applyTheme(); }
  function applyTheme() {
    const t = getTheme(), root = document.documentElement;
    if (t === "light" || t === "dark") root.setAttribute("data-theme", t); else root.removeAttribute("data-theme");
  }

  /* ---------- device ---------- */
  const UA = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const isIOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/.test(UA);
  function defaultDeviceName() {
    if (/iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1)) return "iPad";
    if (/iPhone|iPod/.test(UA)) return "iPhone";
    if (isAndroid) return "Android";
    if (/Macintosh|Mac OS/.test(UA)) return "Mac";
    if (/Windows/.test(UA)) return "Windows PC";
    return "Device";
  }
  function device() {
    let d = readJSON(KEYS.device, null);
    if (!d || typeof d !== "object" || !d.id) { d = { id: newId(), name: defaultDeviceName() }; writeJSON(KEYS.device, d); }
    if (!d.name) d.name = defaultDeviceName();
    return d;
  }
  function setDeviceName(name) { const d = device(); d.name = String(name || "").trim() || defaultDeviceName(); writeJSON(KEYS.device, d); return d; }

  /* ---------- sound / haptics / wake lock ---------- */
  let actx = null, soundOn = true;
  const VOLUMES = { normal: 1, quiet: 0.5, whisper: 0.25 };
  function getVolume() { const v = readJSON(KEYS.volume, "normal"); return VOLUMES[v] ? v : "normal"; }
  function setVolume(v) { if (VOLUMES[v]) writeJSON(KEYS.volume, v); }
  function setSound(on) { soundOn = !!on; }
  function audioInit() {
    try {
      if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); }
      if (actx && actx.state === "suspended") actx.resume();
    } catch (e) {}
  }
  function tone(f, dur, at, type, g) {
    if (!soundOn || !actx) return;
    try {
      const o = actx.createOscillator(), gn = actx.createGain();
      o.type = type || "triangle"; o.frequency.value = f;
      const t0 = actx.currentTime + (at || 0), peak = Math.max(0.0005, (g || 0.12) * VOLUMES[getVolume()]);
      gn.gain.setValueAtTime(0.0001, t0);
      gn.gain.exponentialRampToValueAtTime(peak, t0 + 0.012);
      gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(gn).connect(actx.destination);
      o.start(t0); o.stop(t0 + dur + 0.03);
    } catch (e) {}
  }
  const SFX = {
    start: () => { tone(523, .09); },
    ahead: () => { tone(587, .1); tone(880, .16, .12); },
    behind: () => { tone(330, .14); tone(330, .14, .18); tone(247, .28, .36); },
    flag: () => { tone(440, .07); tone(440, .07, .12); },
    fill: () => { tone(880, .1); tone(880, .1, .15); tone(880, .1, .3); tone(1175, .35, .5); },
    end: () => { tone(523, .5); tone(392, .6, .3); },
    tick: () => { tone(660, .06); },                                          // correct question done (30 s)
    move: () => { tone(494, .12); tone(494, .12, .16); tone(392, .3, .34); },   // Timer B rang: move or extend
    hardmove: () => { tone(392, .15); tone(330, .15, .18); tone(262, .4, .36); }, // extension over: move
    stand: () => { tone(523, .12); tone(659, .12, .14); tone(784, .3, .28); },  // chunk over: stand up
    resume: () => { tone(784, .1); tone(659, .1, .12); tone(523, .25, .24); },  // stand over: sit down
    stop: () => { tone(523, .4); tone(392, .4, .3); tone(330, .7, .6); },       // 90:00 hard stop
    /* the 1:52 question budget: a soft sine triplet, the only sine sound in the app */
    budget: () => { tone(523, .14, 0, "sine", .07); tone(659, .14, .16, "sine", .07); tone(523, .3, .32, "sine", .07); },
    /* CCS phases: soft sine pairs, rising for a new phase, falling for the close phase */
    phase: () => { tone(659, .12, 0, "sine", .08); tone(880, .22, .14, "sine", .08); },
    close: () => { tone(880, .12, 0, "sine", .08); tone(659, .12, .14, "sine", .08); tone(523, .3, .28, "sine", .08); },
    /* the Day page: a rising four-note arpeggio with a held top note, played twice — the only melody in the app, so a
       step's end is never mistaken for a block, review or case sound. dayPart = one pass for a part inside a step
       (case → feedback, chunk → stand); dayWarn = two soft notes one minute before the end. */
    day: () => { [0, 1.15].forEach(o => { [[523, 0], [659, .13], [784, .26], [1047, .39]].forEach(([f, at]) => { tone(f, .14, o + at, "triangle", .13); tone(f / 2, .14, o + at, "sine", .05); }); tone(1047, .55, o + .55, "triangle", .13); tone(523, .55, o + .55, "sine", .06); }); },
    dayPart: () => { [[523, 0], [659, .13], [784, .26]].forEach(([f, at]) => tone(f, .14, at, "triangle", .12)); tone(784, .4, .42, "triangle", .12); },
    dayWarn: () => { tone(784, .16, 0, "sine", .07); tone(659, .3, .2, "sine", .07); }
  };
  function sfx(kind) { audioInit(); const f = SFX[kind]; if (f) f(); }
  function sfxLater(kinds, gapMs) { // several chimes one after the other (catch-up after being hidden)
    (kinds || []).forEach((k, i) => setTimeout(() => api.sfx(k), i * (gapMs || 700)));
  }
  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  let wake = null;
  async function keepAwake() {
    try {
      if (navigator.wakeLock && !wake) {
        wake = await navigator.wakeLock.request("screen");
        wake.addEventListener("release", () => { wake = null; });
      }
    } catch (e) { wake = null; }
  }
  function releaseWake() { try { if (wake) wake.release(); } catch (e) {} wake = null; }

  /* ---------- nav ---------- */
  /* Six Step 3 places, each with its colour. On a phone they sit in three columns: the day · the blocks · the cases —
     the test on the top row, its review right under it — and the way back to the main app takes a full row under them. */
  const NAV = [["day", "./day.html", "Day"], ["block", "./", "Block"], ["review", "./review.html", "Block review"], ["ccs", "./ccs.html", "CCS case"], ["ccsr", "./ccs.html#review", "CCS review"], ["stats", "./stats.html", "Stats"], ["home", "./home.html", "🏠 My Fellowship"]];
  function renderNav(active) {
    const el = document.getElementById("pnav");
    if (!el) return;
    el.className = "pnav";
    el.innerHTML = NAV.map(([k, href, label]) => '<a href="' + href + '" data-k="' + k + '"' + (k === active ? ' aria-current="page"' : "") + "><i aria-hidden=\"true\"></i><span>" + label + "</span></a>").join("");
    try { document.body.dataset.page = active; } catch (e) {}
  }

  /* ---------- notices (one-line banners at the top of the page) ---------- */
  function notice(text, kind, ms) {
    let box = document.getElementById("pnotices");
    if (!box) { box = document.createElement("div"); box.id = "pnotices"; box.className = "pnotices"; box.setAttribute("aria-live", "polite"); document.body.appendChild(box); }
    const n = document.createElement("div"); n.className = "pnotice " + (kind || "info");
    const t = document.createElement("span"); t.textContent = text; n.appendChild(t);
    const x = document.createElement("button"); x.type = "button"; x.textContent = "×"; x.setAttribute("aria-label", "Dismiss"); x.addEventListener("click", () => n.remove()); n.appendChild(x);
    box.appendChild(n);
    setTimeout(() => { if (n.parentNode) n.remove(); }, ms || 20000);
    return n;
  }

  /* ---------- gist sync (optional, per device token) ---------- */
  function getSync() { const s = readJSON(KEYS.sync, {}); return (s && typeof s === "object") ? s : {}; }
  function setSync(obj) { writeJSON(KEYS.sync, obj || {}); }
  async function gh(path, opts) {
    const cfg = getSync();
    const res = await fetch("https://api.github.com" + path, Object.assign({}, opts, {
      headers: Object.assign({
        "Authorization": "Bearer " + cfg.token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
      }, (opts && opts.headers) || {})
    }));
    if (!res.ok) {
      let msg = res.status + " " + res.statusText;
      try { const j = await res.json(); if (j && j.message) msg += " — " + j.message; } catch (e) {}
      throw new Error(msg);
    }
    return res.status === 204 ? null : res.json();
  }
  async function fileContent(g, name) {
    const f = g && g.files && g.files[name];
    if (!f) return null;
    let content = f.content;
    if (f.truncated && f.raw_url) content = await (await fetch(f.raw_url)).text();
    return content;
  }
  let syncing = false;
  async function syncNow() {
    const cfg = getSync();
    if (!cfg.token) return { ok: false, skipped: true, msg: "No sync token on this device." };
    if (syncing) return { ok: false, skipped: true, msg: "Sync already running." };
    syncing = true;
    try {
      let gistId = cfg.gistId;
      if (!gistId) {
        const list = await gh("/gists?per_page=100");
        const found = (list || []).find(g => g.files && g.files[GIST_FILE]);
        if (found) gistId = found.id;
      }
      let remote = [];
      if (gistId) {
        const g = await gh("/gists/" + gistId);
        const content = await fileContent(g, GIST_FILE);
        if (content != null) {
          try { const parsed = JSON.parse(content); remote = Array.isArray(parsed) ? parsed : (parsed.sessions || []); } catch (e) { remote = []; }
        }
      }
      let merged = mergeSessions(loadSessions(), remote);
      saveSessions(merged);
      if (repairScores()) merged = loadSessions();
      const payload = JSON.stringify({ app: "step3-pacer", savedAt: new Date().toISOString(), sessions: merged });
      if (gistId) {
        await gh("/gists/" + gistId, { method: "PATCH", body: JSON.stringify({ files: { [GIST_FILE]: { content: payload } } }) });
      } else {
        const created = await gh("/gists", { method: "POST", body: JSON.stringify({ description: "Step 3 Pacer — sessions (private)", public: false, files: { [GIST_FILE]: { content: payload } } }) });
        gistId = created.id;
      }
      setSync(Object.assign({}, getSync(), { gistId: gistId, lastSync: Date.now(), lastError: "" }));
      return { ok: true, msg: "Synced " + merged.length + " session" + (merged.length === 1 ? "" : "s") + ".", count: merged.length };
    } catch (e) {
      setSync(Object.assign({}, getSync(), { lastError: String(e.message || e) }));
      return { ok: false, msg: "Sync failed: " + (e.message || e) };
    } finally { syncing = false; }
  }
  function syncQuietly() { if (getSync().token) syncNow().catch(() => {}); }

  /* ---------- live sync: the run in progress, shared through a second file in the same gist ----------
     A page that binds with merge() (the Day page) is never replaced: the other device's copy is merged into this
     one on every pull and before every push, and pulled() tells the page that the answer has arrived.
     Slot per page type: { state, deviceId, deviceName, savedAt, done }. The remote slot wins when it is newer
     than the local run and came from another device; a finished run is pushed with done:true so that other
     devices stop reviving it. Nothing here ever blocks the UI: one pull on load / on becoming visible, one every
     60 s while a run is active, one push (debounced 2 s) after a state change. */
  const live = (() => {
    let B = null;                       // the page binding
    let doc = null, pushTimer = 0, lastPushedStr = "", lastPushAt = 0, lastTouch = 0, lastError = "", pulling = false, pushing = false, pollN = 0, mergePushes = 0;
    const STALE = 6 * 3600 * 1000;
    function on() { return !!getSync().token; }
    function status(text, cls) {
      const el = B && B.statusEl;
      if (!el) return;
      if (text == null) {
        if (!on()) { text = "Live sync off — add the token in Stats"; cls = "off"; }
        else if (lastError) { text = "Live sync: " + lastError; cls = "bad"; }
        else text = "Live sync on" + (lastPushAt ? " · last push " + fmtClock(lastPushAt, true) : "");
      }
      el.textContent = text; el.className = "livestatus " + (cls || "");
    }
    async function ensureGist() {
      const cfg = getSync();
      if (!cfg.token) return null;
      if (cfg.gistId) return cfg.gistId;
      await syncNow();
      return getSync().gistId || null;
    }
    async function fetchDoc() {
      const id = await ensureGist();
      if (!id) return null;
      const g = await gh("/gists/" + id);
      const content = await fileContent(g, LIVE_FILE);
      let d = {};
      if (content) { try { d = JSON.parse(content) || {}; } catch (e) { d = {}; } }
      doc = (d && typeof d === "object") ? d : {};
      return doc;
    }
    function slotFor() {
      const st = B.get(), me = device();
      return { state: st, deviceId: me.id, deviceName: me.name, savedAt: Date.now(), done: !B.active(), type: B.type };
    }
    async function push() {
      if (!B || !on()) { status(); return; }
      if (pushing) { touch(); return; }
      let slot = slotFor(), str = JSON.stringify(slot.state) + "|" + slot.done;
      if (str === lastPushedStr) return;
      pushing = true;
      try {
        const d = (await fetchDoc()) || {};
        if (B.merge) {                                                  // a page whose copies are merged: what the other device knows joins this copy before anything is written over it
          const r = d[B.type];
          if (r && r.state && r.deviceId !== device().id) { try { B.merge(r.state, r); } catch (e) { console.warn("live: merge before push failed", e); } }
          slot = slotFor(); str = JSON.stringify(slot.state) + "|" + slot.done;
        }
        d[B.type] = slot;
        const id = getSync().gistId;
        await gh("/gists/" + id, { method: "PATCH", body: JSON.stringify({ files: { [LIVE_FILE]: { content: JSON.stringify(d) } } }) });
        doc = d; lastPushedStr = str; lastPushAt = Date.now(); lastError = "";
      } catch (e) { lastError = String(e.message || e); }
      finally { pushing = false; status(); }
    }
    function touch() { // state changed: schedule a push
      lastTouch = Date.now(); mergePushes = 0;
      if (!B || !on()) return;
      clearTimeout(pushTimer); pushTimer = setTimeout(push, 2000);
    }
    function consider(slot) { // adopt the remote run?
      if (!slot || !slot.state || slot.deviceId === device().id) return false;
      if (!slot.savedAt || Date.now() - slot.savedAt > STALE) return false;
      if (Date.now() - lastTouch < 4000) return false;                 // mid-interaction here: next pull
      const local = B.get(), localAt = (local && local.updatedAt) || 0;
      if (slot.savedAt <= localAt) return false;
      const localActive = B.active();
      const sameRun = localActive && B.idOf && B.idOf(local) && B.idOf(local) === B.idOf(slot.state);
      if (slot.done && !sameRun) return false;                            // a finished run elsewhere; nothing to pick up
      if (localActive && !sameRun && !(slot.state.updatedAt > localAt)) return false;
      return true;
    }
    async function pull(reason) {
      if (!B || !on() || pulling) { status(); return; }
      pulling = true;
      try {
        const d = await fetchDoc();
        lastError = "";
        const slot = d && d[B.type];
        if (B.merge) {                                                  // merged, never replaced: nothing that was ticked or measured on either device is lost
          if (slot && slot.state && slot.deviceId !== device().id) {
            const res = B.merge(slot.state, slot) || {};
            if (res.differs && mergePushes < 6) { mergePushes++; clearTimeout(pushTimer); pushTimer = setTimeout(push, 1500); }   // this device knows something the shared copy does not (at most six times in a row without a change made here)
            else lastPushedStr = JSON.stringify(B.get()) + "|" + !B.active();
          }
        } else if (consider(slot)) {
          lastPushedStr = JSON.stringify(slot.state) + "|" + slot.done;  // no echo push of what we just adopted
          B.apply(slot.state, slot);
          if (!slot.done) {
            const when = slot.state.startAt ? " at " + fmtClock(slot.state.startAt) : "";
            notice("Picked up the " + B.noun + " you started on your " + (slot.deviceName || "other device") + when + ".", "good");
          } else notice("The " + B.noun + " was finished on your " + (slot.deviceName || "other device") + ".", "info");
        }
      } catch (e) { lastError = String(e.message || e); }
      finally { pulling = false; status(); if (B.pulled) { try { B.pulled(); } catch (e) {} } }
    }
    function bind(b) {
      B = b; B.noun = B.noun || B.type;
      status();
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") pull("visible"); });
      setInterval(() => {
        if (document.hidden || !on()) return;
        pollN++;
        if (B.active() || pollN % 2 === 0) pull("poll");
      }, 60000);
      setTimeout(() => pull("load"), 300);
    }
    function clear() { // the run finished and was saved: tell the other devices right away
      lastTouch = Date.now();
      if (!B || !on()) return;
      clearTimeout(pushTimer); push();
    }
    function peek() { return doc; }          // the last live document fetched (all slots), or null
    return { bind, touch, pull, clear, on, status, peek };
  })();

  /* ---------- background: catch-up on return, notifications while hidden, keep-alive audio, PiP ----------
     Pages give a list of time-based events for the current run ({el (sec), title, body, sfx, important, mark}).
     On becoming visible, the events that fell between the last time the page was seen and now are reported in
     a banner and chimed once each (mark() sets the page's own "already chimed" flag so tick() stays quiet). */
  function getBg() { const b = readJSON(KEYS.bg, {}); return (b && typeof b === "object") ? b : {}; }
  function setBg(patch) { writeJSON(KEYS.bg, Object.assign({}, getBg(), patch || {})); }
  const standalone = () => { try { return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true; } catch (e) { return false; } };

  /* notifications */
  function notifSupported() { return typeof Notification !== "undefined" && "serviceWorker" in navigator; }
  function notifStatus() { // granted | denied | default | unsupported | home-screen
    if (!notifSupported()) return isIOS && !standalone() ? "home-screen" : "unsupported";
    try { return Notification.permission; } catch (e) { return "unsupported"; }
  }
  async function notifRequest() {
    if (!notifSupported()) return notifStatus();
    try { const r = await Notification.requestPermission(); return r; } catch (e) {
      try { return await new Promise(res => Notification.requestPermission(res)); } catch (e2) { return notifStatus(); }
    }
  }
  let notifTimers = [];
  async function swReg() { // the registration, or null after 1.5 s (no worker registered yet, e.g. a plain Safari tab)
    try {
      if (!("serviceWorker" in navigator)) return null;
      return await Promise.race([navigator.serviceWorker.ready, new Promise(res => setTimeout(() => res(null), 1500))]);
    } catch (e) { return null; }
  }
  async function showNotif(ev) {
    const opts = { body: ev.body || "", tag: ev.tag || ev.title, renotify: true, icon: "./icons/icon-192.png", badge: "./icons/icon-192.png",
      vibrate: ev.important ? [300, 120, 300, 120, 600] : [150, 80, 150], requireInteraction: !!ev.important, silent: false, data: { url: location.href } };
    try {
      const reg = await swReg();
      if (reg && reg.showNotification) { await reg.showNotification(ev.title, opts); return true; }
    } catch (e) {}
    try { new Notification(ev.title, opts); return true; } catch (e) { return false; }
  }
  function swPost(msg) { try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage(msg); } catch (e) {} }
  function notifArm(events) { // schedule the upcoming events while the page is hidden (page timers + service worker, best effort)
    notifDisarm();
    if (!getBg().notify || notifStatus() !== "granted") return;
    const now = Date.now(), list = (events || []).filter(e => e.at > now && e.at - now < 6 * 3600 * 1000);
    list.forEach(e => {
      const t = setTimeout(() => { showNotif(e); swPost({ type: "fired", tag: e.tag || e.title }); }, e.at - now);
      notifTimers.push(t);
    });
    swPost({ type: "schedule", url: location.href, events: list.map(e => ({ at: e.at, tag: e.tag || e.title, title: e.title, body: e.body || "", important: !!e.important })) });
  }
  async function notifDisarm() {
    notifTimers.forEach(clearTimeout); notifTimers = [];
    swPost({ type: "cancel" });
    try { const reg = await swReg(); if (reg && reg.getNotifications) (await reg.getNotifications()).forEach(n => { try { n.close(); } catch (e) {} }); } catch (e) {}
  }

  /* keep-alive audio (Android): a near-silent loop with Media Session metadata keeps the tab from being throttled */
  let kaAudio = null, kaWanted = false, kaLabel = "";
  function silentWav() { // 1 s, 8 kHz, 8-bit mono, ±1 LSB so it is not flagged as pure silence
    const rate = 8000, n = rate, header = 44, buf = new Uint8Array(header + n);
    const s = (o, str) => { for (let i = 0; i < str.length; i++) buf[o + i] = str.charCodeAt(i); };
    const u32 = (o, v) => { buf[o] = v & 255; buf[o + 1] = (v >> 8) & 255; buf[o + 2] = (v >> 16) & 255; buf[o + 3] = (v >> 24) & 255; };
    const u16 = (o, v) => { buf[o] = v & 255; buf[o + 1] = (v >> 8) & 255; };
    s(0, "RIFF"); u32(4, 36 + n); s(8, "WAVE"); s(12, "fmt "); u32(16, 16); u16(20, 1); u16(22, 1); u32(24, rate); u32(28, rate); u16(32, 1); u16(34, 8); s(36, "data"); u32(40, n);
    for (let i = 0; i < n; i++) buf[header + i] = 128 + ((i % 400) < 200 ? 1 : 0);
    let bin = ""; for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return "data:audio/wav;base64," + btoa(bin);
  }
  function keepAliveStart(label) {
    kaWanted = true; kaLabel = label || "running";
    if (!getBg().keepAlive) return false;
    try {
      if (!kaAudio) { kaAudio = new Audio(silentWav()); kaAudio.loop = true; kaAudio.volume = 0.01; kaAudio.setAttribute("playsinline", ""); }
      const p = kaAudio.play(); if (p && p.catch) p.catch(() => {});
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.metadata = new MediaMetadata({ title: "Step 3 Pacer", artist: kaLabel, album: "running in the background" });
          navigator.mediaSession.playbackState = "playing";
          ["play", "pause", "stop"].forEach(a => { try { navigator.mediaSession.setActionHandler(a, () => {}); } catch (e) {} });
        } catch (e) {}
      }
      return true;
    } catch (e) { return false; }
  }
  function keepAliveStop() {
    kaWanted = false;
    try { if (kaAudio) { kaAudio.pause(); } } catch (e) {}
    try { if ("mediaSession" in navigator) { navigator.mediaSession.playbackState = "none"; navigator.mediaSession.metadata = null; } } catch (e) {}
  }
  function keepAliveActive() { return !!(kaAudio && !kaAudio.paused); }
  // a run restored after a reload cannot start audio without a gesture: the first tap on the page starts it
  document.addEventListener("pointerdown", () => { if (kaWanted && !keepAliveActive()) keepAliveStart(kaLabel); }, { capture: true, passive: true });

  /* picture-in-picture floating timer: a canvas drawn once a second, streamed into a muted video */
  let pip = null;
  function pipSupported() {
    try {
      const v = document.createElement("video"), c = document.createElement("canvas");
      if (!c.captureStream) return false;
      if (document.pictureInPictureEnabled && v.requestPictureInPicture) return true;
      if (typeof v.webkitSetPresentationMode === "function" && typeof v.webkitSupportsPresentationMode === "function" && v.webkitSupportsPresentationMode("picture-in-picture")) return true;
    } catch (e) {}
    return false;
  }
  function pipActive() { return !!(pip && pip.on); }
  function pipDraw() {
    if (!pip) return;
    const d = pip.draw() || {}, c = pip.canvas, ctx = c.getContext("2d"), W = c.width, H = c.height;
    const dark = (document.documentElement.getAttribute("data-theme") === "dark") || (!document.documentElement.getAttribute("data-theme") && window.matchMedia("(prefers-color-scheme: dark)").matches);
    ctx.fillStyle = dark ? "#0E141B" : "#F3F5F8"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = d.color || (dark ? "#E6ECF3" : "#13202C");
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.font = "700 " + Math.round(H * 0.46) + "px 'Martian Mono', Menlo, monospace";
    ctx.fillText(d.clock || "", W / 2, H * 0.42);
    ctx.font = "700 " + Math.round(H * 0.13) + "px 'Atkinson Hyperlegible', system-ui, sans-serif";
    ctx.fillStyle = d.color || (dark ? "#92A2B4" : "#5A6A7B");
    ctx.fillText(d.label || "", W / 2, H * 0.8);
  }
  async function pipStart(draw) {
    if (!pipSupported()) return false;
    try {
      if (!pip) {
        const canvas = document.createElement("canvas"); canvas.width = 480; canvas.height = 270;
        const video = document.createElement("video"); video.muted = true; video.playsInline = true; video.setAttribute("playsinline", ""); video.autoplay = true;
        video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px";
        document.body.appendChild(video);
        pip = { canvas, video, draw, on: false, iv: 0 };
        video.srcObject = canvas.captureStream(2);
        video.addEventListener("leavepictureinpicture", () => { pip.on = false; });
        video.addEventListener("webkitpresentationmodechanged", () => { pip.on = video.webkitPresentationMode === "picture-in-picture"; });
      }
      pip.draw = draw; pipDraw();
      clearInterval(pip.iv); pip.iv = setInterval(pipDraw, 500);
      await pip.video.play();
      if (pip.video.requestPictureInPicture) await pip.video.requestPictureInPicture();
      else pip.video.webkitSetPresentationMode("picture-in-picture");
      pip.on = true;
      return true;
    } catch (e) { if (pip) pip.on = false; return false; }
  }
  async function pipStop() {
    if (!pip) return;
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else if (pip.video.webkitSetPresentationMode) pip.video.webkitSetPresentationMode("inline"); } catch (e) {}
    clearInterval(pip.iv); pip.on = false;
  }

  /* the binding each pacer page makes */
  const bg = (() => {
    let B = null, lastSeenAt = Date.now(), armed = false;
    function seen() { lastSeenAt = Date.now(); }
    function catchUp(why) {
      if (!B) return;
      const now = Date.now(), then = lastSeenAt; lastSeenAt = now;
      if (now - then < 2500 || !B.running()) return;
      const elThen = B.elapsedAt(then), elNow = B.elapsedAt(now);
      // events that fell in the gap and were not already chimed by a throttled tick while hidden (fired() says so)
      const missed = B.events().filter(e => e.el > elThen && e.el <= elNow && !(e.fired && e.fired()));
      if (!missed.length) return;
      missed.forEach(e => { try { if (e.mark) e.mark(); } catch (err) {} });
      sfxLater(missed.map(e => e.sfx).filter(Boolean), 700);
      const at = e => (B.epochOf ? " at " + fmtClock(B.epochOf(e.el)) : "");
      notice("While you were away (" + fmt((now - then) / 1000) + "): " + missed.map(e => e.title + at(e)).join(" · "), "warn", 30000);
      if (B.after) B.after(missed);
    }
    function hidden() {
      lastSeenAt = Date.now();
      if (!B || !B.running()) return;
      const nowEl = B.elapsedAt(Date.now());
      const list = B.events().filter(e => e.el > nowEl && B.epochOf).map(e => ({ at: B.epochOf(e.el), tag: B.type + ":" + (e.tag || e.title), title: e.title, body: e.body || (B.label ? B.label() : ""), important: !!e.important }));
      notifArm(list); armed = true;
    }
    function visible() { if (armed) { notifDisarm(); armed = false; } catchUp("visible"); }
    function bind(b) {
      B = b;
      setInterval(() => { if (!document.hidden) seen(); }, 1000);
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") visible(); else hidden(); });
      window.addEventListener("focus", () => { if (!document.hidden) catchUp("focus"); });
      window.addEventListener("pageshow", () => { if (!document.hidden) catchUp("pageshow"); });
    }
    function runStart(label) { keepAliveStart(label); }
    function runEnd() { keepAliveStop(); if (armed) { notifDisarm(); armed = false; } }
    return { bind, runStart, runEnd, catchUp };
  })();

  /* the shared "Background" settings block (notifications, keep-alive, chime volume) rendered into a page's settings */
  function renderBgSettings(container, opts) {
    if (!container) return;
    opts = opts || {};
    const cfg = getBg();
    container.innerHTML =
      '<div class="bgset">' +
      '<label class="check wide"><input type="checkbox" id="bgNotify"' + (cfg.notify ? " checked" : "") + '> Notify me when the app is hidden (checkpoints, warnings, timer ends)</label>' +
      '<div class="formrow"><button type="button" class="small" id="bgNotifBtn">Allow notifications</button><span class="note" id="bgNotifStatus"></span></div>' +
      (isIOS ? "" : '<label class="check wide"><input type="checkbox" id="bgKeep"' + (cfg.keepAlive ? " checked" : "") + '> Keep running in the background (Android): a silent audio track keeps the chimes on time</label>') +
      '<label>Chime volume<select id="bgVolume"><option value="normal">Normal · library</option><option value="quiet">Quiet</option><option value="whisper">Whisper</option></select></label>' +
      (opts.note ? '<p class="note">' + opts.note + "</p>" : "") +
      "</div>";
    const st = () => {
      const s = notifStatus(), el = container.querySelector("#bgNotifStatus"), btn = container.querySelector("#bgNotifBtn");
      el.textContent = s === "granted" ? "Notifications allowed on this device." : s === "denied" ? "Blocked in the browser settings for this site." : s === "home-screen" ? "On iPad / iPhone: open the pacer from the Home Screen icon, then allow." : s === "unsupported" ? "Not supported in this browser." : "Not asked yet.";
      el.className = "note " + (s === "granted" ? "ok" : s === "denied" ? "bad" : "");
      btn.hidden = s === "granted" || s === "unsupported" || s === "home-screen";
    };
    st();
    container.querySelector("#bgNotify").addEventListener("change", async e => {
      setBg({ notify: e.target.checked });
      if (e.target.checked && notifStatus() === "default") { await notifRequest(); st(); }
    });
    container.querySelector("#bgNotifBtn").addEventListener("click", async () => { await notifRequest(); st(); });
    const keep = container.querySelector("#bgKeep");
    if (keep) keep.addEventListener("change", e => { setBg({ keepAlive: e.target.checked }); if (!e.target.checked) keepAliveStop(); else if (kaWanted) keepAliveStart(kaLabel); });
    const vol = container.querySelector("#bgVolume"); vol.value = getVolume();
    vol.addEventListener("change", () => { setVolume(vol.value); audioInit(); sfx("budget"); });
  }

  /* ---------- parking lot (shared across pages) ---------- */
  function loadParking() { const a = readJSON(KEYS.parking, []); return Array.isArray(a) ? a : []; }
  function saveParking(a) { writeJSON(KEYS.parking, a); }

  /* ---------- breaks (shared across pages) ----------
     The day's rule: 20 minutes after a task (a block, a review, a CCS case with its feedback), 10 minutes after
     a 30-minute review chunk (that one lives in the Review page's stand timer). A task break starts by itself
     when the task ends, is shown as a band on every pacer page, chimes once when it is over (and notifies when
     the page is hidden), and ends by itself when the next block, review or case starts. */
  KEYS.breaks = "step3pacer.breaks.v1";
  KEYS.brk = "step3pacer.break.v1";
  const BREAK_DEFAULTS = { taskSec: 1200 };
  function getBreaks() { const b = readJSON(KEYS.breaks, {}); return Object.assign({}, BREAK_DEFAULTS, (b && typeof b === "object") ? b : {}); }
  function setBreaks(patch) { writeJSON(KEYS.breaks, Object.assign({}, getBreaks(), patch || {})); }
  function breakGet() {
    const b = readJSON(KEYS.brk, null);
    if (!b || typeof b !== "object" || !b.endAt) return null;
    if (Date.now() - b.endAt > 3 * 3600 * 1000) { writeJSON(KEYS.brk, null); return null; }   // an old break nobody closed
    return b;
  }
  function breakStart(sec, label, from) {
    sec = sec > 0 ? sec : getBreaks().taskSec;
    const now = Date.now();
    const b = { startAt: now, endAt: now + sec * 1000, sec: sec, label: label || "Break", from: from || "", chimed: false };
    writeJSON(KEYS.brk, b);
    breakRender();
    return b;
  }
  function breakStop() { if (breakGet()) { writeJSON(KEYS.brk, null); breakRender(); } }
  function breakExtend(sec) { const b = breakGet(); if (!b) return; b.endAt += sec * 1000; b.sec += sec; b.chimed = false; writeJSON(KEYS.brk, b); breakRender(); }
  function breakLeft(b, now) { b = b || breakGet(); if (!b) return 0; return (b.endAt - (now || Date.now())) / 1000; }
  let breakBox = null, breakIv = 0, breakArmed = false;
  function breakRender() {
    if (!breakBox) return;
    const b = breakGet();
    if (!b) { breakBox.hidden = true; breakBox.innerHTML = ""; return; }
    const left = breakLeft(b), over = left <= 0;
    if (over && !b.chimed) { b.chimed = true; writeJSON(KEYS.brk, b); sfx("resume"); vibrate([150, 80, 150, 80, 300]); }
    breakBox.hidden = false;
    breakBox.dataset.tone = over ? "over" : "on";
    breakBox.innerHTML =
      '<div class="brkrow"><span class="pill" data-kind="' + (over ? "crit" : "good") + '">' + (over ? "Break over" : "Break") + "</span>" +
      '<span class="brkclock">' + (over ? "+" + fmt(-left) : fmt(Math.ceil(left))) + "</span></div>" +
      '<p class="brktext">' + esc(over ? "Next step. Press Start on it and this line goes away." : (b.label || "Break") + " · back at " + fmtClock(b.endAt) + " · out of the chair, no screen.") + "</p>" +
      '<div class="brkbtns"><button type="button" class="small" data-brk="ext">+5:00</button><button type="button" class="small" data-brk="stop">' + (over ? "Dismiss" : "Skip the rest") + "</button></div>";
    breakBox.querySelector('[data-brk="ext"]').addEventListener("click", () => breakExtend(300));
    breakBox.querySelector('[data-brk="stop"]').addEventListener("click", breakStop);
  }
  function breakTick() { // once a second: refresh the clock in place without rebuilding the buttons
    if (!breakBox || breakBox.hidden) { if (breakGet()) breakRender(); return; }
    const b = breakGet();
    if (!b) { breakRender(); return; }
    const left = breakLeft(b), over = left <= 0;
    if (over && (!b.chimed || breakBox.dataset.tone !== "over")) { breakRender(); return; }
    const c = breakBox.querySelector(".brkclock"); if (c) c.textContent = over ? "+" + fmt(-left) : fmt(Math.ceil(left));
  }
  function renderBreak(container, opts) { // call once per page; the band lives in `container`
    if (!container) return;
    breakBox = container; breakBox.className = "brkband"; breakBox.hidden = true;
    breakRender();
    clearInterval(breakIv); breakIv = setInterval(breakTick, 1000);
    const running = (opts && opts.running) || (() => false);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") { if (breakArmed) { notifDisarm(); breakArmed = false; } breakRender(); return; }
      const b = breakGet();                          // hidden during a break (and no run active): a notification at its end
      if (!b || b.chimed || running() || breakLeft(b) <= 0) return;
      notifArm([{ at: b.endAt, tag: "break", title: "Break over — next step", body: b.label || "", important: true }]); breakArmed = true;
    });
  }
  function renderBreakSettings(container) {
    if (!container) return;
    const cfg = getBreaks();
    container.innerHTML =
      '<div class="bgset">' +
      '<label>Break after a task — a block, a review, a CCS case with its feedback (mm:ss)<input type="text" id="brkTask" inputmode="numeric" value="' + fmt(cfg.taskSec) + '" style="font-family:var(--font-num);font-size:15px;padding:9px 10px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg);max-width:140px"></label>' +
      '<p class="note">The break starts by itself when the task ends and shows on every pacer page; it ends when the next block, review or case starts. The 10-minute stand after a 30-minute review chunk is in the Review page settings.</p>' +
      '<div class="formrow"><button type="button" class="small" id="brkSave">Save break</button><span class="note" id="brkMsg"></span></div>' +
      "</div>";
    container.querySelector("#brkSave").addEventListener("click", () => {
      const v = parseMS(container.querySelector("#brkTask").value);
      if (v == null || v < 60 || v > 3600) { container.querySelector("#brkMsg").textContent = "1:00 to 60:00."; return; }
      setBreaks({ taskSec: v }); container.querySelector("#brkMsg").textContent = "Saved: " + fmt(v) + " after a task.";
    });
  }

  const api = { KEYS, fmt, fmtSigned, parseMS, todayKey, fmtDate, fmtDay, fmtClock, newId, esc, readJSON, writeJSON,
    loadSessions, saveSessions, saveSession, deleteSession, mergeSessions, pctOf, countOf, parsePct, repairScores, ccsDone, dayCcs, caseNumOf, studyDay, uwDone, dayBlocks,
    getTheme, setTheme, applyTheme, setSound, getVolume, setVolume, audioInit, sfx, sfxLater, vibrate, keepAwake, releaseWake,
    renderNav, notice, getSync, setSync, syncNow, syncQuietly, loadParking, saveParking, standalone,
    device, setDeviceName, isIOS, isAndroid, live, bg, getBg, setBg, notifSupported, notifStatus, notifRequest, notifArm, notifDisarm,
    keepAliveStart, keepAliveStop, keepAliveActive, pipSupported, pipStart, pipStop, pipActive, renderBgSettings,
    getBreaks, setBreaks, breakGet, breakStart, breakStop, breakExtend, breakLeft, renderBreak, renderBreakSettings };
  repairScores();
  /* a new version took over this page's files: say so once, with a button — nothing reloads by itself */
  try {
    if ("serviceWorker" in navigator) {
      const had = !!navigator.serviceWorker.controller; let told = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!had || told) return; told = true;
        const n = notice("The pacer was updated. Reload to use the new version — timers and ticks stay.", "good", 600000);
        if (!n) return;
        const b = document.createElement("button"); b.type = "button"; b.textContent = "Reload"; b.className = "reload";
        b.addEventListener("click", () => location.reload());
        n.insertBefore(b, n.lastChild);
      });
      let looked = Date.now();                                        // a tab that was left open: back in front, it asks once whether a newer version is there (at most every ten minutes)
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible" || Date.now() - looked < 600000) return; looked = Date.now();
        try { navigator.serviceWorker.getRegistration().then(r => { if (r) r.update().catch(() => {}); }).catch(() => {}); } catch (e) {}
      });
    }
  } catch (e) {}
  return api;
})();
