// my recipe book — a tiny hash-routed app. Recipes live in recipes/*.json,
// drawings in art/*.svg. Anything you change on the phone (keepers, rating,
// groceries) is kept in localStorage.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('rb.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem('rb.' + k, JSON.stringify(v)),
};
const mine = slug => store.get('state', {})[slug] || {};
const setMine = (slug, patch) => { const all = store.get('state', {}); all[slug] = { ...all[slug], ...patch }; store.set('state', all); };
const statusOf = r => mine(r.slug).status || r.status;
const portionsOf = r => store.get('portions', {})[r.slug] ?? r.servings;
const setPortions = (r, p) => { const all = store.get('portions', {}); all[r.slug] = p; store.set('portions', all); };

let recipes = [];

// ---------- formatting ----------
const AISLES = ['produce', 'meat & fish', 'dairy & eggs', 'bakery', 'baking', 'spices', 'pantry', 'frozen', 'other'];

function frac(q) {
  let w = Math.floor(q), r = Math.round((q - w) * 4);
  if (r === 4) { w++; r = 0; }
  return (w || '') + ['', '¼', '½', '¾'][r] || '¼';
}
function amount(qty, unit, item) {
  if (qty == null) return '';
  if (unit === 'g' || unit === 'ml') {
    const n = qty >= 1000 ? Math.round(qty / 10) * 10 : qty >= 100 ? Math.round(qty / 5) * 5 : Math.max(1, Math.round(qty));
    return n >= 1000 ? `${+(n / 1000).toFixed(2)} ${unit === 'g' ? 'kg' : 'l'}` : `${n} ${unit}`;
  }
  return unit && unit !== 'pc' ? `${frac(qty)} ${unit}` : frac(qty);
}
const plural = (item, qty, unit) => unit === 'pc' && qty > 1.25 && !/s$/.test(item) ? item + 's' : item;
const fmtMin = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ' ' + (m % 60) + ' min' : ''}`;
const icon = (id, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;

// ---------- drawings ----------
const artText = {};
async function fillArt(root) {
  for (const el of $$('.art[data-art]', root)) {
    const r = recipes.find(x => x.slug === el.dataset.art);
    if (!r?.art) continue;
    artText[r.art] ??= fetch(r.art).then(x => x.ok ? x.text() : '');
    let svg = await artText[r.art];
    if ('still' in el.dataset || calm) svg = svg.replaceAll('url(#sketch)', 'url(#sketch-still)');
    el.innerHTML = svg;
  }
}

// ---------- rendering ----------
function render(html) {
  app.classList.remove('turn');
  app.innerHTML = html;
  void app.offsetWidth; // restart the page-turn animation
  app.classList.add('turn');
  scrollTo(0, 0);
  fillArt(app);
}

const tabs = cur => `<nav class="tabs">${[['try', 'to try'], ['keepers', 'keepers'], ['pantry', 'pantry'], ['groceries', 'groceries']]
  .map(([k, l]) => `<a href="#/${k}" class="tab ${k === cur ? 'on' : ''}" ${k === cur ? 'aria-current="page"' : ''}>${l}</a>`).join('')}</nav>`;

function home(tab) {
  const keepers = tab === 'keepers';
  const list = recipes.filter(r => (statusOf(r) === 'keeper') === keepers);
  render(`<div class="sheet paper-lined">
    ${tabs(tab)}
    <header class="cover">
      <h1 class="script">my recipe book</h1>
      <p class="muted">${keepers ? 'the ones we love' : 'saved, waiting to be cooked'} ${icon(keepers ? 'heart' : 'star')}</p>
    </header>
    ${list.length
      ? `<ul class="shelf">${list.map((r, i) => `<li><a class="polaroid" href="#/r/${r.slug}" style="--accent:${r.accent};--tilt:${i % 2 ? 1.6 : -1.8}deg">
          <span class="tape"></span><div class="art" data-art="${r.slug}" data-still></div>
          <span class="script">${esc(r.title)}</span></a></li>`).join('')}</ul>`
      : `<p class="empty muted">${keepers ? 'Nothing here yet. Cook something from “to try” and keep it!' : 'No recipes yet. Send me a reel!'}</p>`}
  </div>`);
}

function ingredientsHTML(r, p) {
  const f = p / r.servings;
  return r.ingredients.map(sec => `
    ${sec.name ? `<h2 class="label">${esc(sec.name)}</h2>` : ''}
    <ul class="ings">${sec.items.map(i => {
      const q = i.qty == null ? null : i.qty * f;
      return `<li><span class="q">${amount(q, i.unit)}</span> ${esc(plural(i.item, q, i.unit))}${i.note ? ` <i>(${esc(i.note)})</i>` : ''}</li>`;
    }).join('')}</ul>`).join('');
}

const MACROS = [['kcal', 'calories', ''], ['protein', 'protein', ' g'], ['fiber', 'fiber', ' g'], ['carbs', 'carbs', ' g'], ['fat', 'fat', ' g']];
const num = n => n < 10 ? +n.toFixed(1) : Math.round(n);
function macrosHTML(r, p) {
  const m = r.macros;
  return `<p class="mh">per ${esc(r.servingsLabel?.replace(/s$/, '') || 'portion')}</p>
    <dl>${MACROS.map(([k, l, u]) => `<dt>${l}</dt><dd>${num(m[k])}${u}</dd>`).join('')}</dl>
    ${p > 1 ? `<p class="mh">all ${p}: ${num(m.kcal * p)} kcal · ${num(m.protein * p)} g protein</p>` : ''}
    <p class="muted est">estimated</p>`;
}

function sourceHTML(r) {
  const s = r.source || {};
  if (s.url) return `<p class="source">from <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.creator || 'the original post')}</a></p>`;
  return s.note ? `<p class="source">from ${esc(s.note)}</p>` : '';
}

function pageDots(pages, dots) {
  const n = pages.children.length;
  dots.innerHTML = '<i></i>'.repeat(n);
  const set = () => {
    const i = Math.round(pages.scrollLeft / pages.clientWidth);
    $$('i', dots).forEach((d, k) => d.classList.toggle('on', k === i));
    return i;
  };
  pages.addEventListener('scroll', set, { passive: true });
  set();
  return set;
}

function recipe(r) {
  const keeper = statusOf(r) === 'keeper';
  let p = portionsOf(r);
  render(`<div class="recipe" style="--accent:${r.accent}">
    <a class="back" href="#/${keeper ? 'keepers' : 'try'}">← back to the book</a>
    <div class="pages">
      <article class="sheet page paper-${r.paper}">
        <span class="tape tl"></span>
        ${r.macros ? `<details class="macros"><summary aria-label="macros">${Math.round(r.macros.kcal)}<small>kcal</small></summary><div class="card" id="mac">${macrosHTML(r, p)}</div></details>` : ''}
        <h1 class="script title">${esc(r.title)}</h1>
        ${r.tagline ? `<p class="tagline">${esc(r.tagline)}</p>` : ''}
        <figure class="polaroid big" style="margin-inline:6px"><span class="tape"></span><div class="art" data-art="${r.slug}" role="img" aria-label="drawing of ${esc(r.title)}"></div></figure>
        <div class="meta">
          <span class="portions"><button data-d="-1" aria-label="fewer">−</button><b id="pn">${p}</b> ${esc(r.servingsLabel || 'servings')}<button data-d="1" aria-label="more">+</button></span>
          ${r.minutes ? `<span>${icon('clock')} ${fmtMin(r.minutes)}</span>` : ''}
          ${r.fridgeDays ? `<span>${icon('fridge')} fridge ${r.fridgeDays} days</span>` : ''}
        </div>
        <div id="ings">${ingredientsHTML(r, p)}</div>
      </article>
      <article class="sheet page paper-${r.paper}">
        <h2 class="label">method</h2>
        <ol class="steps">${r.steps.map(s => `<li>${esc(s.text)}</li>`).join('')}</ol>
        ${r.tips?.length ? `<aside class="sticky"><span class="tape"></span><b>tips</b><ul>${r.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></aside>` : ''}
        ${sourceHTML(r)}
        ${keeper ? `<div class="rating" aria-label="rating">${[1, 2, 3, 4, 5].map(n => `<button data-rate="${n}" class="${(mine(r.slug).rating || 0) >= n ? 'on' : ''}" aria-label="${n} hearts">${icon('heart')}</button>`).join('')}</div>` : ''}
      </article>
    </div>
    <div class="dots" aria-hidden="true"></div>
    <div class="actions">
      <a class="btn primary" href="#/r/${r.slug}/cook">let's cook →</a>
      <button class="btn" id="addg">+ groceries</button>
      <button class="btn" id="keep">${icon(keeper ? 'heart' : 'star')} ${keeper ? 'keeper' : 'keep it'}</button>
    </div>
  </div>`);

  pageDots($('.pages'), $('.dots'));
  $('.meta').addEventListener('click', e => {
    const d = +e.target.closest('[data-d]')?.dataset.d;
    if (!d) return;
    p = Math.max(1, p + d);
    setPortions(r, p);
    $('#pn').textContent = p;
    $('#ings').innerHTML = ingredientsHTML(r, p);
    if (r.macros) $('#mac').innerHTML = macrosHTML(r, p);
  });
  $('#addg').onclick = () => {
    const g = store.get('groceries', {});
    g[r.slug] = p;
    store.set('groceries', g);
    stamp('on the list!');
  };
  $('#keep').onclick = () => {
    const next = keeper ? 'try' : 'keeper';
    setMine(r.slug, { status: next });
    if (next === 'keeper') stamp('kept ♥');
    recipe(r);
  };
  $('.rating')?.addEventListener('click', e => {
    const n = +e.target.closest('[data-rate]')?.dataset.rate;
    if (!n) return;
    setMine(r.slug, { rating: n });
    $$('.rating button').forEach((b, k) => b.classList.toggle('on', k < n));
  });
}

function stamp(text) {
  if (calm) return;
  const s = document.createElement('div');
  s.className = 'stamp';
  s.textContent = text;
  document.body.append(s);
  setTimeout(() => s.remove(), 1400);
}

// ---------- cook mode ----------
let wake;
const keepAwake = async () => { try { wake = await navigator.wakeLock?.request('screen'); } catch { } };
const letSleep = () => { wake?.release(); wake = null; };
document.addEventListener('visibilitychange', () => { if (wake && document.visibilityState === 'visible') keepAwake(); });

function cook(r) {
  const p = portionsOf(r), f = p / r.servings;
  const keeper = statusOf(r) === 'keeper';
  const all = r.ingredients.flatMap(s => s.items.map(i => ({ ...i, sec: s.name })));
  render(`<div class="cook recipe" style="--accent:${r.accent}">
    <div class="pages">
      <article class="sheet page paper-${r.paper}">
        <p class="stepno">get ready · ${p} ${esc(r.servingsLabel || 'servings')}</p>
        <h1 class="script title" style="font-size:2.6rem">${esc(r.title)}</h1>
        <ul class="ready" style="padding:0">${all.map(i => {
          const q = i.qty == null ? null : i.qty * f;
          return `<li><button class="check"><span class="box"></span><span class="txt"><b>${amount(q, i.unit)}</b> ${esc(plural(i.item, q, i.unit))}${i.note ? ` <i class="muted">(${esc(i.note)})</i>` : ''}</span></button></li>`;
        }).join('')}</ul>
      </article>
      ${r.steps.map((s, k) => `<article class="sheet page paper-${r.paper}">
        <p class="stepno">step ${k + 1} of ${r.steps.length}</p>
        <p class="big">${esc(s.text)}</p>
        ${s.timer ? `<button class="btn" data-timer="${s.timer}" data-label="step ${k + 1}">${icon('clock')} start ${fmtMin(s.timer)} timer</button>` : ''}
      </article>`).join('')}
      <article class="sheet page paper-${r.paper} enjoy">
        <h2>enjoy!</h2>
        <figure class="polaroid big"><span class="tape"></span><div class="art" data-art="${r.slug}"></div></figure>
        ${keeper ? `<p>Another good one ${icon('heart')}</p>` : `<p>Was it a good one?</p><button class="btn primary" id="keep">${icon('heart')} add to keepers</button>`}
      </article>
    </div>
    <div class="dots" aria-hidden="true"></div>
    <div class="actions">
      <button class="btn" id="prev" aria-label="previous step">←</button>
      <a class="btn" href="#/r/${r.slug}">close</a>
      <button class="btn primary" id="next" aria-label="next step">next →</button>
    </div>
  </div>`);

  keepAwake();
  const pages = $('.pages');
  const at = pageDots(pages, $('.dots'));
  const go = d => pages.scrollTo({ left: (at() + d) * pages.clientWidth, behavior: calm ? 'auto' : 'smooth' });
  $('#prev').onclick = () => go(-1);
  $('#next').onclick = () => go(1);
  pages.addEventListener('click', e => {
    const c = e.target.closest('.check');
    if (c) c.classList.toggle('done');
    const t = e.target.closest('[data-timer]');
    if (t) startTimer(`${r.title} · ${t.dataset.label}`, +t.dataset.timer);
  });
  $('#keep')?.addEventListener('click', () => { setMine(r.slug, { status: 'keeper' }); stamp('kept ♥'); setTimeout(() => location.hash = `#/r/${r.slug}`, 900); });
}

