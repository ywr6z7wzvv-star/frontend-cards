"use strict";

/* ---------- Data (loaded in boot) ---------- */
let DATA = { cats: [], qs: [] };
let QS = [];
let BY_ID = {};
let CAT_NAME = {};
let CAT_COUNT = {};
let EXP = {};            // question id -> markdown story from data/experience.md
let RU = {};             // question id -> { q, s, d } from data/questions.ru.md
let EXP_RU = {};         // question id -> story from data/experience.ru.md
let PLAN = null;         // interview plan from data/glam.json: { name, from, waves: [{ name, about, ids }] }
const isRu = () => S.settings.lang === 'ru';
// Text of a question field in the chosen language; falls back to English when not translated yet.
function T(q, f) { return (isRu() && RU[q.id] && RU[q.id][f]) || q[f]; }
function expText(id) { return (isRu() && EXP_RU[id]) || EXP[id]; }
const L = (en, ru) => isRu() ? ru : en;

/* ---------- Constants ---------- */
const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Leitner boxes: 0 = new/forgotten, 1..5 = increasing intervals
const INTERVALS = [MIN, 15 * MIN, DAY, 3 * DAY, 7 * DAY, 16 * DAY];
const LEARNED_BOX = 3;
// "Слабые": any card ever answered "Не знал" or "Сомневался" stays weak
// until it gets this many "Знал" in a row; a mistake resets the streak.
const WEAK_EXIT_STREAK = 3;
const LEGACY_LS_KEY = 'fe-cards.v1';   // progress format of the original single-file version

function defaults() {
  return {
    cards: {},
    fav: {},
    days: {},
    tickets: {},    // ticket number -> { attempts, best, last, passed, ts }
    run: null,      // ticket in progress: { key, ids, i, answers }
    favDel: {},     // question id -> time it was removed from favorites (for sync)
    resetAt: 0,     // time of the last "reset progress" (for sync)
    runTs: 0,       // time of the last change to the ticket in progress (for sync)
    deal: null,     // which questions are in which ticket: { t: [[question id, ...], ...], ts }
    settings: { theme: 'auto', details: false, exp: true, onlyExp: false, goal: 20, mode: 'smart', cats: null, view: 'cards', lang: 'en', off: ['vue'], knownCats: null, plan: false },
  };
}
let S = defaults();
let reviewsCount = 0;

/* ---------- Storage: IndexedDB ----------
   Database "fe-cards":
     cards   – key: question id, value: { box, due, seen, ok, fail, doubt, okStreak, last }
     kv      – keys: 'fav', 'favDel', 'days', 'settings', 'tickets', 'run', 'resetAt', 'sync'
     reviews – auto-increment log of every answer: { id, grade, box, ts }
   If IndexedDB is unavailable, everything falls back to one localStorage key. */
const DB_NAME = 'fe-cards', DB_VERSION = 1;
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const txDone = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });

const idb = {
  db: null,
  open() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB is not supported'));
      const r = indexedDB.open(DB_NAME, DB_VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('cards')) db.createObjectStore('cards');
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('reviews')) db.createObjectStore('reviews', { autoIncrement: true });
      };
      r.onsuccess = () => { this.db = r.result; resolve(); };
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('IndexedDB is blocked'));
    });
  },
  async load() {
    const tx = this.db.transaction(['cards', 'kv', 'reviews'], 'readonly');
    const cs = tx.objectStore('cards'), kv = tx.objectStore('kv');
    const [keys, vals, fav, days, settings, tickets, run, favDel, resetAt, runTs, deal, count] = await Promise.all([
      reqP(cs.getAllKeys()), reqP(cs.getAll()),
      reqP(kv.get('fav')), reqP(kv.get('days')), reqP(kv.get('settings')),
      reqP(kv.get('tickets')), reqP(kv.get('run')), reqP(kv.get('favDel')), reqP(kv.get('resetAt')), reqP(kv.get('runTs')),
      reqP(kv.get('deal')), reqP(tx.objectStore('reviews').count()),
    ]);
    const cards = {};
    keys.forEach((k, i) => { cards[k] = vals[i]; });
    return { cards, fav, days, settings, tickets, run, favDel, resetAt, runTs, deal, reviewsCount: count, empty: !settings && !keys.length };
  },
  write(stores, fn) {
    const tx = this.db.transaction(stores, 'readwrite');
    fn(tx);
    return txDone(tx);
  },
  answer(id, card, days, review) {
    return this.write(['cards', 'kv', 'reviews'], tx => {
      tx.objectStore('cards').put(card, id);
      tx.objectStore('kv').put(days, 'days');
      tx.objectStore('reviews').add(review);
    });
  },
  putKV(key, value) { return this.write(['kv'], tx => tx.objectStore('kv').put(value, key)); },
  getKV(key) { return reqP(this.db.transaction('kv').objectStore('kv').get(key)); },
  putCards(cards) { return this.write(['cards'], tx => Object.entries(cards).forEach(([id, c]) => tx.objectStore('cards').put(c, id))); },
  reviews() { return reqP(this.db.transaction('reviews').objectStore('reviews').getAll()); },
  replace(state, reviews) {
    return this.write(['cards', 'kv', 'reviews'], tx => {
      const cs = tx.objectStore('cards'), kv = tx.objectStore('kv'), rs = tx.objectStore('reviews');
      cs.clear(); rs.clear();
      Object.entries(state.cards).forEach(([id, c]) => cs.put(c, id));
      kv.put(state.fav, 'fav'); kv.put(state.days, 'days'); kv.put(state.settings, 'settings');
      kv.put(state.tickets || {}, 'tickets'); kv.put(state.run || null, 'run');
      kv.put(state.favDel || {}, 'favDel'); kv.put(state.resetAt || 0, 'resetAt'); kv.put(state.runTs || 0, 'runTs');
      kv.put(state.deal || null, 'deal');
      (reviews || []).forEach(r => rs.add(r));
    });
  },
};

// Fallback: whole state as JSON in localStorage (no review log).
const ls = {
  load() {
    const raw = localStorage.getItem(LEGACY_LS_KEY);
    const s = raw ? JSON.parse(raw) : {};
    return { cards: s.cards || {}, fav: s.fav, days: s.days, settings: s.settings, tickets: s.tickets, run: s.run, favDel: s.favDel, resetAt: s.resetAt, runTs: s.runTs, deal: s.deal, reviewsCount: 0, empty: !raw };
  },
  dump() { localStorage.setItem(LEGACY_LS_KEY, JSON.stringify(S)); return Promise.resolve(); },
  answer() { return this.dump(); },
  putKV() { return this.dump(); },
  getKV() { return Promise.resolve(null); },
  putCards() { return this.dump(); },
  reviews() { return Promise.resolve([]); },
  replace() { return this.dump(); },
};

let backend = idb;
let persisted = false;
let warnedSave = false;
function persist(p) {
  return Promise.resolve(p).catch(err => {
    console.error('Save failed', err);
    if (!warnedSave) { warnedSave = true; toast('Не удалось сохранить прогресс'); }
  });
}

async function initStorage() {
  try {
    await idb.open();
  } catch (err) {
    console.warn('IndexedDB unavailable, using localStorage', err);
    backend = ls;
  }
  let loaded;
  try { loaded = await backend.load(); } catch (err) { console.error(err); loaded = { cards: {}, empty: true, reviewsCount: 0 }; }

  // One-time migration from the original single-file version (localStorage).
  if (backend === idb && loaded.empty) {
    try {
      const raw = localStorage.getItem(LEGACY_LS_KEY);
      if (raw) {
        const old = JSON.parse(raw);
        loaded = { cards: old.cards || {}, fav: old.fav, days: old.days, settings: old.settings, reviewsCount: 0 };
        S = mergeState(loaded);
        await idb.replace(S, []);
        localStorage.removeItem(LEGACY_LS_KEY);
      }
    } catch (err) { console.warn('Legacy migration skipped', err); }
  }
  S = mergeState(loaded);
  reviewsCount = loaded.reviewsCount || 0;
  await backfillStreaks();
  try { syncCfg = await backend.getKV('sync'); } catch (err) { syncCfg = null; }

  // Ask the browser not to evict our data under storage pressure.
  try {
    if (navigator.storage && navigator.storage.persist) {
      persisted = await navigator.storage.persisted();
      if (!persisted) persisted = await navigator.storage.persist();
    }
  } catch (err) { /* not supported */ }
}

// Cards saved before okStreak/doubt existed: rebuild both from the review log.
async function backfillStreaks() {
  const old = Object.keys(S.cards).filter(id => S.cards[id].okStreak === undefined);
  if (!old.length) return;
  let reviews = [];
  try { reviews = await backend.reviews(); } catch (err) { /* no log: approximate below */ }
  const byId = {};
  reviews.forEach(r => { (byId[r.id] = byId[r.id] || []).push(r); });
  const changed = {};
  old.forEach(id => {
    const c = S.cards[id], log = (byId[id] || []).sort((a, b) => a.ts - b.ts);
    if (log.length) {
      c.doubt = log.filter(r => r.grade === 1).length;
      c.okStreak = 0;
      log.forEach(r => { c.okStreak = r.grade === 2 ? c.okStreak + 1 : 0; });
    } else {
      c.doubt = c.doubt || 0;
      c.okStreak = c.box === 0 ? 0 : c.fail ? 0 : c.ok;
    }
    changed[id] = c;
  });
  await persist(backend.putCards(changed));
}

// Topics that existed before topics could be switched off (used to find new ones).
const ORIGINAL_CATS = ['js', 'css', 'react', 'vue', 'general', 'ts', 'perf', 'browser', 'security', 'architecture', 'testing', 'a11y', 'tooling', 'behavioral'];
// Switched-off topics are left out of studying and tickets, but stay in the catalog and search.
// "Search-only" topics (live coding) never go into study, tickets or progress:
// they are found through search on the Interview tab and in the catalog.
const isSearchOnly = cat => DATA.cats.some(c => c.id === cat && c.searchOnly);
const topicCats = () => DATA.cats.filter(c => !c.searchOnly);
const isOn = cat => !isSearchOnly(cat) && !S.settings.off.includes(cat);
const onCats = () => DATA.cats.filter(c => isOn(c.id));
const onQS = () => QS.filter(q => isOn(q.cat));
function mergeState(s) {
  const d = defaults();
  const settings = { ...d.settings, ...(s.settings || {}) };
  const allCats = DATA.cats.map(c => c.id);
  // Topics added in an update join the deck automatically.
  const known = Array.isArray(settings.knownCats) ? settings.knownCats : ORIGINAL_CATS;
  const fresh = allCats.filter(c => !known.includes(c));
  const cats = Array.isArray(settings.cats) ? settings.cats.filter(c => allCats.includes(c)) : allCats;
  settings.cats = [...new Set([...cats, ...fresh])];
  settings.knownCats = allCats;
  settings.off = Array.isArray(settings.off) ? settings.off.filter(c => allCats.includes(c)) : ['vue'];
  return { cards: s.cards || {}, fav: s.fav || {}, days: s.days || {}, tickets: s.tickets || {}, run: s.run || null, favDel: s.favDel || {}, resetAt: s.resetAt || 0, runTs: s.runTs || 0, deal: validDeal(s.deal), settings };
}
const saveSettings = () => persist(backend.putKV('settings', S.settings));
const saveFav = () => { touched(); return persist(Promise.all([backend.putKV('fav', S.fav), backend.putKV('favDel', S.favDel)])); };
const saveDeal = () => persist(backend.putKV('deal', S.deal));
const saveTickets = () => { touched(); return persist(backend.putKV('tickets', S.tickets)); };
const saveRun = () => {
  S.runTs = Date.now();
  touched();
  return persist(Promise.all([backend.putKV('run', S.run), backend.putKV('runTs', S.runTs)]));
};

