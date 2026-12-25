// Shares this app's progress between his devices: one JSON file in his private repo. The same file is in
// "guitar n sing", "chess" and "recipe book" (keep them equal). Inside Tempo the laptop fetches and saves it;
// anywhere else a GitHub key does (Contents: read and write on recipe-book-data only).
// What he did on two devices is put together from three copies: the last one both knew (base), this device's
// (mine) and the shared one (theirs). `both(path, base, mine, theirs)` decides where both changed the same thing.
const API = 'https://api.github.com/repos/timonasalkinas/recipe-book-data/contents/';

const canon = x => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
export const same = (a, b) => canon(a) === canon(b);
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const byId = (list, idOf) => { // the same id twice (bought eggs and new eggs) stays two things
  const out = {};
  for (const x of list || []) { let id = idOf(x); while (id in out) id += '~'; out[id] = x; }
  return out;
};
const idOf = x => String(isObj(x) ? x.id ?? x.key ?? canon(x) : canon(x));

export function merge3(b, m, t, both = () => undefined, path = '') {
  if (same(b, m)) return t; // only the other device changed it (or took it away)
  if (same(b, t)) return m;
  const picked = both(path, b, m, t);
  if (picked !== undefined) return picked;
  if (m === undefined) return t; // a change wins over a removal
  if (t === undefined) return m;
  if (Array.isArray(m) && Array.isArray(t)) return Object.values(merge3(byId(b, idOf), byId(m, idOf), byId(t, idOf), both, path));
  if (!isObj(m) || !isObj(t)) return b === undefined ? t : m; // a device that just joined takes over the shared settings
  const out = {};
  for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
    const v = merge3(isObj(b) ? b[k] : undefined, m[k], t[k], both, path ? `${path}/${k}` : k);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

// ---------- where the shared file is ----------
export const inTempo = typeof window !== 'undefined' && window.parent !== window && location.ancestorOrigins?.[0] === 'file://';
let asks = 0;
const askTempo = msg => new Promise((ok, no) => {
  const tempo = `sync${++asks}`, end = (fn, x) => { clearTimeout(timer); removeEventListener('message', hear); fn(x); };
  const hear = e => { if (e.source === window.parent && e.data?.tempo === tempo) e.data.error ? end(no, new Error(e.data.error)) : end(ok, e.data.result); };
  const timer = setTimeout(() => end(no, new Error('Tempo didn\'t answer.')), 30000);
  addEventListener('message', hear);
  window.parent.postMessage({ ...msg, tempo }, '*');
});
const utf8 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
const b64 = s => { let bin = ''; for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b); return btoa(bin); };
async function github(file, key, method = 'GET', body) {
  const r = await fetch(API + file, { method, cache: 'no-store', body: body && JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, Accept: 'application/vnd.github+json' } });
  if (r.status === 409 || r.status === 422) return { conflict: true };
  if (r.status === 404 && method === 'GET') { // no file yet, or a key that can't see the repo?
    if ((await fetch(API.replace('/contents/', ''), { headers: { Authorization: `Bearer ${key}` } })).ok) return null;
  }
  if ([401, 403, 404].includes(r.status)) throw new Error('GitHub refused the key. It needs Contents: read and write on recipe-book-data.');
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  const j = await r.json();
  return method === 'GET' ? { sha: j.sha, text: utf8(j.content) } : { sha: j.content.sha };
}
const load = (file, key) => (inTempo ? askTempo({ op: 'get', file }) : github(file, key));
const save = (file, key, sha, text) => (inTempo ? askTempo({ op: 'put', file, sha, text }) : github(file, key, 'PUT', { message: `${file.replace('.json', '')}: progress`, content: b64(text), ...(sha && { sha }) }));

// file: 'chess.json' · slot: localStorage name for the last shared copy · key(): his GitHub key or null
// read(): this device's data (null = nothing yet) · write(data): new data from another device; return true when the
// page reloads after it (the next start then sends the rest)
export function makeSync({ file, slot, key, read, write, both, merge = (b, m, t) => merge3(b, m, t, both), every = 60000, done = () => {} }) {
  let busy = null, timer = 0, last = 0;
  const link = () => { try { return JSON.parse(localStorage.getItem(slot)) || {}; } catch { return {}; } };
  const keep = l => localStorage.setItem(slot, JSON.stringify(l));
  async function once(pull) {
    for (let tries = 0; tries < 3; tries++) {
      const got = await load(file, key()), doc = got && JSON.parse(got.text);
      let l = link();
      if (doc && l.sent && (doc.saves || []).includes(l.sent.id)) keep(l = { ...l.sent }); // it did arrive last time, only the answer got lost
      if (doc && doc.id !== l.id) {
        if (!pull) return; // he's in the middle of something: another device's news waits until he comes back
        const mine = read(), next = mine == null ? doc.data : merge(l.data, mine, doc.data);
        keep({ id: doc.id, data: doc.data });
        if (!same(next, mine) && write(next)) return;
        l = link();
      }
      const now = read();
      if (now == null || (doc && same(now, doc.data))) return;
      const sent = { id: crypto.randomUUID(), data: now };
      keep({ ...l, sent });
      const r = await save(file, key(), got?.sha, JSON.stringify({ id: sent.id, at: new Date().toISOString(), saves: [sent.id, ...((doc && doc.saves) || [])].slice(0, 30), data: now }));
      if (!r.conflict) { keep(sent); return; } // conflict: another device was just ahead, look again
    }
  }
  function run(pull = false) {
    if (!inTempo && !key()) return Promise.resolve();
    clearTimeout(timer); timer = 0; last = Date.now();
    busy = (busy || Promise.resolve()).then(() => once(pull)).then(() => done(null), e => done(e));
    return busy;
  }
  // after a change: soon, but not more often than `every` ms while he keeps going
  const soon = () => { if (!timer) timer = setTimeout(run, Math.max(3000, last + every - Date.now())); };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => run(!document.hidden));
    if (inTempo) addEventListener('message', e => { if (e.source === window.parent && e.data?.tempo === 'leaving') run(); });
  }
  return { run, soon };
}