// ---------- timers (keep running while you swipe around) ----------
const timers = [];
let audio;
function startTimer(label, min) {
  audio ??= new (window.AudioContext || window.webkitAudioContext)();
  timers.push({ id: Date.now(), label, total: min * 60000, end: Date.now() + min * 60000 });
  tick();
}
function ring() {
  navigator.vibrate?.([300, 150, 300, 150, 600]);
  if (!audio) return;
  [0, .35, .7].forEach(t => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(.25, audio.currentTime + t);
    g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + t + .3);
    o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .3);
  });
}
function tick() {
  const box = $('#timers');
  box.innerHTML = timers.map(t => {
    const left = Math.max(0, t.end - Date.now());
    if (!left && !t.done) { t.done = true; ring(); }
    const s = Math.ceil(left / 1000), mm = Math.floor(s / 60), ss = String(s % 60).padStart(2, '0');
    const c = 2 * Math.PI * 14;
    return `<button class="timer ${t.done ? 'done' : ''}" data-id="${t.id}" aria-label="${esc(t.label)}, tap to ${t.done ? 'dismiss' : 'cancel'}">
      <svg viewBox="0 0 34 34" style="filter:url(#sketch-still)"><circle class="track" cx="17" cy="17" r="14"/><circle class="left" cx="17" cy="17" r="14" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - left / t.total)}"/></svg>
      <span>${t.done ? 'done!' : `<b>${mm}:${ss}</b>`} <small class="muted">${esc(t.label.split(' · ')[1] || '')}</small></span></button>`;
  }).join('');
}
setInterval(() => timers.length && tick(), 1000);
$('#timers').addEventListener('click', e => {
  const b = e.target.closest('.timer');
  if (!b) return;
  const t = timers.find(x => x.id === +b.dataset.id);
  if (t.done || confirm(`Stop the ${t.label} timer?`)) timers.splice(timers.indexOf(t), 1);
  tick();
});