/* ---------- Helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function dayKey(t = Date.now()) {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function card(id) { return S.cards[id] || null; }
function status(id) {
  const c = card(id);
  if (!c) return 'new';
  if (c.box >= LEARNED_BOX) return 'learned';
  if (c.box === 0) return 'weak';
  return 'learning';
}
const STATUS_LABEL = { new: 'Новая', weak: 'Не знаю', learning: 'Учу', learned: 'Выучено' };
function fmtInterval(ms) {
  if (ms < HOUR) return Math.round(ms / MIN) + ' мин';
  if (ms < DAY) return Math.round(ms / HOUR) + ' ч';
  return Math.round(ms / DAY) + ' дн';
}
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast fade-in'; el.setAttribute('role', 'status'); el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1800);
}
function streak() {
  let n = 0, t = Date.now();
  if (!S.days[dayKey(t)]) t -= DAY;          // today not started yet: count from yesterday
  while (S.days[dayKey(t)]) { n++; t -= DAY; }
  return n;
}
function updateLang() {
  const b = $('#langBtn');
  if (b) { b.textContent = isRu() ? 'RU' : 'EN'; b.setAttribute('aria-label', isRu() ? 'Язык вопросов: русский' : 'Язык вопросов: английский'); }
}
function updatePill() {
  const n = streak(), today = S.days[dayKey()] || 0;
  $('#streakPill').innerHTML = '🔥 ' + n + ' ' + plural(n, 'день', 'дня', 'дней') + ' · ' + today + ' сегодня';
}
const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

/* ---------- Spaced repetition ---------- */
function nextState(id, grade) { return applyGrade(card(id), grade, Date.now()); }
// One review applied to a card state. Pure: replaying the review log gives the same cards.
function applyGrade(prev, grade, now) {
  const c = { box: 0, due: now, seen: 0, ok: 0, fail: 0, ...(prev || {}) };
  if (grade === 0) { c.box = 0; c.fail++; }
  else if (grade === 1) { c.box = c.box > 2 ? c.box - 1 : Math.max(1, c.box); c.doubt = (c.doubt || 0) + 1; }
  else { c.box = Math.min(5, c.box + 1); c.ok++; }
  c.okStreak = grade === 2 ? (c.okStreak || 0) + 1 : 0;
  const iv = grade === 1 ? Math.max(5 * MIN, Math.min(INTERVALS[c.box] / 2, DAY)) : INTERVALS[c.box];
  c.due = now + iv; c.seen++; c.last = now;
  return { c, iv };
}
function previewInterval(id, grade) { return nextState(id, grade).iv; }
function grade(id, g) {
  const c = nextState(id, g).c;
  S.cards[id] = c;
  const k = dayKey(); S.days[k] = (S.days[k] || 0) + 1;
  reviewsCount++;
  persist(backend.answer(id, c, S.days, { id, grade: g, box: c.box, ts: c.last }));
  touched();
  updatePill();
}

function isWeak(id) {
  const c = card(id);
  return !!c && (c.fail + (c.doubt || 0)) > 0 && (c.okStreak || 0) < WEAK_EXIT_STREAK;
}

/* ---------- Interview plan ("Собес: Glam") ----------
   data/glam.json lists the cards for one interview in waves, most important first.
   While the plan is on, "Учить" shows only these cards (live coding included):
   first every card of a wave once, in the file order, then the next wave opens.
   "Once" means answered on or after `from`, so older progress doesn't skip a card,
   and synced devices agree on what is done. Answers go into the common progress. */
const planOn = () => !!PLAN && S.settings.plan;
const inPlan = id => !!PLAN && PLAN.waves.some(w => w.ids.includes(id));
function planDone(id) { const c = card(id); return !!c && (c.last || 0) >= PLAN.start; }
// The wave being studied now; -1 when every card has been answered once.
const planWave = () => PLAN.waves.findIndex(w => w.ids.some(id => !planDone(id)));
// "План" and "Случайно" work with the current wave only; "Слабые" and "Избранное"
// with every open one: the finished waves and the current one.
const planAllOpen = () => planWave() < 0 || S.settings.mode === 'weak' || S.settings.mode === 'fav';
function planIds() {
  const k = planWave();
  return planAllOpen() ? PLAN.waves.slice(0, k < 0 ? PLAN.waves.length : k + 1).flatMap(w => w.ids) : PLAN.waves[k].ids;
}
// Repeating one wave (the button under it on "Прогресс", mode "repeat0", "repeat1", ...):
// its cards whose last answer was not "Знал", in a circle until all of them are known.
const repeatIds = w => w.ids.filter(id => planDone(id) && !(card(id).okStreak > 0));
function repeatWave() {
  const m = planOn() && /^repeat(\d+)$/.exec(S.settings.mode);
  return m && PLAN.waves[+m[1]] || null;
}
let skippedAt = {};   // question id -> when it was skipped, so a skipped card goes to the end of the circle
function pickRepeat(list) {
  const at = q => Math.max(card(q.id).last, skippedAt[q.id] || 0);
  return list.slice().sort((a, b) => at(a) - at(b))[0] || null;
}
// The current wave goes first, in the file order; nothing from finished waves gets in between
// (they have their own "Повторить" button). When every wave is done: usual spaced repetition.
function pickPlan(cand) {
  const now = Date.now(), wave = PLAN.waves[planWave()];
  if (wave) {
    const todo = wave.ids.filter(id => !planDone(id));
    return cand.find(q => todo.includes(q.id)) || BY_ID[todo[0]];   // `cand` keeps the file order
  }
  const byDue = (a, b) => card(a.id).due - card(b.id).due;
  const due = cand.filter(q => card(q.id).due <= now).sort((a, b) => card(a.id).box - card(b.id).box || byDue(a, b));
  return due[0] || cand.slice().sort(byDue)[0];
}