// ---------- groceries ----------
function groceries() {
  const list = store.get('groceries', {});
  const ticked = store.get('ticked', {});
  const extras = store.get('extras', []); // single items the pantry chat put on the list
  const merged = new Map();
  const add = (i, f) => {
    if (i.shop === false) return; // e.g. water
    const key = `${i.item.toLowerCase()}|${i.unit || ''}`;
    const m = merged.get(key) || { key, item: i.item, unit: i.unit, qty: null, aisle: AISLES.includes(i.aisle) ? i.aisle : 'other' };
    if (i.qty != null) m.qty = (m.qty || 0) + i.qty * f;
    merged.set(key, m);
  };
  for (const [slug, p] of Object.entries(list)) {
    const r = recipes.find(x => x.slug === slug);
    if (r) for (const sec of r.ingredients) for (const i of sec.items) add(i, p / r.servings);
  }
  extras.forEach(i => add(i, 1));
  const items = [...merged.values()];
  const left = items.filter(i => !ticked[i.key]).length;
  const chosen = Object.entries(list).map(([s, p]) => [recipes.find(x => x.slug === s), p]).filter(([r]) => r);

  render(`<div class="sheet paper-kraft">
    ${tabs('groceries')}
    ${items.length ? `
    <div class="receipt">
      <span class="tape"></span>
      <h1>GROCERY LIST</h1>
      <p class="date">${new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
      <hr>
      ${AISLES.map(a => {
        const here = items.filter(i => i.aisle === a);
        return here.length ? `<h3>${a}</h3><ul>${here.map(i => `<li><button class="check ${ticked[i.key] ? 'done' : ''}" data-k="${esc(i.key)}">
            <span class="box"></span><span class="txt">${esc(plural(i.item, i.qty, i.unit))}</span><span class="amt">${amount(i.qty, i.unit)}</span>
            <svg class="strike" viewBox="0 0 100 12" preserveAspectRatio="none"><path pathLength="1" d="M1 7c15-4 30 3 48-1s33-3 50 1"/></svg></button></li>`).join('')}</ul>` : '';
      }).join('')}
      <hr>
      <p class="ty">${items.length} ITEMS · <span id="left">${left}</span> TO GET</p>
      <p class="ty">THANK YOU! :)</p>
    </div>
    <div class="onlist">${chosen.map(([r, p]) => `<span class="chip">${esc(r.title)} · ${p}<button data-rm="${r.slug}" aria-label="remove ${esc(r.title)}">✕</button></span>`).join('')}
      ${extras.length ? `<span class="chip">from the pantry chat · ${extras.length}<button data-rm="extras" aria-label="remove the pantry chat items">✕</button></span>` : ''}</div>
    <div class="addg"><button class="btn" id="clearall">start a new list</button></div>`
    : `<p class="empty">The list is empty. Open a recipe and tap <b>+ groceries</b>.</p>`}
  </div>`);

  app.onclick = e => {
    const c = e.target.closest('.check[data-k]');
    if (c) {
      c.classList.toggle('done');
      const t = store.get('ticked', {});
      c.classList.contains('done') ? t[c.dataset.k] = 1 : delete t[c.dataset.k];
      store.set('ticked', t);
      $('#left').textContent = $$('.receipt .check:not(.done)').length;
      return;
    }
    const rm = e.target.closest('[data-rm]')?.dataset.rm;
    if (rm === 'extras') { store.set('extras', []); return groceries(); }
    if (rm) { const g = store.get('groceries', {}); delete g[rm]; store.set('groceries', g); return groceries(); }
    if (e.target.closest('#clearall') && confirm('Clear the whole list?')) { store.set('groceries', {}); store.set('extras', []); store.set('ticked', {}); groceries(); }
  };
}

// ---------- pantry chat: Claude Haiku 5.5 over the API, like Tempo's fast brain ----------
// The API key is pasted once on the phone and kept in its localStorage only, never in the repo.
// shortcut: the browser calls the API directly (no server), so the key lives on the device; move it to a small proxy if friends get access.
const SYSTEM = `You are the pantry helper inside a hand-drawn recipe book app on the user's phone. He tells you what's in his kitchen and you help him cook from it, cheaply and lazily: use up what he has, the fewest missing items, simple steps.
How to help:
1. First, the recipes from his book he can make (or nearly make) with what he has. Write a book recipe as [[slug]] so it becomes a link, and say what's missing, if anything.
2. Then 2-3 new ideas of your own, simple and cheap.
3. Before you write out a full recipe, ask about the one or two key ingredients you're not sure he has ("do you have X?"). If he doesn't: suggest a swap, another recipe, or offer to put it on his grocery list. Only call add_to_groceries once he says yes.
A full recipe: metric units (g, ml), a short ingredient list, numbered steps, and a last line estimating per portion: kcal, protein, fiber, carbs, fat.
When he likes a recipe of yours and wants to keep it, call save_recipe with the whole recipe.
His messages are often dictated by voice: the transcription can have wrong or missing words. Work out what he most likely meant; if it is truly unclear, ask one short question.
Write like a mate texting: short, plain text, contractions. "- " lists and numbered steps are fine; no markdown headings, bold or tables. Reply in the language he used (English, French or Lithuanian).`;