function pool() {
  const repeat = repeatWave();
  if (repeat) return repeatIds(repeat).map(id => BY_ID[id]);
  const cats = new Set(S.settings.cats);
  let list = planOn() ? planIds().map(id => BY_ID[id]) : QS.filter(q => cats.has(q.cat) && isOn(q.cat));
  if (S.settings.onlyExp && !planOn()) list = list.filter(q => EXP[q.id]);
  const mode = S.settings.mode;
  if (mode === 'weak') list = list.filter(q => isWeak(q.id));
  if (mode === 'fav') list = list.filter(q => S.fav[q.id]);
  return list;
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
let lastShown = [];
function pickNext() {
  const list = pool();
  if (!list.length) return null;
  if (repeatWave()) return pickRepeat(list);
  const recent = new Set(lastShown);
  const fresh = list.length > lastShown.length + 1 ? list.filter(q => !recent.has(q.id)) : list.filter(q => q.id !== lastShown[lastShown.length - 1]);
  const cand = fresh.length ? fresh : list;
  if (S.settings.mode !== 'smart') return shuffle(cand.slice())[0];
  if (planOn()) return pickPlan(cand);
  const now = Date.now();
  const due = cand.filter(q => { const c = card(q.id); return c && c.due <= now; });
  if (due.length) {
    // weakest boxes first, a little randomness inside a box
    due.sort((a, b) => card(a.id).box - card(b.id).box || Math.random() - .5);
    return due[0];
  }
  const unseen = cand.filter(q => !card(q.id));
  if (unseen.length) return shuffle(unseen)[0];
  return cand.slice().sort((a, b) => card(a.id).due - card(b.id).due)[0];
}

/* ---------- Markdown ---------- */
const KW = new Set(('const let var function return if else for while do switch case default break continue new class extends super this ' +
  'import export from as async await try catch finally throw typeof instanceof in of void delete yield static get set null undefined true false ' +
  'type interface enum implements private public protected readonly keyof infer satisfies declare module namespace abstract never unknown any').split(' '));
function highlight(code, lang) {
  const out = [];
  const re = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[\s\S]*?-->|#[^\n]*(?=\n|$))|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b\d[\d_.]*[a-z%]*\b)|(<\/?[A-Za-z][\w.-]*)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$-]*)/g;
  const hashComments = lang === 'bash' || lang === 'yaml';
  let last = 0, m;
  while ((m = re.exec(code))) {
    out.push(esc(code.slice(last, m.index)));
    const [t] = m;
    if (m[1]) {
      if (t[0] === '#' && !hashComments) { out.push(esc(t[0])); re.lastIndex = m.index + 1; last = re.lastIndex; continue; }
      out.push('<span class="tk-c">' + esc(t) + '</span>');
    }
    else if (m[2]) out.push('<span class="tk-s">' + esc(t) + '</span>');
    else if (m[3]) out.push('<span class="tk-n">' + esc(t) + '</span>');
    else if (m[4]) out.push('&lt;' + (t[1] === '/' ? '/' : '') + '<span class="tk-t">' + esc(t.replace(/^<\/?/, '')) + '</span>');
    else if (m[5]) out.push(KW.has(t) ? '<span class="tk-k">' + t + '</span>' : '<span class="tk-f">' + esc(t) + '</span>');
    else out.push(KW.has(t) ? '<span class="tk-k">' + t + '</span>' : esc(t));
    last = re.lastIndex;
  }
  out.push(esc(code.slice(last)));
  return out.join('');
}
function inline(text) {
  // code spans become placeholders so bold/italic can wrap them
  const codes = [];
  const withSlots = text.replace(/`([^`]+)`/g, (_, c) => '\u0000' + (codes.push('<code>' + esc(c) + '</code>') - 1) + '\u0000');
  return esc(withSlots)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i]);
}
function md(src) {
  const lines = src.split('\n');
  const html = [];
  let i = 0;
  const isList = l => /^\s*(?:[-*]|\d+\.)\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^```(\w*)/);
    if (fence) {
      const buf = []; i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++;
      html.push('<pre><code>' + highlight(buf.join('\n'), fence[1]) + '</code></pre>');
      continue;
    }
    if (line.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const row = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const head = row(line); i += 2;
      const body = [];
      while (i < lines.length && lines[i].startsWith('|')) body.push(row(lines[i++]));
      html.push('<div class="table-wrap"><table><thead><tr>' + head.map(h => '<th>' + inline(h) + '</th>').join('') +
        '</tr></thead><tbody>' + body.map(r => '<tr>' + r.map(c => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>');
      continue;
    }
    if (line.startsWith('>')) {
      const buf = [];
      while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^>\s?/, ''));
      html.push('<blockquote>' + buf.filter(Boolean).map(b => '<p>' + inline(b) + '</p>').join('') + '</blockquote>');
      continue;
    }
    if (isList(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && (isList(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        const l = lines[i];
        const indent = l.match(/^\s*/)[0].length;
        const text = l.replace(/^\s*(?:[-*]|\d+\.)\s+/, '');
        if (indent >= 2 && items.length && isList(l)) items[items.length - 1].sub.push(text);
        else if (indent >= 2 && items.length) items[items.length - 1].text += ' ' + l.trim();
        else items.push({ text, sub: [] });
        i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      html.push('<' + tag + '>' + items.map(it => '<li>' + inline(it.text) +
        (it.sub.length ? '<ul>' + it.sub.map(s => '<li>' + inline(s) + '</li>').join('') + '</ul>' : '') + '</li>').join('') + '</' + tag + '>');
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith('```') && !isList(lines[i]) && !lines[i].startsWith('|') && !lines[i].startsWith('>')) buf.push(lines[i++]);
    html.push('<p>' + inline(buf.join(' ')) + '</p>');
  }
  return html.join('');
}

/* ---------- Experience stories ----------
   data/experience.md format:
     ## <question-id>
     story in markdown…
   HTML comments <!-- … --> are notes for editing and are not shown. */
function parseExperience(text) {
  const out = {};
  const parts = text.replace(/<!--[\s\S]*?-->/g, '').split(/^##[ \t]+([\w-]+)[ \t]*$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const body = (parts[i + 1] || '').trim();
    if (body) out[parts[i]] = body;
  }
  return out;
}
/* data/questions.ru.md format:
     ## <question-id>
     Заголовок вопроса
     --- short
     короткий ответ
     --- details
     подробный ответ
   Any part may be missing: the English text is shown instead. */
function parseRuQuestions(text) {
  const out = {};
  // Text before the first "## id" (the header note) is dropped. Comments inside answers are kept:
  // some code examples contain <!-- --> on purpose.
  const parts = text.split(/^##[ \t]+([\w-]+)[ \t]*$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const [title, rest = ''] = parts[i + 1].split(/^---[ \t]+short[ \t]*$/m);
    const [short, details = ''] = rest.split(/^---[ \t]+details[ \t]*$/m);
    const e = {};
    if (title.trim()) e.q = title.trim();
    if (short.trim()) e.s = short.trim();
    if (details.trim()) e.d = details.trim();
    out[parts[i]] = e;
  }
  return out;
}
function expBlock(id) {
  if (!EXP[id] || !S.settings.exp) return '';
  return '<div class="exp md"><div class="label">' + L('From my experience', 'Из моего опыта') + '</div>' + md(expText(id)) + '</div>';
}

/* ---------- Search ----------
   Results come in two groups: every query word is in the question title,
   or the words are found only in the answers. Russian terms are mapped to
   English ones, and text typed in the wrong keyboard layout is fixed. */
const RU_TERMS = {
  'замыкан': 'closure', 'промис': 'promise', 'асинхрон': 'async', 'всплыт': 'bubbling', 'погружен': 'capturing',
  'делегир': 'delegation', 'прототип': 'prototyp', 'наследов': 'inherit', 'контекст': 'context', 'цикл': 'loop',
  'событ': 'event', 'микрозадач': 'microtask', 'макрозадач': 'macrotask', 'генератор': 'generator', 'каррир': 'curry',
  'рекурс': 'recursion', 'регуляр': 'regular expression', 'сборщик': 'garbage', 'мусор': 'garbage', 'утечк': 'leak',
  'копирова': 'copy', 'глубок': 'deep', 'стрелоч': 'arrow', 'деструкт': 'destructur', 'спред': 'spread',
  'полифил': 'polyfill', 'класс': 'class', 'функци': 'function', 'объект': 'object', 'массив': 'array',
  'тип': 'type', 'дженерик': 'generic', 'интерфейс': 'interface', 'хук': 'hook', 'состоян': 'state',
  'пропс': 'props', 'ключ': 'key', 'рендер': 'render', 'реконсил': 'reconciliation', 'виртуал': 'virtual',
  'мемоиз': 'memo', 'контролир': 'controlled', 'редакс': 'redux', 'стейт': 'state', 'реактивн': 'reactiv',
  'вычисля': 'computed', 'слот': 'slot', 'директив': 'directive', 'жизнен': 'lifecycle', 'модификатор': 'modifier',
  'роутинг': 'rout', 'маршрут': 'rout', 'гидратац': 'hydration', 'серверн': 'server', 'кэш': 'cach', 'кеш': 'cach',
  'производител': 'performance', 'оптимиз': 'optimiz', 'бандл': 'bundle', 'картинк': 'image', 'изображен': 'image',
  'шрифт': 'font', 'ленив': 'lazy', 'дебаунс': 'debounce', 'троттл': 'throttle', 'воркер': 'worker',
  'безопасн': 'security', 'куки': 'cookie', 'хранилищ': 'storage', 'токен': 'token', 'авториз': 'auth',
  'доступност': 'accessib', 'фокус': 'focus', 'тест': 'test', 'мок': 'mock', 'специфичн': 'specificity',
  'позиционир': 'position', 'центрир': 'center', 'анимац': 'animation', 'флекс': 'flex', 'грид': 'grid',
  'селектор': 'selector', 'псевдо': 'pseudo', 'препроцессор': 'preprocessor', 'миксин': 'mixin', 'семантик': 'semantic',
  'адаптив': 'responsive', 'медиа': 'media', 'тень': 'shadow', 'запрос': 'request', 'метод': 'method',
  'сокет': 'websocket', 'гит': 'git', 'ребейз': 'rebase', 'мерж': 'merge', 'ветк': 'branch', 'коммит': 'commit',
  'паттерн': 'pattern', 'ооп': 'oop', 'солид': 'solid', 'архитектур': 'architecture', 'микрофронт': 'micro-frontend',
  'дизайн': 'design', 'структур': 'structure', 'монорепо': 'monorepo', 'линтер': 'lint', 'бандлер': 'bundler',
  'ревью': 'review', 'ментор': 'mentor', 'оценк': 'estimat', 'дедлайн': 'deadline', 'техдолг': 'technical debt',
  'долг': 'debt', 'несоглас': 'disagree', 'конфликт': 'disagree', 'проект': 'project', 'ошибк': 'error',
  'обработк': 'handl', 'отмен': 'cancel', 'наблюдат': 'observer', 'интернационал': 'i18n', 'перевод': 'i18n',
  'индекс': 'index', 'транзакц': 'transaction', 'миграц': 'migration', 'контейнер': 'container', 'образ': 'image',
  'очеред': 'queue', 'брокер': 'broker', 'нода': 'node', 'ноде': 'node', 'нест': 'nest', 'докер': 'docker',
  'кубер': 'kubernetes', 'пагинац': 'pagination', 'блокировк': 'lock', 'дедлок': 'deadlock', 'репликац': 'replication',
  'шардир': 'shard', 'партиц': 'partition', 'представлен': 'view', 'изоляц': 'isolation', 'внедрен': 'injection',
  'зависимост': 'dependenc', 'нормализ': 'normaliz', 'сесси': 'session', 'идемпотент': 'idempot',
  'микросервис': 'microservice', 'монолит': 'monolith', 'поток': 'stream', 'стрим': 'stream', 'буфер': 'buffer',
  'база': 'database', 'базы': 'database', 'базе': 'database', 'постгр': 'postgres', 'джоин': 'join',
  'вакуум': 'vacuum', 'проба': 'probe', 'пробы': 'probe', 'секрет': 'secret', 'масштаб': 'scal', 'логир': 'logging',
  'метрик': 'metric', 'трассир': 'trac', 'пул': 'pool', 'деньг': 'money', 'гард': 'guard', 'перехватчик': 'interceptor',
  'пайп': 'pipe', 'декоратор': 'decorator', 'модул': 'module', 'абстракт': 'abstract', 'кластер': 'cluster',
  'лимит': 'limit', 'ограничен': 'limit constraint', 'деплой': 'deploy', 'сага': 'saga', 'аутентиф': 'authentication',
  'скобк': 'bracket', 'анаграм': 'anagram', 'купон': 'slip', 'ставк': 'bet', 'коэф': 'odds', 'экспресс': 'express',
  'сжат': 'compress', 'группир': 'group', 'ретрай': 'retry', 'эмиттер': 'emitter', 'клонир': 'clone',
};
const RU_LAYOUT = 'йцукенгшщзхъфывапролджэячсмитьбю.ё';
const EN_LAYOUT = "qwertyuiop[]asdfghjkl;'zxcvbnm,./`";
function fixLayout(word) { return [...word].map(ch => { const i = RU_LAYOUT.indexOf(ch); return i >= 0 ? EN_LAYOUT[i] : ch; }).join(''); }
function wordVariants(word) {
  const out = new Set([word]);
  if (/[а-яё]/.test(word)) {
    for (const [stem, en] of Object.entries(RU_TERMS)) {
      if (word.startsWith(stem) || (word.length >= 4 && stem.startsWith(word))) en.split(' ').forEach(w => out.add(w));
    }
    if (word.length >= 3) out.add(fixLayout(word));
  }
  return [...out];
}
const plain = s => s.replace(/`/g, '').toLowerCase();
let searchIndex = null;
function buildIndex() {
  searchIndex = QS.map(q => {
    const ru = RU[q.id] || {};
    return {
      q,
      title: plain(q.q + ' ' + (ru.q || '')),
      short: plain(q.s + ' ' + (ru.s || '') + (isSearchOnly(q.cat) ? ' live coding лайвкодинг задача' : '')),
      rest: plain(q.d + ' ' + (ru.d || '') + ' ' + (EXP[q.id] || '') + ' ' + (EXP_RU[q.id] || '')),
    };
  });
}
// Returns { title: [...], body: [...], words } — words are the variant lists, for highlighting.
function search(text, filter = () => true) {
  if (!searchIndex) buildIndex();
  const words = text.toLowerCase().split(/[\s,]+/).filter(Boolean).map(wordVariants);
  if (!words.length) return { title: [], body: [], words };
  const has = (hay, vs) => vs.some(v => hay.includes(v));
  const title = [], body = [];
  for (const e of searchIndex) {
    if (!filter(e.q)) continue;
    const inTitle = words.map(vs => has(e.title, vs));
    if (inTitle.every(Boolean)) {
      // whole-word and early matches rank higher
      let score = 0;
      words.forEach(vs => vs.forEach(v => {
        const i = e.title.indexOf(v);
        if (i < 0) return;
        score += 10 - Math.min(9, Math.floor(i / 12));
        if (new RegExp('\\b' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(e.title)) score += 5;
      }));
      title.push({ q: e.q, score });
    } else if (words.every((vs, k) => inTitle[k] || has(e.short, vs) || has(e.rest, vs))) {
      let score = inTitle.filter(Boolean).length * 20;
      words.forEach(vs => { if (has(e.short, vs)) score += 5; });
      body.push({ q: e.q, score });
    }
  }
  const by = (a, b) => b.score - a.score;
  return { title: title.sort(by).map(r => r.q), body: body.sort(by).map(r => r.q), words };
}
// Wraps matches in <mark>, touching only text outside of HTML tags.
function markMatches(html, words) {
  const vs = [...new Set(words.flat())].filter(v => v.length > 1).sort((a, b) => b.length - a.length);
  if (!vs.length) return html;
  const re = new RegExp('(' + vs.map(v => esc(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  return html.split(/(<[^>]+>)/).map(part => part.startsWith('<') ? part : part.replace(re, '<mark>$1</mark>')).join('');
}
const divider = (label, n) => '<div class="divider"><span>' + label + ' · ' + n + '</span></div>';

/* ---------- Icons ---------- */
const ICON_STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.3l-5.6 2.9 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>';
const ICON_STAR_O = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.3l-5.6 2.9 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>';
function starBtn(id) {
  const on = !!S.fav[id];
  return '<button class="star" data-fav="' + id + '" aria-pressed="' + on + '" aria-label="' + (on ? 'Убрать из избранного' : 'В избранное') + '">' + (on ? ICON_STAR : ICON_STAR_O) + '</button>';
}
function boxDots(id) {
  const c = card(id), box = c ? c.box : 0;
  let h = '<span class="boxdots" title="Уровень ' + box + ' из 5" aria-label="Уровень ' + box + ' из 5">';
  for (let k = 1; k <= 5; k++) h += '<i class="' + (k <= box ? 'on' : '') + '"></i>';
  return h + '</span>';
}
function metaRow(q) {
  return '<div class="card-meta"><span class="tag">' + esc(CAT_NAME[q.cat]) + '</span>' +
    (q.x ? '<span class="tag senior">Senior+</span>' : '') +
    (EXP[q.id] ? '<span class="tag has-exp" title="Есть история из опыта" aria-label="Есть история из опыта">💼</span>' : '') +
    (isSearchOnly(q.cat) && !card(q.id) ? '' : boxDots(q.id)) + starBtn(q.id) + '</div>';
}

/* ---------- Views ---------- */
const view = $('#view');
let current = null;       // current study card id
let revealed = false;
let forcedNext = null;
let pinned = null;        // card opened with "Учить эту карточку": stays even if it isn't in the deck
let detailsOpen = false;
let animateNext = true;

const VIEW_SWITCH = () => '<div class="toolbar"><div class="seg full two" role="group" aria-label="Формат">' +
  [['cards', 'Карточки'], ['tickets', 'Билеты']].map(([v, l]) => '<button data-view="' + v + '" aria-pressed="' + (S.settings.view === v) + '">' + l + '</button>').join('') + '</div></div>';

// Question card used by both the card deck and tickets. `t` prefixes the action names for tickets.
function questionArticle(q, t) {
  let h = '<article class="card' + (animateNext ? ' fade-in' : '') + '">' + metaRow(q) + '<h2 class="question">' + inline(T(q, 'q')) + '</h2>';
  if (!revealed) {
    h += '<p class="hint">Ответь вслух, как на собеседовании, а потом открой ответ и честно оцени себя.' +
      (EXP[q.id] && S.settings.exp ? ' <strong>💼 Тут есть история из опыта</strong> — попробуй вспомнить свой пример.' : '') + '</p>' +
      '<div class="reveal-row"><button class="btn primary" data-act="' + (t ? 'treveal' : 'reveal') + '">Показать ответ</button>' +
      (t ? '' : '<button class="btn" data-act="skip" aria-label="Пропустить">Пропустить</button>') + '</div>';
  } else {
    h += '<div class="short md"><div class="label">' + L('Short answer', 'Коротко') + '</div>' + md(T(q, 's')) + '</div>';
    h += expBlock(q.id);
    h += '<button class="details-toggle" data-act="details" aria-expanded="' + detailsOpen + '">' + (detailsOpen ? 'Скрыть подробности ▴' : 'Подробный ответ ▾') + '</button>';
    if (detailsOpen) h += '<div class="details md">' + md(T(q, 'd')) + '</div>';
  }
  h += '</article>';
  if (revealed) {
    const a = t ? 'data-tgrade' : 'data-grade';
    h += '<div class="grades" role="group" aria-label="Оценка">' +
      '<button class="grade bad" ' + a + '="0">Не знал<small>' + fmtInterval(previewInterval(q.id, 0)) + '</small></button>' +
      '<button class="grade warn" ' + a + '="1">Сомневался<small>' + fmtInterval(previewInterval(q.id, 1)) + '</small></button>' +
      '<button class="grade good" ' + a + '="2">Знал<small>' + fmtInterval(previewInterval(q.id, 2)) + '</small></button></div>';
  }
  return h;
}

function planChip() {
  const repeat = repeatWave();
  if (repeat) return '<button class="chip" data-mode="smart" aria-label="Закончить повтор и вернуться к плану">Повтор: ' + esc(repeat.name) + ' ✕</button>';
  const k = planWave(), w = PLAN.waves[k];
  return '<a class="chip" href="#/progress" title="' + esc(PLAN.name) + '">' +
    (w && k && planAllOpen() ? 'Волны 0–' + k : w ? esc(w.name) + ' · ' + w.ids.filter(planDone).length + ' из ' + w.ids.length : 'все волны пройдены') + '</a>';
}
function renderStudy() {
  const plan = planOn();
  if (S.settings.view === 'tickets' && !plan) { renderTickets(); animateNext = false; return; }
  if (!current || !BY_ID[current] || current !== pinned && !pool().some(q => q.id === current)) {
    pinned = forcedNext;
    current = forcedNext || (pickNext() || {}).id || null;
    forcedNext = null; revealed = false; detailsOpen = S.settings.details;
  }
  const today = S.days[dayKey()] || 0, goal = S.settings.goal;
  const modes = [['smart', plan ? 'План' : 'Умный'], ['random', 'Случайно'], ['weak', 'Слабые'], ['fav', 'Избранное']];
  const selCats = S.settings.cats.filter(isOn).length, allOn = onCats().length;
  let h = (plan ? '' : VIEW_SWITCH()) + '<div class="toolbar"><div class="seg full" role="group" aria-label="Режим">' +
    modes.map(([m, l]) => '<button data-mode="' + m + '" aria-pressed="' + (S.settings.mode === m) + '">' + l + '</button>').join('') + '</div></div>';
  h += '<div class="session">' + (plan ? planChip() : '<button class="chip" data-open="cats">Темы: ' + (selCats === allOn ? 'все' : selCats + ' из ' + allOn) + (S.settings.onlyExp ? ' · 💼' : '') + ' ▾</button>') +
    '<span>' + today + ' / ' + goal + '</span><div class="goalbar" title="Цель на день"><div style="width:' + Math.min(100, today / goal * 100) + '%"></div></div><span>' + pool().length + (repeatWave() ? ' осталось' : ' в колоде') + '</span></div>';
  if (!current) {
    if (repeatWave()) {
      view.innerHTML = h + '<div class="card empty"><h2>Всё повторено</h2><p>На каждую карточку этой волны последний ответ — «Знал».</p><button class="btn primary" data-mode="smart">Вернуться к плану</button></div>';
      return;
    }
    const msg = S.settings.mode === 'fav' ? ['Избранное пусто', 'Отмечай сложные вопросы звёздочкой, чтобы гонять их отдельно.']
      : S.settings.mode === 'weak' ? ['Слабых карточек нет', 'Сюда попадают вопросы, где ты ответил «Не знал» или «Сомневался». Вопрос уходит отсюда после ' + WEAK_EXIT_STREAK + ' «Знал» подряд.']
      : ['Колода пуста', 'Выбери хотя бы одну тему.'];
    view.innerHTML = h + '<div class="card empty"><h2>' + msg[0] + '</h2><p>' + msg[1] + '</p></div>';
    return;
  }
  h += questionArticle(BY_ID[current], false);
  view.innerHTML = h;
  animateNext = false;
}

function nextCard() {
  if (current) { lastShown.push(current); if (lastShown.length > 8) lastShown.shift(); }
  current = (pickNext() || {}).id || null;
  revealed = false; detailsOpen = S.settings.details; animateNext = true;
  renderStudy();
  window.scrollTo(0, 0);
}

/* ---------- Tickets ----------
   Questions are dealt into ~20-question tickets. The deal is stored (and synced),
   so changes to the question set touch only the tickets they concern:
   - a question removed from questions.json simply disappears from its ticket;
   - a new question goes to the last ticket (a new one opens when it's full);
   - switching a topic off only hides its questions, the deal itself doesn't change.
   The stored deal covers every question of every topic; TICKETS is what's visible now.
   A ticket result counts only while the ticket has the questions it was passed with
   (`sig`); questions deleted since then don't matter. A ticket that got a new question
   starts fresh, the others keep their results.
   A ticket is passed only when every answer is "Знал". */
const TICKET_SIZE = 20;
let TICKETS = [];           // visible deal: [[question id, ...], ...]; ticket number = index + 1
let ticketListOpen = false; // show the list even though a ticket is in progress
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const sigOf = ids => hash(ids.slice().sort().join(',')).toString(36);
function validDeal(d) { return d && Array.isArray(d.t) && d.t.length && d.t.every(Array.isArray) ? d : null; }

// Before the deal was stored, it was recomputed from scratch on every start, round-robin
// through the topics. These questions were dealt that way and later moved to live coding;
// they are needed once more to rebuild that last deal exactly.
const LEGACY_REMOVED = { 'js-promise-all-impl': 'js', 'js-event-emitter': 'js', 'js-currying': 'js', 'perf-debounce-throttle': 'perf' };
function legacyDeal(withRemoved) {
  const qs = onQS().map(q => ({ id: q.id, cat: q.cat }));
  if (withRemoved) Object.entries(LEGACY_REMOVED).forEach(([id, cat]) => { if (isOn(cat)) qs.push({ id, cat }); });
  const n = Math.max(1, Math.round(qs.length / TICKET_SIZE));
  const out = Array.from({ length: n }, () => []);
  let k = 0;
  onCats().forEach(c => qs.filter(q => q.cat === c.id).sort((a, b) => hash(a.id) - hash(b.id)).forEach(q => out[k++ % n].push(q.id)));
  const tickets = out.map((ids, i) => ids.sort((a, b) => hash(a + '#' + i) - hash(b + '#' + i)));
  return { tickets, fp: hash(tickets.map(t => t.join(',')).join('|')).toString(36) };
}
// Results saved by older versions carry the old deal's fingerprint instead of `sig`.
function migrateResults() {
  const old = Object.entries(S.tickets).filter(([, t]) => t && !t.sig);
  if (!old.length) return false;
  const decks = [legacyDeal(true), legacyDeal(false)];
  old.forEach(([key, t]) => {
    const d = decks.find(x => x.fp === t.deal);
    t.sig = d && d.tickets[key - 1] ? sigOf(d.tickets[key - 1]) : 'none';
  });
  return true;
}
// Make sure the stored deal exists and contains every question.
function ensureDeal() {
  let changed = false;
  if (!S.deal) {
    // First start with a stored deal: take over the deal the results were made with.
    const used = new Set(Object.values(S.tickets).map(t => t && t.deal));
    const a = legacyDeal(true), b = legacyDeal(false);
    S.deal = { t: (used.has(a.fp) || !used.has(b.fp) ? a : b).tickets, ts: 0 };   // ts 0: a synced deal wins
    changed = true;
  }
  const inDeal = new Set(S.deal.t.flat());
  const missing = QS.filter(q => !isSearchOnly(q.cat) && !inDeal.has(q.id)).map(q => q.id).sort((a, b) => hash(a) - hash(b));
  if (missing.length) {
    // Only the last ticket grows, so the results of all the others stay.
    const t = S.deal.t.map(x => x.slice());
    for (const id of missing) {
      if (t[t.length - 1].length >= TICKET_SIZE) t.push([]);
      t[t.length - 1].push(id);
    }
    S.deal = { t, ts: Date.now() };
    changed = true;
  }
  if (changed) saveDeal();
  if (migrateResults()) saveTickets();
  return changed;
}
// Visible tickets: questions that still exist and whose topic is on, in a mixed order.
function buildTickets() {
  ensureDeal();
  return S.deal.t.map((ids, i) => ids.filter(id => BY_ID[id] && isOn(BY_ID[id].cat)).sort((a, b) => hash(a + '#' + i) - hash(b + '#' + i)));
}
function statsFor(key) {
  const t = S.tickets[key], ids = TICKETS[key - 1];
  if (!t || !ids) return null;
  if (t.sig === sigOf(ids)) return t;
  // Maybe it was passed when some deleted questions were still there: try them back in.
  const gone = S.deal.t[key - 1].filter(id => !BY_ID[id]).slice(0, 8);
  for (let mask = 1; mask < 1 << gone.length; mask++) {
    if (t.sig === sigOf(ids.concat(gone.filter((_, i) => mask >> i & 1)))) return t;
  }
  return null;
}
function runIsCurrent(run) {
  const ids = typeof run.key === 'number' && TICKETS[run.key - 1];
  return !!ids && sigOf(ids) === sigOf(run.ids.filter(id => BY_ID[id]));
}
function runLabel(run) { return run.key === 'errors' ? 'Работа над ошибками' : runIsCurrent(run) ? 'Билет ' + run.key : 'Прошлый билет'; }
// Questions answered wrong in the latest attempt of any ticket.
function ticketMistakes() {
  const set = new Set();
  Object.values(S.tickets).forEach(t => (t.mistakes || []).forEach(id => BY_ID[id] && set.add(id)));
  return [...set];
}
function ticketLabel(key) { return key === 'errors' ? 'Работа над ошибками' : 'Билет ' + key; }
function runActive() { return S.run && !S.run.done; }

function startTicket(key, force) {
  if (!force && runActive() && S.run.i > 0 && S.run.key !== key) {
    confirmSheet('Бросить ' + runLabel(S.run).toLowerCase() + '?', 'Пройдено ' + S.run.i + ' из ' + S.run.ids.length + '. Ответы уже засчитаны в прогресс карточек, но билет не будет завершён.', 'Начать другой', () => startTicket(key, true));
    return;
  }
  const ids = key === 'errors' ? shuffle(ticketMistakes()) : (TICKETS[key - 1] || []).filter(id => BY_ID[id]);
  if (!ids.length) { toast(key === 'errors' ? 'Ошибок нет' : 'Билет пуст'); return; }
  S.run = { key, ids, i: 0, answers: [] };
  ticketListOpen = false; revealed = false; detailsOpen = S.settings.details; animateNext = true;
  saveRun(); renderStudy(); window.scrollTo(0, 0);
}
function nextTicketKey(after = 0) {
  const n = TICKETS.length;
  for (let k = 1; k <= n; k++) { const key = (after + k - 1) % n + 1; if (!(statsFor(key) || {}).passed) return key; }
  return after % n + 1;
}
function randomTicketKey() {
  const keys = TICKETS.map((_, i) => i + 1);
  const fresh = keys.filter(k => !statsFor(k));
  const open = keys.filter(k => !(statsFor(k) || {}).passed);
  const from = fresh.length ? fresh : open.length ? open : keys;
  return from[Math.floor(Math.random() * from.length)];
}
function ticketAnswer(g) {
  const run = S.run, id = run.ids[run.i];
  grade(id, g);                       // also counts for spaced repetition and stats
  run.answers[run.i] = g;
  if (run.key === 'errors' && g === 2) {
    // fixed: drop it from every ticket's mistake list
    Object.values(S.tickets).forEach(t => {
      if (t.mistakes && t.mistakes.includes(id)) { t.mistakes = t.mistakes.filter(x => x !== id); t.mts = Date.now(); }
    });
    saveTickets();
  }
  run.i++;
  if (run.i >= run.ids.length) finishTicket();
  revealed = false; detailsOpen = S.settings.details; animateNext = true;
  saveRun(); renderStudy(); window.scrollTo(0, 0);
}
function finishTicket() {
  const run = S.run;
  run.done = true;
  if (!runIsCurrent(run)) return;   // the errors drill, or a ticket from an older deal
  const left = run.ids.map((id, i) => [id, run.answers[i]]).filter(([id]) => BY_ID[id]);   // without deleted questions
  const ok = left.filter(([, g]) => g === 2).length;
  const prev = statsFor(run.key) || { attempts: 0, best: 0, passed: false };
  S.tickets[run.key] = {
    attempts: prev.attempts + 1,
    best: Math.max(prev.best, ok),
    last: ok,
    size: left.length,
    passed: prev.passed || ok === left.length,
    ts: Date.now(),
    sig: sigOf(left.map(([id]) => id)),
    mistakes: left.filter(([, g]) => g !== 2).map(([id]) => id),
  };
  saveTickets();
}

function renderTickets() {
  if (runActive() && !ticketListOpen) return renderTicketRun();
  if (S.run && S.run.done && !ticketListOpen) return renderTicketResult();
  const passed = TICKETS.filter((_, i) => (statsFor(i + 1) || {}).passed).length;
  const errors = ticketMistakes().length;
  let h = VIEW_SWITCH();
  if (runActive()) {
    h += '<button class="btn primary block tk-continue" data-act="tcontinue">Продолжить: ' + runLabel(S.run) + ' · ' + S.run.i + ' из ' + S.run.ids.length + '</button>';
  }
  h += '<div class="tk-actions"><button class="btn" data-act="tnext">Следующий билет</button><button class="btn" data-act="trandom">Случайный</button>' +
    '<button class="btn' + (errors ? ' danger' : '') + '" data-act="terrors"' + (errors ? '' : ' disabled') + '>Работа над ошибками · ' + errors + '</button></div>';
  h += '<p class="count-line">Сдано ' + passed + ' из ' + TICKETS.length + '. В билете ~' + TICKET_SIZE + ' вопросов из включённых тем. Сдан — только если на всё ответил «Знал».</p>';
  h += '<div class="tk-grid">' + TICKETS.map((ids, i) => {
    const key = i + 1, t = statsFor(key), live = runActive() && runIsCurrent(S.run) && S.run.key === key;
    let cls = 'tk', sub;
    if (live) { cls += ' progress'; sub = S.run.i + '/' + ids.length + '…'; }
    else if (t) { cls += t.passed ? ' passed' : ' failed'; sub = t.last + '/' + (t.size || ids.length) + (t.passed ? ' ✓' : ''); }
    else { const fresh = ids.filter(id => !card(id)).length; sub = fresh === ids.length ? 'новый' : fresh + ' новых'; }
    return '<button class="' + cls + '" data-ticket="' + key + '"><b>' + key + '</b><small>' + sub + '</small></button>';
  }).join('') + '</div>';
  view.innerHTML = h;
}
function runDots(run) {
  return '<div class="tk-dots" aria-hidden="true">' + run.ids.map((_, i) => {
    const g = run.answers[i];
    return '<i class="' + (g === 2 ? 'good' : g === 1 ? 'warn' : g === 0 ? 'bad' : i === run.i ? 'now' : '') + '"></i>';
  }).join('') + '</div>';
}
function renderTicketRun() {
  const run = S.run, q = BY_ID[run.ids[run.i]];
  if (!q) { run.i++; if (run.i >= run.ids.length) finishTicket(); saveRun(); return renderStudy(); }
  view.innerHTML = VIEW_SWITCH() +
    '<div class="tk-head"><button class="back" data-act="tlist">‹ Билеты</button><span>' + runLabel(run) + ' · ' + (run.i + 1) + ' из ' + run.ids.length + '</span></div>' +
    runDots(run) + questionArticle(q, true);
}
function renderTicketResult() {
  const run = S.run, n = run.ids.length;
  const cnt = g => run.answers.filter(x => x === g).length;
  const ok = cnt(2), errors = run.key === 'errors';
  const passed = ok === n;
  const t = runIsCurrent(run) ? statsFor(run.key) : null;
  let h = VIEW_SWITCH() + '<div class="card tk-result ' + (passed ? 'passed' : 'failed') + '">' +
    '<div class="tk-result-title">' + runLabel(run) + (errors ? ' — готово' : passed ? ' — сдан ✓' : ' — не сдан') + '</div>' +
    '<div class="tk-score"><b>' + ok + '</b> / ' + n + '</div>' +
    '<p class="count-line">Знал ' + ok + ' · Сомневался ' + cnt(1) + ' · Не знал ' + cnt(0) + '</p>' +
    (t && !errors ? '<p class="count-line">Лучший результат ' + t.best + '/' + n + ' · попыток ' + t.attempts + '</p>' : '') +
    runDots({ ...run, i: -1 }) + '</div>';
  const wrong = run.ids.map((id, i) => [id, run.answers[i]]).filter(([id, g]) => g !== 2 && BY_ID[id]);
  if (wrong.length) {
    h += '<div class="section-title">' + (errors ? 'Ещё не выучены' : 'Ошибки') + ' · ' + wrong.length + '</div><div class="list">' +
      wrong.map(([id, g]) => '<a class="item" href="#/q/' + id + '"><span class="dot ' + (g === 0 ? 'weak' : 'learning') + '" aria-hidden="true"></span><span class="t">' + inline(T(BY_ID[id], 'q')) +
        '<span class="c"><span>' + (g === 0 ? 'Не знал' : 'Сомневался') + '</span><span>' + esc(CAT_NAME[BY_ID[id].cat]) + '</span></span></span></a>').join('') + '</div>';
  }
  h += '<div class="detail-actions tk-after">' +
    (errors ? (ticketMistakes().length ? '<button class="btn primary" data-act="terrors">Ещё раз по ошибкам</button>' : '')
      : '<button class="btn primary" data-act="tretry">Пройти ещё раз</button><button class="btn" data-act="tnext">Следующий билет</button>') +
    '<button class="btn" data-act="tlist">Все билеты</button></div>';
  view.innerHTML = h;
}

let catFilter = 'all', statusFilter = 'all', query = '';
function renderCatalog() {
  const chips = [['all', 'Все', QS.length]].concat(DATA.cats.map(c => [c.id, c.name, CAT_COUNT[c.id]]));
  const statuses = [['all', 'Все'], ['new', 'Новые'], ['weak', 'Не знаю'], ['learning', 'Учу'], ['learned', 'Выучено'], ['fav', '★ Избранное'], ['exp', '💼 С опытом']];
  view.innerHTML =
    '<label class="visually-hidden" for="search">Поиск</label>' +
    '<input id="search" class="search" type="search" placeholder="Поиск по вопросам и ответам…" autocomplete="off" value="' + esc(query) + '">' +
    '<div class="chips" role="group" aria-label="Темы">' + chips.map(([id, n, k]) => '<button class="chip" data-cat="' + id + '" aria-pressed="' + (catFilter === id) + '">' + esc(n) + '<span class="n">' + k + '</span></button>').join('') + '</div>' +
    '<div class="chips" role="group" aria-label="Статус">' + statuses.map(([id, n]) => '<button class="chip" data-status="' + id + '" aria-pressed="' + (statusFilter === id) + '">' + n + '</button>').join('') + '</div>' +
    '<div id="results"></div>';
  renderResults();
}
function statusMatches(q) {
  if (statusFilter === 'all') return true;
  if (statusFilter === 'fav') return !!S.fav[q.id];
  if (statusFilter === 'exp') return !!EXP[q.id];
  return status(q.id) === statusFilter;
}
function catalogItem(q, words) {
  const st = status(q.id);
  const title = words ? markMatches(inline(T(q, 'q')), words) : inline(T(q, 'q'));
  return '<a class="item" href="#/q/' + q.id + '"><span class="dot ' + st + '" aria-hidden="true"></span><span class="t">' + title +
    '<span class="c"><span>' + STATUS_LABEL[st] + '</span>' + (words ? '<span>' + esc(CAT_NAME[q.cat]) + '</span>' : '') +
    (q.x ? '<span>Senior+</span>' : '') + (EXP[q.id] ? '<span>💼 опыт</span>' : '') + (S.fav[q.id] ? '<span>★</span>' : '') + '</span></span></a>';
}
function renderResults() {
  const filter = q => (catFilter === 'all' || q.cat === catFilter) && statusMatches(q);
  const countLine = n => '<div class="count-line">' + n + ' ' + plural(n, 'вопрос', 'вопроса', 'вопросов') + '</div>';
  let h;
  if (query.trim()) {
    // Searching: title matches first, then a divider and matches found only in answers.
    const r = search(query, filter);
    h = countLine(r.title.length + r.body.length) + '<div class="list">' + r.title.map(q => catalogItem(q, r.words)).join('');
    if (r.body.length) h += divider('Найдено в ответах', r.body.length) + r.body.map(q => catalogItem(q, r.words)).join('');
    h += '</div>';
    if (!r.title.length && !r.body.length) h += '<div class="empty"><p>Ничего не найдено.</p></div>';
  } else {
    const list = QS.filter(filter);
    let lastCat = null;
    h = countLine(list.length) + '<div class="list">';
    for (const q of list) {
      if (catFilter === 'all' && q.cat !== lastCat) { h += '<div class="group-title">' + esc(CAT_NAME[q.cat]) + '</div>'; lastCat = q.cat; }
      h += catalogItem(q);
    }
    h += '</div>';
    if (!list.length) h += '<div class="empty"><p>Ничего не найдено.</p></div>';
  }
  $('#results').innerHTML = h;
}

/* ---------- Interview: quick lookup ---------- */
let iQuery = '', iOpen = null, iDetails = false;
function interviewItem(q, words) {
  const open = iOpen === q.id;
  let h = '<div class="qa' + (open ? ' open' : '') + '"><button class="qa-head" data-peek="' + q.id + '" aria-expanded="' + open + '">' +
    '<span class="t">' + markMatches(inline(T(q, 'q')), words) + '</span><span class="qa-cat">' + esc(CAT_NAME[q.cat]) + (EXP[q.id] ? ' · 💼' : '') + '</span></button>';
  if (open) {
    h += '<div class="qa-body"><div class="short md"><div class="label">' + L('Short answer', 'Коротко') + '</div>' + markMatches(md(T(q, 's')), words) + '</div>' +
      (EXP[q.id] && S.settings.exp ? '<div class="exp md"><div class="label">' + L('From my experience', 'Из моего опыта') + '</div>' + markMatches(md(expText(q.id)), words) + '</div>' : '') +
      '<button class="details-toggle" data-act="peek-details" aria-expanded="' + iDetails + '">' + (iDetails ? 'Скрыть подробности ▴' : 'Подробный ответ ▾') + '</button>' +
      (iDetails ? '<div class="details md">' + markMatches(md(T(q, 'd')), words) + '</div>' : '') + '</div>';
  }
  return h + '</div>';
}
function renderInterview() {
  view.innerHTML =
    '<div class="isearch-wrap"><label class="visually-hidden" for="isearch">Быстрый поиск</label>' +
    '<input id="isearch" class="search big" type="search" enterkeyhint="search" placeholder="Что спросили? closure, замыкание, event loop…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" value="' + esc(iQuery) + '">' +
    '<button class="clear" data-act="iclear" aria-label="Очистить">✕</button></div>' +
    '<div id="iresults"></div>';
  renderInterviewResults();
}
function renderInterviewResults() {
  const box = $('#iresults');
  if (!box) return;
  if (!iQuery.trim()) {
    box.innerHTML = '<div class="empty ihint"><p>Набери слово из вопроса — по-английски, по-русски или в неправильной раскладке. Нажми на вопрос, чтобы раскрыть ответ прямо здесь.</p><p>Задачи для лайвкодинга (debounce, Promise.all, скобки…) есть только здесь и в каталоге: набери «лайвкодинг» или название задачи.</p></div>';
    return;
  }
  const r = search(iQuery);
  let h = '<div class="list">' + r.title.map(q => interviewItem(q, r.words)).join('');
  if (r.body.length) h += divider('Найдено в ответах', r.body.length) + r.body.map(q => interviewItem(q, r.words)).join('');
  h += '</div>';
  if (!r.title.length && !r.body.length) h = '<div class="empty"><p>Ничего не найдено.</p></div>';
  box.innerHTML = h;
}

function renderDetail(id) {
  const q = BY_ID[id];
  if (!q) { location.replace('#/catalog'); return; }
  const c = card(id), st = status(id), coding = isSearchOnly(q.cat) && !(planOn() && inPlan(id));
  let info = coding ? 'Задача для лайвкодинга: её нет в «Учить» и билетах, она находится поиском и в каталоге.' : STATUS_LABEL[st];
  if (c && !coding) info += ' · повторений: ' + c.seen + ' · следующее: ' + (c.due <= Date.now() ? 'сейчас' : 'через ' + fmtInterval(c.due - Date.now()));
  view.innerHTML = '<button class="back" data-act="back">‹ Назад</button>' +
    '<article class="card">' + metaRow(q) + '<h2 class="question">' + inline(T(q, 'q')) + '</h2>' +
    '<div class="short md"><div class="label">' + L('Short answer', 'Коротко') + '</div>' + md(T(q, 's')) + '</div>' +
    expBlock(q.id) +
    '<div class="details md">' + md(T(q, 'd')) + '</div>' +
    '<p class="count-line">' + esc(info) + '</p>' +
    (coding ? '' : '<div class="detail-actions"><button class="btn primary" data-study="' + id + '">Учить эту карточку</button></div>') + '</article>';
}

// Per wave: "знаю" = the last answer since the plan started was "Знал".
function planProgress() {
  const now = planWave();
  return '<div class="section-title">' + esc(PLAN.name) + '</div><div class="card">' + PLAN.waves.map((w, k) => {
    const n = w.ids.length, done = w.ids.filter(planDone), repeat = repeatIds(w).length;
    const know = done.length - repeat, left = n - done.length;
    return '<div class="catrow"><div class="top">' + esc(w.name) + ' — ' + esc(w.about) + '<span>' + (know === n ? '✓ ' : k === now ? 'сейчас · ' : '') + know + ' / ' + n + '</span></div>' +
      '<div class="stack" aria-hidden="true"><div class="s-learned" style="width:' + know / n * 100 + '%"></div><div class="s-learning" style="width:' + repeat / n * 100 + '%"></div></div>' +
      '<div class="legend"><span>знаю ' + know + '</span><span>повторить ' + repeat + '</span><span>осталось ' + left + '</span></div>' +
      (repeat ? '<button class="btn repeat" data-repeat="' + k + '">Повторить ' + repeat + '</button>' : '') + '</div>';
  }).join('') + '</div>';
}
function renderProgress() {
  const counts = { new: 0, weak: 0, learning: 0, learned: 0 };
  const qsOn = onQS();
  qsOn.forEach(q => counts[status(q.id)]++);
  let reviews = 0, ok = 0, fail = 0;
  Object.values(S.cards).forEach(c => { reviews += c.seen; ok += c.ok; fail += c.fail; });
  const acc = ok + fail ? Math.round(ok / (ok + fail) * 100) + '%' : '—';
  const pct = n => (n / qsOn.length * 100) + '%';
  let h = planOn() ? planProgress() + '<div class="section-title">Вся колода</div>' : '';
  h += '<div class="stats">' +
    '<div class="stat"><b>' + counts.learned + '</b><span>выучено из ' + qsOn.length + '</span></div>' +
    '<div class="stat"><b>' + streak() + '</b><span>' + plural(streak(), 'день', 'дня', 'дней') + ' подряд</span></div>' +
    '<div class="stat"><b>' + reviews + '</b><span>всего повторений</span></div>' +
    '<div class="stat"><b>' + acc + '</b><span>ответов «Знал»</span></div></div>';
  h += '<div class="card"><div class="stack" aria-hidden="true"><div class="s-learned" style="width:' + pct(counts.learned) + '"></div><div class="s-learning" style="width:' + pct(counts.learning) + '"></div><div class="s-weak" style="width:' + pct(counts.weak) + '"></div></div>' +
    '<div class="legend"><span><i class="s-learned"></i>Выучено ' + counts.learned + '</span><span><i class="s-learning"></i>Учу ' + counts.learning + '</span><span><i class="s-weak"></i>Не знаю ' + counts.weak + '</span><span><i style="background:var(--surface-2)"></i>Новые ' + counts.new + '</span></div></div>';
  h += '<div class="section-title">Последние 14 дней</div><div class="card"><div class="days" aria-label="Активность по дням">';
  const vals = [];
  for (let k = 13; k >= 0; k--) vals.push(S.days[dayKey(Date.now() - k * DAY)] || 0);
  const max = Math.max(1, ...vals);
  vals.forEach(v => { h += '<div class="' + (v ? '' : 'zero') + '" style="height:' + Math.max(4, v / max * 100) + '%" title="' + v + '"></div>'; });
  h += '</div></div><div class="section-title">По темам</div><div class="card">';
  onCats().forEach(cat => {
    const qs = QS.filter(q => q.cat === cat.id), n = qs.length;
    const c = { weak: 0, learning: 0, learned: 0 };
    qs.forEach(q => { const s = status(q.id); if (s in c) c[s]++; });
    const w = k => (c[k] / n * 100) + '%';
    h += '<div class="catrow"><div class="top">' + esc(cat.name) + '<span>' + c.learned + ' / ' + n + '</span></div><div class="stack"><div class="s-learned" style="width:' + w('learned') + '"></div><div class="s-learning" style="width:' + w('learning') + '"></div><div class="s-weak" style="width:' + w('weak') + '"></div></div></div>';
  });
  h += '</div>';
  view.innerHTML = h;
}

// Screen numbers for debugging iOS layout issues (shown small at the bottom of Settings).
function screenDiag() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe), nav = document.querySelector('nav.tabs').getBoundingClientRect();
  const out = 'экран ' + screen.width + '×' + screen.height + ' · окно ' + innerWidth + '×' + innerHeight +
    ' · vv ' + Math.round(window.visualViewport ? visualViewport.height : 0) + ' · inset ' + parseInt(cs.paddingTop) + '/' + parseInt(cs.paddingBottom) +
    ' · меню до ' + Math.round(nav.bottom) + ' · док ' + document.documentElement.scrollHeight + ' · ' + (isStandalone() ? 'standalone' : 'browser');
  probe.remove();
  return out;
}
function renderSettings() {
  const themes = [['auto', 'Авто'], ['dark', 'Тёмная'], ['light', 'Светлая']];
  const goals = [10, 20, 30, 50];
  const expCount = Object.keys(EXP).filter(id => BY_ID[id]).length;
  const codingCount = QS.filter(q => isSearchOnly(q.cat)).length;
  const install = isStandalone() ? '' :
    '<div class="card install"><b>Установи как приложение</b><p>В Safari нажми <strong>Поделиться</strong> → <strong>На экран «Домой»</strong>. Приложение откроется без панели браузера и будет работать офлайн.</p></div>';
  const planCount = PLAN ? PLAN.waves.reduce((n, w) => n + w.ids.length, 0) : 0;
  const plan = !PLAN ? '' : '<div class="card"><div class="setting"><div class="l">' + esc(PLAN.name) + '<small>В «Учить» только карточки к этому собесу: ' + planCount + ' ' + plural(planCount, 'карточка', 'карточки', 'карточек') + ' в ' + PLAN.waves.length + ' волнах, сначала самые важные. Билеты и темы вернутся, когда выключишь.</small></div>' +
    '<button class="switch" role="switch" data-toggle="plan" aria-checked="' + S.settings.plan + '" aria-label="' + esc(PLAN.name) + '"></button></div></div>';
  view.innerHTML = install + plan + '<div class="card">' +
    '<div class="setting"><div class="l">Тема</div><div class="seg" role="group" aria-label="Тема">' + themes.map(([t, l]) => '<button data-theme-set="' + t + '" aria-pressed="' + (S.settings.theme === t) + '">' + l + '</button>').join('') + '</div></div>' +
    '<div class="setting"><div class="l">Цель на день<small>Карточек в день</small></div><div class="seg" role="group" aria-label="Цель">' + goals.map(g => '<button data-goal="' + g + '" aria-pressed="' + (S.settings.goal === g) + '">' + g + '</button>').join('') + '</div></div>' +
    '<div class="setting"><div class="l">Сразу показывать подробный ответ<small>Иначе сначала только short answer</small></div><button class="switch" role="switch" data-toggle="details" aria-checked="' + S.settings.details + '" aria-label="Подробный ответ"></button></div>' +
    '<div class="setting"><div class="l">Показывать истории из опыта<small>Блок «From my experience» под ответом</small></div><button class="switch" role="switch" data-toggle="exp" aria-checked="' + S.settings.exp + '" aria-label="Истории из опыта"></button></div>' +
    '</div>' +
    '<div class="section-title">Темы</div><div class="card"><p class="count-line">Выключенные темы не попадают в «Учить» и в билеты, но остаются в каталоге и поиске на «Собесе».</p>' +
    topicCats().map(c => '<div class="setting"><div class="l">' + esc(c.name) + '<small>' + CAT_COUNT[c.id] + ' ' + plural(CAT_COUNT[c.id], 'вопрос', 'вопроса', 'вопросов') + '</small></div>' +
      '<button class="switch" role="switch" data-topic="' + c.id + '" aria-checked="' + isOn(c.id) + '" aria-label="' + esc(c.name) + '"></button></div>').join('') + '</div>' +
    '<div class="section-title">Как это работает</div><div class="card md"><p>Каждая карточка живёт в одной из 5 «коробок». <strong>Знал</strong> переносит её выше, и она возвращается всё реже: через 15 минут, день, 3, 7 и 16 дней. <strong>Сомневался</strong> откладывает ненадолго. <strong>Не знал</strong> отправляет в начало, и карточка вернётся через минуту.</p><p>Режим <strong>Умный</strong> сначала даёт карточки, которые пора повторить, потом новые. <strong>Слабые</strong> гоняет вопросы, где ты хоть раз ответил «Не знал» или «Сомневался»; вопрос уходит оттуда только после 3 «Знал» подряд. Карточка считается выученной с 3-й коробки.</p></div>' +
    '<div class="section-title">Хранилище</div><div class="card"><p class="count-line">' +
    (backend === idb ? 'IndexedDB' : 'localStorage (IndexedDB недоступна)') + ' · ' +
    Object.keys(S.cards).length + ' ' + plural(Object.keys(S.cards).length, 'карточка', 'карточки', 'карточек') + ' с прогрессом · ' +
    reviewsCount + ' ' + plural(reviewsCount, 'ответ', 'ответа', 'ответов') + ' в журнале · ' +
    (persisted ? 'постоянное хранилище ✓' : 'браузер может очистить данные') + '</p></div>' +
    '<div class="section-title">Синхронизация</div><div class="card" id="syncCard">' + syncCardHtml() + '</div>' +
    '<div class="section-title">Перенос прогресса</div><div class="card">' +
    '<p class="count-line">Бэкап на случай смены телефона. Код или файл можно загрузить на другом устройстве.</p>' +
    '<div class="detail-actions"><button class="btn" data-act="export">Показать код</button><button class="btn" data-act="file">Сохранить файлом</button><button class="btn" data-act="import">Вставить код</button></div><div id="io"></div></div>' +
    '<div class="section-title">Сброс</div><div class="card"><div class="detail-actions"><button class="btn danger" data-act="reset">Сбросить весь прогресс</button></div></div>' +
    '<p class="count-line" style="text-align:center;margin-top:18px">' + (QS.length - codingCount) + ' ' + plural(QS.length - codingCount, 'вопрос', 'вопроса', 'вопросов') + ' · ' + codingCount + ' ' + plural(codingCount, 'задача', 'задачи', 'задач') + ' для лайвкодинга · ' + topicCats().length + ' тем · ' + expCount + ' ' + plural(expCount, 'история', 'истории', 'историй') + ' из опыта</p>' +
    '<p class="count-line diag">' + screenDiag() + '</p>';
}

/* ---------- Backup ---------- */
async function backupJson() {
  const reviews = await backend.reviews().catch(() => []);
  return JSON.stringify({ v: 2, exported: new Date().toISOString(), cards: S.cards, fav: S.fav, favDel: S.favDel, days: S.days, tickets: S.tickets, deal: S.deal, reviews });
}
const toB64 = s => btoa(unescape(encodeURIComponent(s)));
const fromB64 = s => decodeURIComponent(escape(atob(s)));
async function applyBackup(text) {
  text = text.trim();
  const obj = JSON.parse(text.startsWith('{') ? text : fromB64(text));
  if (!obj || typeof obj !== 'object' || !obj.cards) throw new Error('bad backup');
  S.cards = obj.cards || {}; S.fav = obj.fav || {}; S.days = obj.days || {};
  S.tickets = obj.tickets || {}; S.run = null; S.favDel = obj.favDel || {};
  if (validDeal(obj.deal)) S.deal = obj.deal;
  const reviews = Array.isArray(obj.reviews) ? obj.reviews : [];
  await backend.replace(S, reviews);
  reviewsCount = reviews.length;
  await backfillStreaks();
  TICKETS = buildTickets();
  touched();
}

/* ---------- Sync between devices (secret GitHub Gist) ----------
   Every device keeps its own IndexedDB. Sync = read the gist, merge, write both ways.
   Merge rules:
     • review log: union of both logs (no duplicates); card levels, "weak", streaks
       and day counts are recomputed by replaying the merged log
     • favorites: per question, the latest add/remove wins
     • tickets: per ticket, the latest change wins
     • reset: the latest reset wins and drops everything older
   The token lives only in this device's IndexedDB (kv 'sync'), never in backups. */
const SYNC_FILE = 'fe-cards-sync.json';
const GH_API = 'https://api.github.com';
let syncCfg = null;        // { token, login, gistId, last, error }
let syncing = null;        // promise of the sync in progress
let syncTimer = null;
let localEdits = 0;        // bumped on every local change, to detect edits during a sync

function touched() { localEdits++; scheduleSync(); }
function scheduleSync(delay = 20000) {
  if (!syncCfg || !syncCfg.token) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { syncTimer = null; syncNow({ silent: true }); }, delay);
}
const saveSyncCfg = () => persist(backend.putKV('sync', syncCfg));

async function gh(path, opts = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + syncCfg.token,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (opts.body) headers['Content-Type'] = 'application/json';
  const res = await fetch(GH_API + path, { ...opts, headers, cache: 'no-store' });
  if (!res.ok) { const err = new Error('GitHub HTTP ' + res.status); err.status = res.status; throw err; }
  return res.json();
}
function syncErrorText(err) {
  if (!err.status) return 'Нет связи с GitHub';
  if (err.status === 401) return 'Токен не подходит или отозван';
  if (err.status === 403 || err.status === 404) return 'У токена нет доступа к Gist';
  if (err.status === 422) return 'GitHub отклонил данные';
  return 'Ошибка GitHub ' + err.status;
}

async function findSyncGist() {
  for (let page = 1; page <= 5; page++) {
    const list = await gh('/gists?per_page=100&page=' + page);
    const hit = list.find(g => g.files && g.files[SYNC_FILE]);
    if (hit) return gh('/gists/' + hit.id);
    if (list.length < 100) return null;
  }
  return null;
}
async function readSyncGist(gist) {
  const file = gist.files && gist.files[SYNC_FILE];
  if (!file) return null;
  const text = file.truncated ? await (await fetch(file.raw_url, { cache: 'no-store' })).text() : file.content;
  try { return normalizeSnapshot(JSON.parse(text)); } catch (err) { console.warn('Broken sync file, will overwrite', err); return null; }
}

function normalizeSnapshot(x) {
  x = x || {};
  return {
    resetAt: x.resetAt || 0,
    run: x.run || null, runTs: x.runTs || 0, deal: validDeal(x.deal),
    reviews: Array.isArray(x.reviews) ? x.reviews.filter(r => Array.isArray(r) && r.length >= 3) : [],
    fav: x.fav || {}, favDel: x.favDel || {},
    tickets: x.tickets || {}, legacy: x.legacy || {}, days: x.days || {},
  };
}
// This device's progress in the sync format. Reviews are [questionId, grade, timestamp].
async function localSnapshot() {
  const raw = await backend.reviews().catch(() => []);
  const reviews = raw.map(r => [r.id, r.grade, r.ts]).sort((a, b) => a[2] - b[2]);
  const inLog = new Set(reviews.map(r => r[0]));
  const legacy = {};
  Object.entries(S.cards).forEach(([id, c]) => { if (!inLog.has(id)) legacy[id] = c; });   // progress older than the log
  return normalizeSnapshot({ resetAt: S.resetAt, run: S.run, runTs: S.runTs, deal: S.deal, reviews, fav: { ...S.fav }, favDel: { ...S.favDel }, tickets: S.tickets, legacy, days: { ...S.days } });
}

function mergeSnapshots(a, b) {
  const resetAt = Math.max(a.resetAt, b.resetAt);
  const seen = new Set(), reviews = [];
  for (const r of [...a.reviews, ...b.reviews]) {
    if (r[2] <= resetAt) continue;
    const key = r[0] + '|' + r[1] + '|' + r[2];
    if (!seen.has(key)) { seen.add(key); reviews.push([r[0], r[1], r[2]]); }
  }
  reviews.sort((x, y) => x[2] - y[2] || (x[0] < y[0] ? -1 : 1));

  const fav = {}, favDel = {};
  new Set([...Object.keys(a.fav), ...Object.keys(b.fav), ...Object.keys(a.favDel), ...Object.keys(b.favDel)]).forEach(id => {
    const add = Math.max(+a.fav[id] || 0, +b.fav[id] || 0), del = Math.max(+a.favDel[id] || 0, +b.favDel[id] || 0);
    if (add > del && add > resetAt) fav[id] = add;
    else if (del) favDel[id] = del;
  });

  const tTime = t => Math.max(t.ts || 0, t.mts || 0);
  const tickets = {};
  new Set([...Object.keys(a.tickets), ...Object.keys(b.tickets)]).forEach(k => {
    const x = a.tickets[k], y = b.tickets[k];
    const pick = !x ? y : !y ? x : (tTime(y) > tTime(x) ? y : x);
    if (pick && tTime(pick) > resetAt) tickets[k] = pick;
  });

  const inLog = new Set(reviews.map(r => r[0]));
  const legacy = {};
  new Set([...Object.keys(a.legacy), ...Object.keys(b.legacy)]).forEach(id => {
    if (inLog.has(id)) return;
    const x = a.legacy[id], y = b.legacy[id];
    const pick = !x ? y : !y ? x : ((y.last || 0) > (x.last || 0) ? y : x);
    if (pick && (pick.last || 0) > resetAt) legacy[id] = pick;
  });

  // Answers per day: the larger count from either device or from the merged log
  // (older days may predate the log). After a reset only the log counts.
  const logDays = {};
  reviews.forEach(r => { const k = dayKey(r[2]); logDays[k] = (logDays[k] || 0) + 1; });
  const resetDay = resetAt ? dayKey(resetAt) : '';
  const days = {};
  new Set([...Object.keys(a.days), ...Object.keys(b.days), ...Object.keys(logDays)]).forEach(k => {
    if (resetDay && k < resetDay) return;
    const n = resetDay && k === resetDay ? (logDays[k] || 0) : Math.max(a.days[k] || 0, b.days[k] || 0, logDays[k] || 0);
    if (n) days[k] = n;
  });

  // Ticket in progress: the device that touched it last wins (its answers are in the log either way).
  const runSrc = b.runTs > a.runTs ? b : a;
  const runTs = Math.max(a.runTs, b.runTs);
  const run = runTs > resetAt ? runSrc.run : null;

  // The deal: the last stored one wins (a deal is never "reset").
  const deal = !a.deal ? b.deal : !b.deal ? a.deal : (b.deal.ts > a.deal.ts ? b.deal : a.deal);

  return { resetAt, reviews, fav, favDel, tickets, legacy, days, run, runTs, deal };
}

// Card states for a snapshot: legacy cards plus a replay of the review log.
function replaySnapshot(m) {
  const cards = { ...m.legacy }, rows = [], started = new Set();
  for (const [id, g, ts] of m.reviews) {
    const prev = started.has(id) ? cards[id] : null;
    started.add(id);
    const c = applyGrade(prev, g, ts).c;
    cards[id] = c;
    rows.push({ id, grade: g, box: c.box, ts });
  }
  return { cards, rows };
}
const snapshotKey = m => JSON.stringify([m.resetAt, m.reviews, m.fav, m.favDel, m.tickets, m.legacy, m.days, m.run, m.runTs, m.deal]);

async function syncNow({ silent = false } = {}) {
  if (!syncCfg || !syncCfg.token) return false;
  if (syncing) return syncing;
  clearTimeout(syncTimer); syncTimer = null;
  syncing = (async () => {
    try {
      let gist = null;
      if (syncCfg.gistId) gist = await gh('/gists/' + syncCfg.gistId).catch(err => { if (err.status === 404) return null; throw err; });
      if (!gist) gist = await findSyncGist();
      const remote = gist ? await readSyncGist(gist) : null;

      // Merge with a fresh local snapshot; redo it if the user changed something meanwhile.
      let local, merged, changed;
      for (let attempt = 0; attempt < 3; attempt++) {
        const editsBefore = localEdits;
        local = await localSnapshot();
        merged = remote ? mergeSnapshots(local, remote) : local;
        changed = snapshotKey(merged) !== snapshotKey(local);
        if (localEdits === editsBefore) break;
      }
      if (changed) {
        const { cards, rows } = replaySnapshot(merged);
        S.cards = cards; S.fav = merged.fav; S.favDel = merged.favDel; S.tickets = merged.tickets;
        S.days = merged.days; S.resetAt = merged.resetAt;
        S.run = merged.run; S.runTs = merged.runTs;
        if (merged.deal) S.deal = merged.deal;
        TICKETS = buildTickets();
        await backend.replace(S, rows);
        reviewsCount = rows.length;
      }

      const content = JSON.stringify({ app: 'fe-cards', v: 1, updated: Date.now(), ...merged });
      if (!gist) {
        gist = await gh('/gists', { method: 'POST', body: JSON.stringify({
          description: 'Frontend Cards — прогресс тренажёра (не удалять)', public: false, files: { [SYNC_FILE]: { content } },
        }) });
      } else if (!remote || snapshotKey(merged) !== snapshotKey(remote)) {
        await gh('/gists/' + gist.id, { method: 'PATCH', body: JSON.stringify({ files: { [SYNC_FILE]: { content } } }) });
      }
      syncCfg = { ...syncCfg, gistId: gist.id, last: Date.now(), error: null };
      await saveSyncCfg();
      if (changed) {
        updatePill();
        const page = (location.hash || '#/study').split('/')[1];
        if (page === 'progress') renderProgress();
        if (JSON.stringify(local.run) !== JSON.stringify(merged.run)) {
          revealed = false; detailsOpen = S.settings.details; animateNext = true;
          if (runActive()) {
            ticketListOpen = false;
            if (!silent || page === 'study') toast(runLabel(S.run) + ': продолжаю с вопроса ' + (S.run.i + 1) + ' из ' + S.run.ids.length);
          }
          if (page === 'study' && S.settings.view === 'tickets') { renderStudy(); window.scrollTo(0, 0); }
        }
      }
      if (!silent) toast(changed ? 'Прогресс обновлён с другого устройства' : 'Синхронизировано');
      return true;
    } catch (err) {
      console.warn('Sync failed', err);
      syncCfg = { ...syncCfg, error: syncErrorText(err) };
      await saveSyncCfg();
      if (!silent) toast(syncCfg.error);
      return false;
    } finally {
      syncing = null;
      if ((location.hash || '').startsWith('#/settings')) renderSyncCard();
    }
  })();
  return syncing;
}

async function connectSync(token) {
  syncCfg = { token: token.trim() };
  try {
    const user = await gh('/user');
    syncCfg.login = user.login;
  } catch (err) {
    const text = syncErrorText(err);
    syncCfg = null;
    throw new Error(text);
  }
  await saveSyncCfg();
  return syncNow({ silent: false });
}
async function disconnectSync() {
  clearTimeout(syncTimer);
  syncCfg = null;
  await persist(backend.putKV('sync', null));
}

// Sync when the app opens, comes back to the foreground or gets the network back,
// and right away when it goes to the background with unsynced answers.
document.addEventListener('visibilitychange', () => {
  if (!syncCfg || !syncCfg.token) return;
  if (document.visibilityState === 'hidden') { if (syncTimer) syncNow({ silent: true }); }
  else if (!syncCfg.last || Date.now() - syncCfg.last > 5e3) syncNow({ silent: true });
});
window.addEventListener('online', () => syncNow({ silent: true }));

function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'только что';
  if (s < 3600) return Math.round(s / 60) + ' мин назад';
  if (s < 86400) return Math.round(s / 3600) + ' ч назад';
  return new Date(ts).toLocaleDateString('ru-RU');
}
function syncCardHtml() {
  if (!syncCfg || !syncCfg.token) {
    return '<p class="count-line">Прогресс будет общим для всех твоих устройств: ответы хранятся в секретном Gist на GitHub и сливаются, даже если занимался на двух устройствах без интернета.</p>' +
      '<ol class="sync-steps">' +
      '<li>Открой <a href="https://github.com/settings/tokens/new?scopes=gist&amp;description=FE%20Cards%20sync" target="_blank" rel="noopener">создание токена</a> на GitHub (в том аккаунте, где хочешь хранить прогресс). Галочка <b>gist</b> уже стоит, больше ничего не нужно. Срок действия — побольше или «No expiration».</li>' +
      '<li>Нажми «Generate token», скопируй его и вставь ниже.</li>' +
      '<li>На втором устройстве вставь тот же токен — прогресс подтянется сам.</li></ol>' +
      '<div class="sync-form"><input id="syncToken" class="search" type="password" placeholder="ghp_…" autocomplete="off" autocapitalize="off" spellcheck="false">' +
      '<button class="btn primary" data-act="sync-connect">Подключить</button></div>' +
      '<p class="count-line">Токен хранится только на этом устройстве и не попадает в бэкапы.</p>';
  }
  const status = syncing ? 'синхронизирую…' : syncCfg.error ? '⚠️ ' + esc(syncCfg.error) : syncCfg.last ? 'последняя ' + timeAgo(syncCfg.last) : 'ещё не было';
  return '<p class="count-line">Подключено' + (syncCfg.login ? ' к <b>' + esc(syncCfg.login) + '</b>' : '') + ' · ' + status + '</p>' +
    '<div class="detail-actions"><button class="btn primary" data-act="sync-now"' + (syncing ? ' disabled' : '') + '>Синхронизировать сейчас</button>' +
    '<button class="btn" data-act="sync-off">Отключить</button></div>' +
    '<p class="count-line">Синхронизация идёт сама: при открытии приложения, после ответов и при сворачивании.</p>';
}
function renderSyncCard() { const el = $('#syncCard'); if (el) el.innerHTML = syncCardHtml(); }

/* ---------- Sheets ---------- */
function openSheet(html, onClick) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = '<div class="sheet fade-in" role="dialog" aria-modal="true">' + html + '</div>';
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  ov.addEventListener('click', e => { if (e.target === ov) close(); else onClick(e, close); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
  const f = ov.querySelector('button'); if (f) f.focus();
  return ov;
}
const PRESETS = {
  front: ['js', 'ts', 'css', 'react', 'vue', 'perf', 'browser', 'a11y', 'tooling', 'testing'],
  back: ['node', 'nest', 'sql', 'devops', 'backend', 'security', 'architecture', 'ts', 'testing'],
};
function catSheetHtml() {
  const sel = new Set(S.settings.cats);
  const expCount = QS.filter(q => EXP[q.id]).length;
  return '<h3>Темы для тренировки</h3><div class="sub">Выбранные темы попадают в колоду.</div>' +
    '<div class="sheet-actions"><button class="btn" data-preset="all">Все</button><button class="btn" data-preset="front">Фронтенд</button><button class="btn" data-preset="back">Бэкенд</button><button class="btn" data-preset="none">Снять все</button></div>' +
    '<button class="check" role="checkbox" data-only-exp aria-checked="' + S.settings.onlyExp + '"><span class="box">' + ICON_CHECK + '</span><span class="name">💼 Только вопросы с историей из опыта</span><span class="num">' + expCount + '</span></button>' +
    onCats().map(c => '<button class="check" role="checkbox" data-cat-toggle="' + c.id + '" aria-checked="' + sel.has(c.id) + '"><span class="box">' + ICON_CHECK + '</span><span class="name">' + esc(c.name) + '</span><span class="num">' + CAT_COUNT[c.id] + '</span></button>').join('') +
    (onCats().length < topicCats().length ? '<p class="count-line">Остальные темы выключены в Настройках → «Темы».</p>' : '') +
    '<div style="margin-top:14px"><button class="btn primary block" data-done>Готово</button></div>';
}
function openCats() {
  const ov = openSheet(catSheetHtml(), (e, close) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.done !== undefined) { close(); current = null; renderStudy(); return; }
    if (t.dataset.preset) {
      const p = t.dataset.preset, all = onCats().map(c => c.id);
      S.settings.cats = p === 'all' ? all : p === 'none' ? [] : all.filter(c => PRESETS[p].includes(c));
    }
    if (t.dataset.onlyExp !== undefined) S.settings.onlyExp = !S.settings.onlyExp;
    if (t.dataset.catToggle) {
      const id = t.dataset.catToggle, set = new Set(S.settings.cats);
      set.has(id) ? set.delete(id) : set.add(id);
      S.settings.cats = DATA.cats.map(c => c.id).filter(c => set.has(c));
    }
    saveSettings();
    ov.querySelector('.sheet').innerHTML = catSheetHtml();
  });
}
function confirmSheet(title, text, okLabel, onOk) {
  openSheet('<h3>' + title + '</h3><div class="sub">' + text + '</div><div class="sheet-actions"><button class="btn" data-no>Отмена</button><button class="btn danger" data-yes>' + okLabel + '</button></div>', (e, close) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.yes !== undefined) onOk();
    close();
  });
}

/* ---------- Theme ---------- */
const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
function applyTheme() {
  const t = S.settings.theme === 'auto' ? (mq && mq.matches ? 'light' : 'dark') : S.settings.theme;
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = t === 'light' ? '#f5f6f8' : '#0f1115';
}
if (mq && mq.addEventListener) mq.addEventListener('change', applyTheme);

/* ---------- Router ---------- */
function route() {
  const hash = location.hash || '#/study';
  const [, name, arg] = hash.split('/');
  const tab = name === 'q' ? 'catalog' : (name || 'study');
  document.querySelectorAll('nav.tabs a').forEach(a => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  if (name === 'interview') { renderInterview(); if (!iQuery) $('#isearch').focus({ preventScroll: true }); }
  else if (name === 'catalog') renderCatalog();
  else if (name === 'q') renderDetail(arg);
  else if (name === 'progress') renderProgress();
  else if (name === 'settings') renderSettings();
  else renderStudy();
  if (name !== 'study' && name) window.scrollTo(0, 0);
}

/* ---------- Events ---------- */
document.addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t || !QS.length) return;
  const d = t.dataset;
  if (d.fav) {
    if (S.fav[d.fav]) { delete S.fav[d.fav]; S.favDel[d.fav] = Date.now(); }
    else { S.fav[d.fav] = Date.now(); delete S.favDel[d.fav]; }
    saveFav();
    t.setAttribute('aria-pressed', !!S.fav[d.fav]);
    t.innerHTML = S.fav[d.fav] ? ICON_STAR : ICON_STAR_O;
    toast(S.fav[d.fav] ? 'Добавлено в избранное' : 'Убрано из избранного');
    return;
  }
  if (d.act === 'lang') { S.settings.lang = isRu() ? 'en' : 'ru'; saveSettings(); updateLang(); route(); toast(isRu() ? 'Вопросы на русском' : 'Questions in English'); return; }
  if (d.act === 'reveal' || d.act === 'treveal') { revealed = true; renderStudy(); return; }
  if (d.view) { S.settings.view = d.view; saveSettings(); ticketListOpen = true; renderStudy(); return; }
  if (d.ticket) {
    const key = +d.ticket;
    if (runActive() && runIsCurrent(S.run) && S.run.key === key) { ticketListOpen = false; renderStudy(); window.scrollTo(0, 0); }
    else startTicket(key);
    return;
  }
  if (d.tgrade) { ticketAnswer(+d.tgrade); return; }
  if (d.act === 'tcontinue') { ticketListOpen = false; renderStudy(); window.scrollTo(0, 0); return; }
  if (d.act === 'tlist') {
    if (S.run && S.run.done) { S.run = null; saveRun(); }
    ticketListOpen = true; renderStudy(); window.scrollTo(0, 0); return;
  }
  if (d.act === 'tnext') { startTicket(nextTicketKey(S.run && typeof S.run.key === 'number' ? S.run.key : 0)); return; }
  if (d.act === 'trandom') { startTicket(randomTicketKey()); return; }
  if (d.act === 'terrors') { startTicket('errors'); return; }
  if (d.act === 'tretry') { startTicket(S.run.key); return; }
  if (d.act === 'skip') { skippedAt[current] = Date.now(); nextCard(); return; }
  if (d.act === 'details') { detailsOpen = !detailsOpen; renderStudy(); return; }
  if (d.grade) { grade(current, +d.grade); nextCard(); return; }
  if (d.mode) { S.settings.mode = d.mode; saveSettings(); current = null; lastShown = []; renderStudy(); return; }
  if (d.repeat) { S.settings.mode = 'repeat' + d.repeat; saveSettings(); current = null; skippedAt = {}; location.hash = '#/study'; return; }
  if (d.open === 'cats') { openCats(); return; }
  if (d.cat) { catFilter = d.cat; renderCatalog(); return; }
  if (d.peek) {
    iOpen = iOpen === d.peek ? null : d.peek; iDetails = false;
    if (document.activeElement && document.activeElement.id === 'isearch') document.activeElement.blur(); // hide the iOS keyboard
    renderInterviewResults();
    const el = iOpen && document.querySelector('[data-peek="' + iOpen + '"]');
    if (el) el.scrollIntoView({ block: 'start' });
    return;
  }
  if (d.act === 'peek-details') { iDetails = !iDetails; renderInterviewResults(); return; }
  if (d.act === 'iclear') { iQuery = ''; iOpen = null; const f = $('#isearch'); f.value = ''; renderInterviewResults(); f.focus(); return; }
  if (d.status) { statusFilter = d.status; renderCatalog(); return; }
  if (d.study) { forcedNext = d.study; current = null; S.settings.view = 'cards'; saveSettings(); location.hash = '#/study'; return; }
  if (d.act === 'back') { if (history.length > 1) history.back(); else location.hash = '#/catalog'; return; }
  if (d.themeSet) { S.settings.theme = d.themeSet; saveSettings(); applyTheme(); renderSettings(); return; }
  if (d.goal) { S.settings.goal = +d.goal; saveSettings(); renderSettings(); return; }
  if (d.topic) {
    const off = new Set(S.settings.off);
    off.has(d.topic) ? off.delete(d.topic) : off.add(d.topic);
    if (off.size === topicCats().length) { toast('Хотя бы одна тема должна остаться'); return; }
    S.settings.off = topicCats().map(c => c.id).filter(c => off.has(c));
    if (!off.has(d.topic) && !S.settings.cats.includes(d.topic)) S.settings.cats = [...S.settings.cats, d.topic];
    saveSettings(); TICKETS = buildTickets(); current = null;
    const y = window.scrollY; renderSettings(); window.scrollTo(0, y);
    return;
  }
  if (d.toggle === 'plan') {
    S.settings.plan = !S.settings.plan; S.settings.mode = 'smart';
    saveSettings(); current = null; lastShown = []; renderSettings();
    return;
  }
  if (d.toggle === 'details' || d.toggle === 'exp') { S.settings[d.toggle] = !S.settings[d.toggle]; saveSettings(); renderSettings(); return; }
  if (d.act === 'export') {
    let code = '';
    try { code = toB64(await backupJson()); } catch (err) { code = ''; }
    $('#io').innerHTML = '<textarea class="io" readonly aria-label="Код прогресса">' + code + '</textarea><div class="detail-actions"><button class="btn" data-act="copy">Скопировать</button></div>';
    return;
  }
  if (d.act === 'copy') {
    const ta = $('#io textarea'); ta.select();
    const done = () => toast('Скопировано');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(done, () => { document.execCommand('copy'); done(); });
    else { document.execCommand('copy'); done(); }
    return;
  }
  if (d.act === 'file') {
    const json = await backupJson();
    const name = 'fe-cards-backup-' + dayKey() + '.json';
    const file = new File([json], name, { type: 'application/json' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
    } catch (err) { if (err && err.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return;
  }
  if (d.act === 'import') {
    $('#io').innerHTML = '<textarea class="io" aria-label="Вставь код прогресса" placeholder="Вставь код или содержимое файла бэкапа"></textarea>' +
      '<div class="detail-actions"><button class="btn primary" data-act="apply">Загрузить</button><label class="btn">Выбрать файл<input type="file" accept="application/json,.json" id="importFile" hidden></label></div>';
    $('#io textarea').focus();
    return;
  }
  if (d.act === 'apply') {
    try {
      await applyBackup($('#io textarea').value);
      updatePill(); toast('Прогресс загружен'); renderSettings();
    } catch (err) { toast('Код не подошёл'); }
    return;
  }
  if (d.act === 'sync-connect') {
    const token = ($('#syncToken') || {}).value || '';
    if (!token.trim()) { toast('Вставь токен'); return; }
    t.disabled = true; t.textContent = 'Подключаю…';
    try { await connectSync(token); renderSettings(); }
    catch (err) { toast(err.message); t.disabled = false; t.textContent = 'Подключить'; }
    return;
  }
  if (d.act === 'sync-now') { const p = syncNow(); renderSyncCard(); await p; return; }
  if (d.act === 'sync-off') {
    confirmSheet('Отключить синхронизацию?', 'Прогресс на этом устройстве останется, но перестанет обмениваться с другими. Gist на GitHub не удаляется.', 'Отключить', async () => {
      await disconnectSync(); toast('Синхронизация отключена'); renderSettings();
    });
    return;
  }
  if (d.act === 'reset') {
    confirmSheet('Сбросить прогресс?', 'Все уровни карточек, избранное, журнал ответов и статистика удалятся' + (syncCfg && syncCfg.token ? ', в том числе на других синхронизированных устройствах' : '') + '. Это нельзя отменить.', 'Сбросить', async () => {
      const now = Date.now();
      S = { ...defaults(), settings: S.settings, deal: S.deal, resetAt: now, runTs: now };
      await persist(backend.replace(S, []));
      reviewsCount = 0;
      touched();
      updatePill(); current = null; toast('Прогресс сброшен'); renderSettings();
    });
  }
});
document.addEventListener('change', async e => {
  if (e.target.id !== 'importFile' || !e.target.files[0]) return;
  try {
    await applyBackup(await e.target.files[0].text());
    updatePill(); toast('Прогресс загружен'); renderSettings();
  } catch (err) { toast('Файл не подошёл'); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') { query = e.target.value; renderResults(); }
  if (e.target.id === 'isearch') { iQuery = e.target.value; iOpen = null; renderInterviewResults(); }
});
document.addEventListener('keydown', e => {
  if ((location.hash || '#/study') !== '#/study' || e.target.closest('input, textarea') || document.querySelector('.overlay')) return;
  const press = sel => { const b = document.querySelector(sel); if (b) { e.preventDefault(); b.click(); } return !!b; };
  if ((e.key === ' ' || e.key === 'Enter') && !e.target.closest('button')) press('[data-act="reveal"], [data-act="treveal"]');
  else if (['1', '2', '3'].includes(e.key)) press('[data-grade="' + (e.key - 1) + '"], [data-tgrade="' + (e.key - 1) + '"]');
  else if (e.key.toLowerCase() === 'd') press('.details-toggle');
});

/* ---------- Boot ---------- */
// Cards that aren't in questions.json are skipped, so the plan may mention ones not written yet.
function parsePlan(p) {
  if (!p || !Array.isArray(p.waves)) return null;
  const missing = p.waves.flatMap(w => w.ids).filter(id => !BY_ID[id]);
  if (missing.length) console.warn('glam.json: no such cards yet', missing);
  const waves = p.waves.map(w => ({ ...w, ids: w.ids.filter(id => BY_ID[id]) })).filter(w => w.ids.length);
  return waves.length ? { name: p.name, start: new Date(p.from + 'T00:00:00').getTime() || 0, waves } : null;
}
async function loadData() {
  const opt = url => fetch(url).then(r => (r.ok ? r : null)).catch(() => null);
  const [qRes, eRes, ruRes, eRuRes, planRes] = await Promise.all([
    fetch('data/questions.json'), opt('data/experience.md'), opt('data/questions.ru.md'), opt('data/experience.ru.md'), opt('data/glam.json'),
  ]);
  if (!qRes.ok) throw new Error('questions.json: HTTP ' + qRes.status);
  DATA = await qRes.json();
  QS = DATA.qs;
  BY_ID = Object.fromEntries(QS.map(q => [q.id, q]));
  CAT_NAME = Object.fromEntries(DATA.cats.map(c => [c.id, c.name]));
  CAT_COUNT = {};
  QS.forEach(q => { CAT_COUNT[q.cat] = (CAT_COUNT[q.cat] || 0) + 1; });
  EXP = eRes ? parseExperience(await eRes.text()) : {};
  RU = ruRes ? parseRuQuestions(await ruRes.text()) : {};
  EXP_RU = eRuRes ? parseExperience(await eRuRes.text()) : {};
  PLAN = planRes ? parsePlan(await planRes.json().catch(() => null)) : null;
  const unknown = Object.keys(EXP).filter(id => !BY_ID[id]);
  if (unknown.length) console.warn('experience.md: unknown question ids', unknown);
}

async function boot() {
  applyTheme();
  try {
    await loadData();
  } catch (err) {
    console.error(err);
    view.innerHTML = '<div class="card empty"><h2>Не удалось загрузить вопросы</h2><p>Проверь интернет и перезапусти приложение.</p></div>';
    return;
  }
  await initStorage();
  TICKETS = buildTickets();
  applyTheme();
  updatePill();
  updateLang();
  window.addEventListener('hashchange', route);
  route();
  if (syncCfg && syncCfg.token) syncNow({ silent: true });
}
boot();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err)));
}