const TOOLS = [
  {
    name: 'add_to_groceries', description: 'Put things on his grocery list. Either a recipe from his book (recipe_slug + portions) or single items.',
    input_schema: {
      type: 'object', properties: {
        recipe_slug: { type: 'string', description: 'slug of a book recipe' },
        portions: { type: 'number' },
        items: { type: 'array', items: { type: 'object', properties: {
          item: { type: 'string' }, qty: { type: 'number' }, unit: { type: 'string', enum: ['g', 'ml', 'pc', 'tsp', 'tbsp'] },
          aisle: { type: 'string', enum: AISLES },
        }, required: ['item'] } },
      },
    },
  },
  {
    name: 'save_recipe', description: 'Save a recipe of yours that he liked to his "new from chat" list, so it can be added to the book later.',
    input_schema: { type: 'object', properties: { title: { type: 'string' }, recipe: { type: 'string', description: 'the whole recipe: ingredients, steps, per-portion macros' } }, required: ['title', 'recipe'] },
  },
];

function runTool(name, input) {
  if (name === 'add_to_groceries') {
    const done = [];
    const r = recipes.find(x => x.slug === input.recipe_slug);
    if (r) { const g = store.get('groceries', {}); g[r.slug] = input.portions || r.servings; store.set('groceries', g); done.push(r.title); }
    const items = (input.items || []).filter(i => i?.item).map(i => ({ item: String(i.item), qty: +i.qty || null, unit: i.unit, aisle: i.aisle }));
    if (items.length) { store.set('extras', [...store.get('extras', []), ...items]); done.push(...items.map(i => i.item)); }
    return done.length ? `Added: ${done.join(', ')}` : 'Error: nothing to add (unknown recipe slug?)';
  }
  if (name === 'save_recipe') {
    store.set('inbox', [...store.get('inbox', []), { title: String(input.title), recipe: String(input.recipe), at: Date.now() }]);
    return 'Saved.';
  }
  return `Error: unknown tool ${name}`;
}

async function callClaude(key, messages, book) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5', max_tokens: 4096, output_config: { effort: 'low' },
      system: [{ type: 'text', text: SYSTEM }, { type: 'text', text: `His book (slug, title, ingredients):\n${book}` }],
      tools: TOOLS, messages,
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 401 ? 'That API key was refused. Check it and paste it again.' : j.error?.message || `Claude said ${res.status}`);
  return j;
}

// One chat turn, with tool calls in between. Returns the reply text.
async function pantryChat(text) {
  const key = store.get('key');
  const book = recipes.map(r => `${r.slug} | ${r.title} | ${r.ingredients.flatMap(s => s.items.filter(i => i.shop !== false).map(i => i.item)).join(', ')}`).join('\n');
  const history = store.get('chat', []);
  const messages = [...history, { role: 'user', content: `<pantry>\n${store.get('pantry', '') || '(not written yet)'}\n</pantry>\n\n${text}` }];
  for (let round = 0; round < 6; round++) {
    const res = await callClaude(key, messages, book);
    messages.push({ role: 'assistant', content: res.content });
    const uses = res.content.filter(b => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !uses.length) {
      const reply = res.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
        || (res.stop_reason === 'refusal' ? "Sorry, I can't help with that one." : '…');
      store.set('chat', [...history, { role: 'user', content: text }, { role: 'assistant', content: reply }].slice(-12));
      return reply;
    }
    messages.push({ role: 'user', content: uses.map(u => {
      let out;
      try { out = runTool(u.name, u.input || {}); } catch (e) { out = `Error: ${e.message}`; }
      return { type: 'tool_result', tool_use_id: u.id, content: out };
    }) });
  }
  return 'Done, that took a few steps. Check your grocery list.';
}

// reply text -> safe HTML, [[slug]] -> link to that recipe
const bubble = (role, text) => `<p class="msg ${role}">${esc(text).replace(/\[\[([\w-]+)\]\]/g, (m, s) => {
  const r = recipes.find(x => x.slug === s);
  return r ? `<a href="#/r/${s}">${esc(r.title)}</a>` : esc(s);
})}</p>`;

function pantry() {
  const key = store.get('key');
  const inbox = store.get('inbox', []);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  render(`<div class="sheet paper-grid pantry">
    ${tabs('pantry')}
    <header class="cover"><h1 class="script">what can I cook?</h1></header>
    ${key ? `
    <h2 class="label" style="--accent:#7aa35a">in my kitchen</h2>
    <textarea id="have" rows="3" placeholder="eggs, half an onion, rice, spinach…">${esc(store.get('pantry', ''))}</textarea>
    <div id="log" aria-live="polite">${store.get('chat', []).map(m => bubble(m.role, m.content)).join('')
      || '<p class="muted empty" style="padding:14px 0">Write what you have, then ask me: “what can I make tonight?”</p>'}</div>
    <form id="ask" class="askrow">
      <textarea id="q" rows="1" placeholder="ask me…" aria-label="message"></textarea>
      ${SR ? '<button type="button" class="btn" id="mic" aria-label="talk">🎙</button>' : ''}
      <button class="btn primary" aria-label="send">→</button>
    </form>
    <div class="addg"><button class="btn" id="newchat">new chat</button><button class="btn" id="forget">change key</button></div>
    ${inbox.length ? `<h2 class="label" style="--accent:#e0a3b0">new from chat</h2>
      <ul class="inbox">${inbox.map((s, k) => `<li><span class="script">${esc(s.title)}</span>
        <button class="btn" data-copy="${k}">copy for Claude</button><button class="btn" data-drop="${k}" aria-label="remove ${esc(s.title)}">✕</button></li>`).join('')}</ul>
      <p class="muted">Paste it to me in Claude Code and I'll turn it into a full page with a drawing.</p>` : ''}`
    : `<aside class="sticky"><span class="tape"></span><b>one-time setup</b>
      <p>The pantry chat uses your Anthropic API key (the same kind as Tempo's). It stays on this phone only.</p>
      <form id="setkey"><input id="k" type="password" autocomplete="off" placeholder="sk-ant-…" aria-label="API key"><button class="btn primary">save</button></form>
    </aside>`}
  </div>`);

  $('#setkey')?.addEventListener('submit', e => {
    e.preventDefault();
    const k = $('#k').value.trim();
    if (!k.startsWith('sk-ant-')) return alert('That doesn\'t look like an Anthropic key (it starts with sk-ant-).');
    store.set('key', k);
    pantry();
  });
  if (!key) return;

  const log = $('#log');
  log.scrollTop = log.scrollHeight;
  $('#have').addEventListener('input', e => store.set('pantry', e.target.value));
  $('#newchat').onclick = () => { store.set('chat', []); pantry(); };
  $('#forget').onclick = () => { if (confirm('Remove the API key from this phone?')) { localStorage.removeItem('rb.key'); pantry(); } };
  const q = $('#q');
  $('#ask').addEventListener('submit', async e => {
    e.preventDefault();
    const text = q.value.trim();
    if (!text || log.querySelector('.thinking')) return;
    q.value = '';
    log.querySelector('.empty')?.remove();
    log.insertAdjacentHTML('beforeend', bubble('user', text) + '<p class="msg assistant thinking">thinking…</p>');
    log.scrollTop = log.scrollHeight;
    let reply;
    try { reply = bubble('assistant', await pantryChat(text)); } catch (err) { reply = `<p class="msg error">${esc(err.message)}</p>`; }
    log.querySelector('.thinking').outerHTML = reply;
    log.scrollTop = log.scrollHeight;
  });
  q.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#ask').requestSubmit(); } });
  $('#mic')?.addEventListener('click', () => {
    const rec = new SR();
    rec.lang = navigator.language;
    $('#mic').classList.add('on');
    rec.onresult = e => { q.value = (q.value + ' ' + e.results[0][0].transcript).trim(); };
    rec.onend = () => $('#mic')?.classList.remove('on');
    // iPhone web apps often refuse speech recognition: fall back to the keyboard's own dictation mic
    const fallback = why => { $('#mic')?.classList.remove('on'); q.focus(); alert(`The mic didn't start (${why}). Tap the 🎤 on your keyboard to dictate instead.`); };
    rec.onerror = e => e.error !== 'no-speech' && e.error !== 'aborted' && fallback(e.error);
    try { rec.start(); } catch (err) { fallback(err.message); }
  });
  app.onclick = e => {
    const c = e.target.closest('[data-copy]')?.dataset.copy;
    if (c) {
      const s = inbox[c];
      navigator.clipboard.writeText(`Add this recipe from my pantry chat to the book:\n\n${s.title}\n\n${s.recipe}`).then(() => stamp('copied!'));
    }
    const d = e.target.closest('[data-drop]')?.dataset.drop;
    if (d && confirm(`Remove “${inbox[d].title}”?`)) { inbox.splice(d, 1); store.set('inbox', inbox); pantry(); }
  };
}

// ---------- router ----------
function route() {
  app.onclick = null;
  letSleep();
  const [, a, slug, sub] = location.hash.split('/');
  if (a === 'r') {
    const r = recipes.find(x => x.slug === slug);
    if (r) return sub === 'cook' ? cook(r) : recipe(r);
  }
  if (a === 'groceries') return groceries();
  if (a === 'pantry') return pantry();
  if (a === 'try' || a === 'keepers') return home(a);
  location.replace(recipes.some(r => statusOf(r) === 'keeper') ? '#/keepers' : '#/try');
}

addEventListener('hashchange', route);
const slugs = await fetch('recipes/index.json').then(r => r.json());
recipes = await Promise.all(slugs.map(s => fetch(`recipes/${s}.json`).then(r => r.json())));
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
