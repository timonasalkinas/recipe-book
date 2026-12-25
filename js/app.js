// my recipe book — a tiny hash-routed app. Recipes live in recipes/*.json,
// drawings in art/*.svg. Anything you change on the phone (keepers, rating,
// groceries) is kept in localStorage.

import { makeSync, inTempo } from './sync.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('rb.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { localStorage.setItem('rb.' + k, JSON.stringify(v)); backupSoon(); if (k === 'list') shareList.soon(); },
};
const mine = slug => store.get('state', {})[slug] || {};
const setMine = (slug, patch) => { const all = store.get('state', {}); all[slug] = { ...all[slug], ...patch }; store.set('state', all); };
const statusOf = r => mine(r.slug).status || r.status;
const portionsOf = r => store.get('portions', {})[r.slug] ?? r.servings;
const setPortions = (r, p) => { const all = store.get('portions', {}); all[r.slug] = p; store.set('portions', all); };

let recipes = [];
let kitchen = { equipment: [], cupboard: {} };

// ---------- his cupboard (seasonings, sauces, stock cubes): name -> true while he has it ----------
const AISLE_OF = { spices: 'spices', 'sauces & oils': 'pantry', 'stock cubes': 'pantry' };
function cupboard() {
  const c = store.get('cupboard', {});
  for (const n of Object.values(kitchen.cupboard).flat()) c[n] ??= true;
  return c;
}
const cupName = item => Object.keys(cupboard()).find(n => n.toLowerCase() === String(item).toLowerCase());
const atHome = item => { const n = cupName(item); return !!n && cupboard()[n]; };
function setHave(name, have) {
  store.set('cupboard', { ...cupboard(), [name]: have });
  if (!have) addToList([{ item: name, aisle: AISLE_OF[Object.keys(kitchen.cupboard).find(g => kitchen.cupboard[g].includes(name))] || 'pantry' }]);
}

// ---------- swaps he said yes/no to, per recipe: "section.item" -> true/false ----------
const swapsOf = slug => store.get('swaps', {})[slug] || {};
const setSwap = (slug, id, yes) => { const all = store.get('swaps', {}); all[slug] = { ...all[slug], [id]: yes }; store.set('swaps', all); };
// the ingredients as he'll actually use them: accepted swaps applied, left-out ones dropped
const itemsOf = r => {
  const s = swapsOf(r.slug);
  return r.ingredients.map((sec, a) => ({ ...sec, items: sec.items.map((i, b) => {
    const id = `${a}.${b}`;
    if (!i.swap || !s[id]) return i;
    return i.swap.omit ? null : { ...i, qty: i.swap.qty, unit: i.swap.unit, item: i.swap.item, note: i.swap.note, weight: i.swap.weight, swap: undefined, swapped: true };
  }).filter(Boolean) }));
};
// batch steps (one Foodi basket at a time) repeat when there are more portions
const batches = (s, p) => s.batch ? Math.ceil(p / s.batch) : 1;
const totalMin = (r, p) => r.minutes + r.steps.reduce((t, s) => t + (batches(s, p) - 1) * (s.timer || 0), 0);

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

function home(tab, editing = false) {
  const keepers = tab === 'keepers';
  const list = recipes.filter(r => (statusOf(r) === 'keeper') === keepers);
  render(`<div class="sheet paper-lined ${editing ? 'editing' : ''}">
    ${tabs(tab)}
    <header class="cover">
      <h1 class="script">my recipe book</h1>
      <p class="muted">${keepers ? 'the ones we love' : 'saved, waiting to be cooked'} ${icon(keepers ? 'heart' : 'star')}</p>
    </header>
    ${list.length ? `<button class="chip editbtn" id="edit">${editing ? 'done' : 'remove'}</button>` : ''}
    ${list.length
      ? `<ul class="shelf">${list.map((r, i) => `<li><a class="polaroid" href="#/r/${r.slug}" style="--accent:${r.accent};--tilt:${i % 2 ? 1.6 : -1.8}deg">
          <span class="tape"></span><div class="art" data-art="${r.slug}" data-still></div>
          <span class="script">${esc(r.title)}</span></a>${editing ? `<button class="rmrecipe" data-rm="${r.slug}" aria-label="remove ${esc(r.title)}">✕</button>` : ''}</li>`).join('')}</ul>`
      : `<p class="empty muted">${keepers ? 'Nothing here yet. Cook something from “to try” and keep it!' : 'No recipes yet. Send me a reel!'}</p>`}
    ${keepers ? '' : `<section class="sendreels"><h2 class="label">add to the book</h2>
      ${store.get('gh') ? `<form id="reels"><textarea id="links" rows="3" placeholder="paste any link (Instagram, TikTok, YouTube, a website) or a whole recipe" aria-label="links or a recipe"></textarea>
        <label class="btn photobtn">photos<span id="photocount"></span><input id="photos" type="file" accept="image/*" multiple></label>
        <button class="btn primary">send</button></form><ul class="reelstatus" id="reelstatus"></ul>${shortcutHTML()}${pushHTML()}<p class="muted backupline" id="backupline">${backupLine()}</p>` : ghSetup}</section>`}
  </div>`);
  $('#edit')?.addEventListener('click', () => home(tab, !editing));
  $('.shelf')?.addEventListener('click', e => {
    if (!editing) return;
    e.preventDefault(); // while removing, a tap on a card doesn't open it
    const slug = e.target.closest('[data-rm]')?.dataset.rm;
    if (slug) removeRecipe(slug, () => home(tab, true));
  });
  if (keepers) return;
  onGhSetup(() => { home(tab); checkBackup(); });
  $('#pushon')?.addEventListener('click', turnOnPush);
  if (store.get('gh')) reelStatus();
  $('.shortcut')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    await navigator.clipboard.writeText(b.dataset.copy);
    b.textContent = 'copied ✓';
  });
  $('#photos')?.addEventListener('change', e => { $('#photocount').textContent = e.target.files.length ? ` (${e.target.files.length})` : ''; });
  $('#reels')?.addEventListener('submit', async e => {
    e.preventDefault();
    const text = $('#links').value.trim(), photos = [...$('#photos').files], btn = $('#reels .primary');
    const links = [...new Set(text.match(/https?:\/\/[^\s<>"']+/g) || [])];
    const words = text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
    if (!links.length && !photos.length && words.length < 60) return alert('Paste a link or a whole recipe, or add a photo of one.');
    btn.disabled = true;
    btn.textContent = 'sending…';
    try {
      if (photos.length) {
        const paths = [];
        for (const p of photos) paths.push(await sendPhoto(p));
        await gh(REPO, { title: `recipe: ${photos.length} photo${photos.length > 1 ? 's' : ''}`, body: `${paths.join('\n')}\n\n${text}` });
      } else if (words.length > 200 || !links.length) { // more than a few words around the links: it's a whole recipe (it may link its source)
        const title = text.split('\n').map(l => l.replace(/[#*_>`]/g, '').trim()).find(Boolean).slice(0, 80);
        await gh(REPO, { title: `recipe: ${title}`, body: text });
      } else for (const url of links) await gh(REPO, { title: `reel: ${url}`.slice(0, 250), body: url });
      $('#reels').reset();
      $('#photocount').textContent = '';
      stamp('sent!');
      reelStatus();
    } catch (err) { alert(err.message); }
    btn.disabled = false;
    btn.textContent = 'send';
  });
}

// gone from the phone at once; the laptop deletes the files too, so it's gone everywhere
async function removeRecipe(slug, after) {
  const r = recipes.find(x => x.slug === slug);
  if (!confirm(`Remove “${r.title}” from your book? Your laptop deletes it too.`)) return;
  setMine(slug, { status: 'gone', removed: new Date().toISOString() });
  recipes = recipes.filter(x => x.slug !== slug);
  stamp('removed');
  after();
  if (store.get('gh')) gh(REPO, { title: `remove: ${slug}`, body: `Remove ${r.title} from the book.` }).catch(() => { });
}

// one-time setup of an iPhone Shortcut, so a reel goes from Instagram's share button straight to the laptop
function shortcutHTML() {
  const copy = (v, label) => `<button type="button" class="chip" data-copy="${esc(v)}">${label}</button>`;
  return `<details class="shortcut"><summary>share straight from any app <span class="muted">(set up once)</span></summary><ol>
    <li>Open the <b>Shortcuts</b> app, tap <b>+</b>, and name it <b>Add to recipe book</b>.</li>
    <li>Tap <b>ⓘ</b> (or the name ▾ → Details) and turn on <b>Show in Share Sheet</b>.</li>
    <li>Add the action <b>Get Contents of URL</b>. Tap “URL” and paste this: ${copy(REPO, 'copy the address')}</li>
    <li>Tap ▸ to open its options. <b>Method:</b> POST.</li>
    <li><b>Headers:</b> add new header. Key <code>Authorization</code>, value: ${copy('Bearer ' + store.get('gh'), 'copy your key')}</li>
    <li><b>Request Body:</b> JSON. Add a Text field with key <code>title</code> and value <code>reel: </code> followed by the <b>Shortcut Input</b> variable (tap it in the bar above the keyboard). Add a second Text field: key <code>body</code>, value <b>Shortcut Input</b>.</li>
    <li>Add the action <b>Show Notification</b> and type <i>sent to the recipe book 🍳</i>. Tap <b>Done</b>.</li>
  </ol><p>From then on, in Instagram: tap ➤ under a reel, then <b>Share to…</b> (or <b>⋯</b>), then <b>Add to recipe book</b>. In Safari, TikTok or YouTube: tap share, then <b>Add to recipe book</b>. It shows up below as “cooking…”.</p></details>`;
}

// what the laptop did with the last few things sent (issue titles: "reel: …" while waiting, "reel ✓ …" / "reel ✗ …" when done)
async function reelStatus() {
  const box = $('#reelstatus');
  try {
    const since = new Date(Date.now() - 3 * 864e5).toISOString();
    const issues = (await gh(`${REPO}?state=all&creator=timonasalkinas&since=${since}&per_page=20`)).filter(i => /^(reel|recipe)\b/.test(i.title));
    if (!box.isConnected) return;
    box.innerHTML = issues.map(i => `<li class="${i.state === 'open' ? 'cooking' : /✗/.test(i.title) ? 'failed' : 'added'}">${
      i.state === 'open' ? `cooking… <span class="muted">${esc(i.title.replace(/^\w+: (https:\/\/(www\.)?)?/, ''))}</span>` : esc(i.title.replace(/^\w+ /, ''))}</li>`).join('');
  } catch (err) { if (box.isConnected) box.innerHTML = `<li class="failed">${esc(err.message)}</li>`; }
}

const weightOf = (i, f) => i.weight ? ` <span class="muted">(≈${amount(i.weight * f, 'g')})</span>` : '';

function ingredientsHTML(r, p) {
  const f = p / r.servings;
  const s = swapsOf(r.slug);
  const asks = r.ingredients.flatMap((sec, a) => sec.items.map((i, b) => [`${a}.${b}`, i.swap]).filter(([, w]) => w));
  return itemsOf(r).map(sec => `
    ${sec.name ? `<h2 class="label">${esc(sec.name)}</h2>` : ''}
    <ul class="ings">${sec.items.map(i => {
      const q = i.qty == null ? null : i.qty * f;
      return `<li class="${i.swapped ? 'swapped' : ''}" data-alt="${esc(i.item)}" data-q="${q ?? ''}"><span class="q">${amount(q, i.unit)}</span> ${esc(plural(i.item, q, i.unit))}${weightOf(i, f)}${i.note ? ` <i>(${esc(i.note)})</i>` : ''}</li>`;
    }).join('')}</ul>`).join('')
    + '<p class="muted althint">no such thing at home? tap it for alternatives</p>'
    + (asks.length ? `<aside class="sticky swaps"><span class="tape"></span><b>swaps?</b><ul>${asks.map(([id, w]) => `<li>${esc(w.ask)}
        <span class="yn"><button data-sw="${id}" data-v="1" class="${s[id] === true ? 'on' : ''}">yes</button><button data-sw="${id}" data-v="0" class="${s[id] === false ? 'on' : ''}">no</button></span></li>`).join('')}</ul></aside>` : '');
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

const batchNote = (s, p) => batches(s, p) > 1 ? ` <i class="batch">${batches(s, p)} batches of ${fmtMin(s.timer)}</i>` : '';
const stepsHTML = (r, p) => r.steps.map(s => `<li>${esc(s.text)}${batchNote(s, p)}</li>`).join('');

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
          ${r.minutes ? `<span>${icon('clock')} <b id="mins">${fmtMin(totalMin(r, p))}</b></span>` : ''}
          ${r.fridgeDays ? `<span>${icon('fridge')} fridge ${r.fridgeDays} day${r.fridgeDays > 1 ? 's' : ''}</span>` : ''}
        </div>
        <div id="ings">${ingredientsHTML(r, p)}</div>
      </article>
      <article class="sheet page paper-${r.paper}">
        <h2 class="label">method</h2>
        <ol class="steps" id="steps">${stepsHTML(r, p)}</ol>
        ${r.tips?.length ? `<aside class="sticky"><span class="tape"></span><b>tips</b><ul>${r.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></aside>` : ''}
        ${sourceHTML(r)}
        ${cookedHTML(r)}
      </article>
    </div>
    <div class="dots" aria-hidden="true"></div>
    <div class="actions">
      <a class="btn primary" href="#/r/${r.slug}/cook">let's cook →</a>
      <button class="btn" id="addg">+ groceries</button>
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
    $('#steps').innerHTML = stepsHTML(r, p);
    if (r.minutes) $('#mins').textContent = fmtMin(totalMin(r, p));
    if (r.macros) $('#mac').innerHTML = macrosHTML(r, p);
  });
  $('#ings').addEventListener('click', e => {
    const li = e.target.closest('li[data-alt]');
    if (li && !e.target.closest('.alt')) return showAlternatives(r, li);
    const b = e.target.closest('[data-sw]');
    if (!b) return;
    setSwap(r.slug, b.dataset.sw, b.dataset.v === '1');
    $('#ings').innerHTML = ingredientsHTML(r, p);
  });
  $('#addg').onclick = () => { addRecipe(r, p); stamp('on the list!'); };
  onCooked(r, () => recipe(r));
}

// ---------- "cooked it": hearts + a note; 4 hearts or more puts it in keepers, fewer keeps it in "to try" ----------
const KEEP_AT = 4;
// one rating per recipe: rating again changes it (old phones may hold a list from before: the last one counts)
const ratingOf = r => (mine(r.slug).cooked || []).at(-1);
function cookedHTML(r) {
  const c = ratingOf(r);
  return `<form class="cooked" id="cooked"><h2 class="label">${c ? 'your rating' : 'cooked it'}</h2>
    <div class="rating" role="group" aria-label="how good was it">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-rate="${n}" class="${c?.rating >= n ? 'on' : ''}" aria-label="${n} of 5 hearts">${icon('heart')}</button>`).join('')}</div>
    <textarea id="cnote" rows="2" placeholder="a note for next time (more garlic…)" aria-label="note for next time">${esc(c?.note)}</textarea>
    <button class="btn primary">${c ? 'update' : 'save'}</button>
    <p class="muted hint">${c ? `rated ${new Date(c.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · ` : ''}${KEEP_AT}+ hearts and it goes to keepers</p>
  </form>`;
}
function onCooked(r, done) {
  const f = $('#cooked');
  let n = ratingOf(r)?.rating || 0;
  f.addEventListener('click', e => {
    const b = e.target.closest('[data-rate]');
    if (!b) return;
    n = +b.dataset.rate;
    $$('[data-rate]', f).forEach((x, k) => x.classList.toggle('on', k < n));
  });
  f.addEventListener('submit', e => {
    e.preventDefault();
    if (!n) return alert('Tap the hearts first: how good was it?');
    const cooked = [{ date: new Date().toISOString().slice(0, 10), rating: n, note: $('#cnote').value.trim() }];
    setMine(r.slug, { cooked, rating: n, status: n >= KEEP_AT ? 'keeper' : 'try' });
    stamp(n >= KEEP_AT ? 'kept ♥' : 'noted!');
    done();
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
  const all = itemsOf(r).flatMap(s => s.items);
  render(`<div class="cook recipe" style="--accent:${r.accent}">
    <div class="pages">
      <article class="sheet page paper-${r.paper}">
        <p class="stepno">get ready · ${p} ${esc(r.servingsLabel || 'servings')}</p>
        <h1 class="script title" style="font-size:2.6rem">${esc(r.title)}</h1>
        <ul class="ready" style="padding:0">${all.map(i => {
          const q = i.qty == null ? null : i.qty * f;
          return `<li><button class="check"><span class="box"></span><span class="txt"><b>${amount(q, i.unit)}</b> ${esc(plural(i.item, q, i.unit))}${weightOf(i, f)}${i.note ? ` <i class="muted">(${esc(i.note)})</i>` : ''}</span></button></li>`;
        }).join('')}</ul>
      </article>
      ${r.steps.map((s, k) => `<article class="sheet page paper-${r.paper}">
        <p class="stepno">step ${k + 1} of ${r.steps.length}</p>
        <p class="big">${esc(s.text)}${batchNote(s, p)}</p>
        ${s.timer ? `<button class="btn" data-timer="${s.timer}" data-label="step ${k + 1}">${icon('clock')} start ${fmtMin(s.timer)} timer</button>` : ''}
      </article>`).join('')}
      <article class="sheet page paper-${r.paper} enjoy">
        <h2>enjoy!</h2>
        <figure class="polaroid big"><span class="tape"></span><div class="art" data-art="${r.slug}"></div></figure>
        ${cookedHTML(r)}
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
  onCooked(r, () => setTimeout(() => location.hash = `#/r/${r.slug}`, 900));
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

// ---------- groceries: a list that stays until he removes a line or clears what he bought ----------
// rb.list: [{ key, item, qty, unit, aisle, done }]; rb.athome: cupboard things recipes needed that he already has
const keyOf = i => `${i.item.toLowerCase()}|${i.unit || ''}`;
function addToList(things) {
  const list = store.get('list', []);
  for (const i of things) {
    const key = keyOf(i);
    let m = list.find(x => x.key === key && !x.done);
    if (!m) list.push(m = { key, item: i.item, unit: i.unit, qty: null, aisle: AISLES.includes(i.aisle) ? i.aisle : 'other' });
    if (i.qty != null) m.qty = (m.qty || 0) + i.qty;
  }
  store.set('list', list);
}
function addRecipe(r, p) {
  const f = p / r.servings, home = new Set(store.get('athome', []));
  const buy = [];
  for (const i of itemsOf(r).flatMap(s => s.items)) {
    if (i.shop === false) continue; // e.g. water
    if (atHome(i.item)) home.add(cupName(i.item));
    else buy.push({ ...i, qty: i.qty == null ? null : i.qty * f });
  }
  addToList(buy);
  store.set('athome', [...home]);
}

// one list with Tempo: js/sync.js keeps groceries.json in the private repo the same as rb.list
const shareList = makeSync({
  file: 'groceries.json', slot: 'rb.backup.list', key: () => store.get('gh', null), every: 3000,
  read: () => store.get('list', []),
  write(list) {
    localStorage.setItem('rb.list', JSON.stringify(list));
    backupSoon();
    if (location.hash === '#/groceries' && !$('#one')?.value) groceries();
  },
});
setInterval(() => { if (!document.hidden && location.hash === '#/groceries') shareList.run(true); }, 20000);

function groceries() {
  const list = store.get('list', []);
  const home = store.get('athome', []).filter(n => cupboard()[n]);
  const left = list.filter(i => !i.done).length;
  const line = i => `<li><button class="check ${i.done ? 'done' : ''}" data-k="${esc(i.key)}">
      <span class="box"></span><span class="txt">${esc(plural(i.item, i.qty, i.unit))}</span><span class="amt">${amount(i.qty, i.unit)}</span>
      <svg class="strike" viewBox="0 0 100 12" preserveAspectRatio="none"><path pathLength="1" d="M1 7c15-4 30 3 48-1s33-3 50 1"/></svg></button>
      <button class="rm" data-rm="${esc(i.key)}" aria-label="remove ${esc(i.item)}">✕</button></li>`;

  render(`<div class="sheet paper-kraft">
    ${tabs('groceries')}
    <div class="receipt">
      <span class="tape"></span>
      <h1>GROCERY LIST</h1>
      <p class="date">${new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
      <hr>
      <div class="aisles">${list.length ? AISLES.map(a => {
        const here = list.filter(i => i.aisle === a);
        return here.length ? `<h3>${a}</h3><ul>${here.map(line).join('')}</ul>` : '';
      }).join('') : '<p class="ty">NOTHING YET. ADD A RECIPE OR TYPE BELOW.</p>'}</div>
      <form id="addone" class="addone"><input id="one" placeholder="+ add something" aria-label="add something to the list" autocomplete="off"></form>
      <hr>
      <p class="ty">${list.length} ITEMS · <span id="left">${left}</span> TO GET</p>
      <p class="ty">THANK YOU! :)</p>
    </div>
    ${home.length ? `<details class="athome"><summary>already at home (${home.length})</summary>
      <p class="muted">Recipes on your list use these. Ran out of one? Tap it.</p>
      <div class="onlist">${home.map(n => `<button class="chip" data-out="${esc(n)}">${esc(n)}</button>`).join('')}</div></details>` : ''}
    <div class="addg">
      ${list.some(i => i.done) ? '<button class="btn" id="clearbought">clear bought</button>' : ''}
      ${list.length ? '<button class="btn" id="clearall">start a new list</button>' : ''}
    </div>
  </div>`);

  $('#addone').addEventListener('submit', e => {
    e.preventDefault();
    const item = $('#one').value.trim();
    if (!item) return;
    const n = cupName(item);
    if (n) setHave(n, false); else addToList([{ item }]);
    groceries();
    $('#one').focus();
  });
  app.onclick = e => {
    const c = e.target.closest('.check[data-k]');
    const save = l => { store.set('list', l); groceries(); };
    if (c) {
      const l = store.get('list', []), i = l.find(x => x.key === c.dataset.k);
      i.done = !i.done;
      c.classList.toggle('done', i.done);
      store.set('list', l);
      $('#left').textContent = l.filter(x => !x.done).length;
      return;
    }
    const rm = e.target.closest('[data-rm]')?.dataset.rm;
    if (rm) return save(store.get('list', []).filter(x => x.key !== rm));
    const out = e.target.closest('[data-out]')?.dataset.out;
    if (out) { setHave(out, false); stamp('on the list!'); return groceries(); }
    if (e.target.closest('#clearbought')) {
      const l = store.get('list', []);
      for (const i of l) if (i.done && cupName(i.item)) store.set('cupboard', { ...cupboard(), [cupName(i.item)]: true }); // bought it: back in the cupboard
      return save(l.filter(i => !i.done));
    }
    if (e.target.closest('#clearall') && confirm('Clear the whole list?')) { store.set('athome', []); save([]); }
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
His kitchen has NO OVEN. He has a stovetop, a microwave, a Ninja Foodi 7-in-1 (air fryer, bake/roast, pressure cooker) and a Vitamix blender. Any dish is fine as long as it works with those: turn oven steps into Foodi bake/air fry ones (about 15-20 °C lower and a bit shorter than the oven, one basket at a time) or stovetop ones.
His cupboard (seasonings, sauces, stock cubes he always has) is in the context block: count those as available and never put them on the grocery list unless he says he ran out. If a recipe needs something he doesn't have but his cupboard has a close swap, ask him first ("no rice vinegar, ok to swap in a squeeze of lime?") and adjust the amount when you swap.
A full recipe: metric units (g, ml), with an estimated weight next to things you'd weigh (≈120 g chicken thigh, ≈150 g onion, can sizes) but not eggs, a short ingredient list, numbered steps, and a last line estimating per portion: kcal, protein, fiber, carbs, fat.
His tastes: he prefers sweet breakfasts (egg ones only sometimes, and ask before suggesting savoury) and never wants potatoes at breakfast. He's on a budget and likes things quick.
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
    if (r) { addRecipe(r, input.portions || r.servings); done.push(r.title); }
    const items = (input.items || []).filter(i => i?.item).map(i => ({ item: String(i.item), qty: +i.qty || null, unit: i.unit, aisle: i.aisle }));
    if (items.length) { addToList(items); done.push(...items.map(i => i.item)); }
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

// ---------- tap an ingredient he doesn't have: Claude suggests what to use instead ----------
const altCache = {};
async function showAlternatives(r, li) {
  const open = li.querySelector('.alt');
  $$('.ings .alt').forEach(a => a.remove());
  if (open) return; // a second tap closes it
  const name = li.dataset.alt, q = li.dataset.q === '' ? null : +li.dataset.q;
  const i = itemsOf(r).flatMap(sec => sec.items).find(x => x.item === name);
  const box = document.createElement('div');
  box.className = 'alt';
  box.innerHTML = '<p class="muted">thinking…</p>';
  li.append(box);
  const id = `${r.slug}|${name}|${q}`;
  try {
    altCache[id] ??= await alternatives(r, i, q);
    box.innerHTML = `<p>${esc(altCache[id])}</p><button class="chip" data-buy>+ groceries instead</button>`;
  } catch (err) { box.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
  box.querySelector('[data-buy]')?.addEventListener('click', () => { addToList([{ item: i.item, qty: q, unit: i.unit, aisle: i.aisle }]); stamp('on the list!'); });
}
async function alternatives(r, i, q) {
  const key = store.get('key');
  if (!key) throw new Error('Add your Claude key in the pantry tab first, then tap again.');
  const have = Object.entries(cupboard()).filter(([, v]) => v).map(([n]) => n).join(', ');
  const steps = w => r.steps.map(s => s.text).filter(t => t.toLowerCase().includes(w)).join(' ');
  const uses = steps(i.item.toLowerCase()) || steps(i.item.split(' ').at(-1).toLowerCase()); // "icing sugar" before any "sugar"
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({
      model: 'claude-haiku-5-5', max_tokens: 500, output_config: { effort: 'low' }, system: SYSTEM,
      messages: [{ role: 'user', content: `<pantry>\nCupboard: ${have}\nFresh things he wrote down: ${store.get('pantry', '') || '(not written yet)'}\n</pantry>\n\nI'm making "${r.title}" and I don't have ${amount(q, i.unit)} ${i.item}${i.note ? ` (${i.note})` : ''}. It's used here: ${uses || 'see the recipe'}\nWhat can I use instead? Give 1-3 options, best first, one "- " line each with the adjusted amount and what changes in taste or texture. If I can make it myself with my kitchen, say how in the same line. No intro, no outro.` }],
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 401 ? 'That API key was refused. Check it in the pantry tab.' : j.error?.message || `Claude said ${res.status}`);
  return j.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim() || 'No idea for this one, sorry.';
}

// One chat turn, with tool calls in between. Returns the reply text.
async function pantryChat(text) {
  const key = store.get('key');
  const book = recipes.map(r => `${r.slug} | ${r.title} | ${r.ingredients.flatMap(s => s.items.filter(i => i.shop !== false).map(i => i.item)).join(', ')}`).join('\n');
  const history = store.get('chat', []);
  const have = Object.entries(cupboard()).filter(([, v]) => v).map(([n]) => n).join(', ');
  const out = Object.entries(cupboard()).filter(([, v]) => !v).map(([n]) => n).join(', ') || 'nothing';
  const messages = [...history, { role: 'user', content: `<pantry>\nFresh things he wrote down: ${store.get('pantry', '') || '(not written yet)'}\nCupboard: ${have}\nRan out of: ${out}\n</pantry>\n\n${text}` }];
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

function cupboardHTML() {
  const c = cupboard();
  const groups = { ...kitchen.cupboard, mine: Object.keys(c).filter(n => !Object.values(kitchen.cupboard).flat().includes(n)) };
  return `<details class="cupboard"><summary class="label" style="--accent:#d9a441">my cupboard</summary>
    <p class="muted">Tap what you ran out of: it goes on the grocery list.</p>
    ${Object.entries(groups).filter(([, l]) => l.length).map(([g, l]) => `<h3>${esc(g)}</h3>
      <div class="onlist">${l.map(n => `<button class="chip ${c[n] ? '' : 'out'}" data-have="${esc(n)}">${esc(n)}</button>`).join('')}</div>`).join('')}
    <form id="addcup"><input id="cup" placeholder="+ something new in the cupboard" autocomplete="off" aria-label="add to cupboard"></form>
  </details>`;
}

// ---------- GitHub: the phone hands reels and chat recipes to the laptop as issues on the repo ----------
const REPO = 'https://api.github.com/repos/timonasalkinas/recipe-book/issues';
async function gh(url, body) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${store.get('gh')}`, Accept: 'application/vnd.github+json', ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'GitHub refused the key. Check it and paste it again.' : `GitHub said ${res.status}`);
  return res.json();
}
const ghSetup = `<form id="setgh" class="setgh"><p>To send things to your laptop, paste your GitHub key once (it stays on this phone).</p>
  <input id="ghk" type="password" autocomplete="off" placeholder="github_pat_…" aria-label="GitHub key"><button class="btn primary">save</button></form>`;
function onGhSetup(after) {
  $('#setgh')?.addEventListener('submit', e => {
    e.preventDefault();
    const k = $('#ghk').value.trim();
    if (!/^(github_pat_|ghp_)/.test(k)) return alert('That doesn\'t look like a GitHub key (it starts with github_pat_).');
    store.set('gh', k);
    after();
  });
}

// ---------- backup: everything on this phone (keys, lists, ratings) in his private repo, so a reinstall loses nothing ----------
const DATA = 'https://api.github.com/repos/timonasalkinas/recipe-book-data';
const ghData = (method, body) => fetch(`${DATA}/contents/backup.json`, {
  method, cache: 'no-store', body: body && JSON.stringify(body),
  headers: { Authorization: `Bearer ${store.get('gh')}`, Accept: 'application/vnd.github+json' },
});
const b64 = str => { let bin = ''; for (const b of new TextEncoder().encode(str)) bin += String.fromCharCode(b); return btoa(bin); };
const unb64 = str => new TextDecoder().decode(Uint8Array.from(atob(str.replace(/\s/g, '')), c => c.charCodeAt(0)));
const snapshot = () => Object.fromEntries(Object.keys(localStorage).filter(k => k.startsWith('rb.') && !k.startsWith('rb.backup')).map(k => [k, localStorage.getItem(k)]));

// a photo goes to the private repo (the recipe-book one is public), shrunk so it's quick to send but still readable
async function sendPhoto(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error(`Couldn't open ${file.name}.`); });
  const k = Math.min(1, 1800 / Math.max(img.width, img.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const path = `photos/${crypto.randomUUID()}.jpg`;
  const r = await fetch(`${DATA}/contents/${path}`, {
    method: 'PUT', body: JSON.stringify({ message: 'recipe photo', content: c.toDataURL('image/jpeg', 0.8).split(',')[1] }),
    headers: { Authorization: `Bearer ${store.get('gh')}`, Accept: 'application/vnd.github+json' },
  });
  if (!r.ok) throw new Error(`Couldn't send the photo (GitHub said ${r.status}).`);
  return path;
}

let backupTimer, backupSha, backupState = '';

function backupLine() {
  if (backupState === 'noaccess') return '⚠ backup is off: your GitHub key can\'t reach recipe-book-data yet.';
  const at = localStorage.getItem('rb.backup.at');
  return at ? `backed up ✓ ${new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '';
}
const showBackup = () => { const el = $('#backupline'); if (el) el.textContent = backupLine(); };

function backupSoon() {
  if (!localStorage.getItem('rb.gh') || localStorage.getItem('rb.backup.checked') !== '1') return; // never overwrite a backup he hasn't been offered yet
  clearTimeout(backupTimer);
  backupTimer = setTimeout(backupNow, 3000);
}
async function backupNow() {
  const content = b64(JSON.stringify({ at: new Date().toISOString(), data: snapshot() }, null, 1));
  try {
    for (let tries = 0; tries < 2; tries++) {
      if (!backupSha) { const g = await ghData('GET'); if (g.ok) backupSha = (await g.json()).sha; }
      const r = await ghData('PUT', { message: 'backup', content, ...(backupSha && { sha: backupSha }) });
      if (r.ok) { backupSha = (await r.json()).content.sha; backupState = ''; localStorage.setItem('rb.backup.at', new Date().toISOString()); return showBackup(); }
      if (r.status !== 409 && r.status !== 422) { backupState = r.status === 404 || r.status === 403 ? 'noaccess' : ''; return showBackup(); }
      backupSha = null; // someone else saved in between: fetch the new version and try again
    }
  } catch { } // offline: the next change tries again
}

// once per phone: if there's a backup, offer it before this phone's data ever overwrites it
async function checkBackup() {
  if (!store.get('gh') || localStorage.getItem('rb.backup.checked') === '1') return;
  try {
    const r = await ghData('GET');
    if (r.status === 404) {
      const repo = await fetch(DATA, { headers: { Authorization: `Bearer ${store.get('gh')}` } });
      if (!repo.ok) { backupState = 'noaccess'; return showBackup(); }
    } else if (!r.ok) return;
    const found = r.ok && await r.json();
    if (found) {
      backupSha = found.sha;
      const { at, data } = JSON.parse(unb64(found.content));
      const when = new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      if (confirm(`Found your backup from ${when}. Restore it? It replaces what's on this phone.`)) {
        const key = localStorage.getItem('rb.gh'); // keep the key he just typed, not an older one
        Object.keys(localStorage).filter(k => k.startsWith('rb.')).forEach(k => localStorage.removeItem(k));
        Object.entries(data).forEach(([k, v]) => localStorage.setItem(k, v));
        localStorage.setItem('rb.gh', key);
        localStorage.setItem('rb.backup.checked', '1');
        return location.reload();
      }
    }
    localStorage.setItem('rb.backup.checked', '1');
    backupNow();
  } catch { }
}

// ---------- notifications: the laptop pings this phone when a recipe is done (reads the subscription from the backup) ----------
const PUSH_KEY = 'BD_7fGaRTRhcchuI8JTp6zPvvhxTdfkqgOvuIJnYds1FSwoEtj0PZjJVcd4qrCdDa6UqndIkNUQXNaBhxoJljMU';
const pushHTML = () => 'PushManager' in window && Notification.permission !== 'denied' && !store.get('push')
  ? '<button class="btn" id="pushon">🔔 turn on notifications</button>' : '';
async function turnOnPush() {
  if (await Notification.requestPermission() !== 'granted') return alert('Notifications are off. You can allow them in Settings → Notifications.');
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(PUSH_KEY.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  store.set('push', sub.toJSON());
  $('#pushon')?.remove();
  stamp('notifications on!');
}

// reply text -> safe HTML, [[slug]] -> link to that recipe
const bubble = (role, text) => `<p class="msg ${role}">${esc(text).replace(/\[\[([\w-]+)\]\]/g, (m, s) => {
  const r = recipes.find(x => x.slug === s);
  return r ? `<a href="#/r/${s}">${esc(r.title)}</a>` : esc(s);
})}</p>`;

function pantry() {
  const key = store.get('key');
  const inbox = store.get('inbox', []);
  render(`<div class="sheet paper-grid pantry">
    ${tabs('pantry')}
    <header class="cover"><h1 class="script">what can I cook?</h1></header>
    ${cupboardHTML()}
    ${store.get('gh') ? '<div class="addg"><button class="btn" id="copygh">copy my key (for guitar and chess)</button></div>' : ''}
    ${key ? `
    <h2 class="label" style="--accent:#7aa35a">in my kitchen</h2>
    <textarea id="have" rows="3" placeholder="eggs, half an onion, rice, spinach…">${esc(store.get('pantry', ''))}</textarea>
    <div id="log" aria-live="polite">${store.get('chat', []).map(m => bubble(m.role, m.content)).join('')
      || '<p class="muted empty" style="padding:14px 0">Write what you have, then ask me: “what can I make tonight?”</p>'}</div>
    <form id="ask" class="askrow">
      <textarea id="q" rows="1" placeholder="type, or 🎤 to talk…" aria-label="message"></textarea>
      <button class="btn primary" aria-label="send">→</button>
    </form>
    <div class="addg"><button class="btn" id="newchat">new chat</button><button class="btn" id="forget">change key</button></div>
    ${inbox.length ? `<h2 class="label" style="--accent:#e0a3b0">new from chat</h2>
      <ul class="inbox">${inbox.map((s, k) => `<li><span class="script">${esc(s.title)}</span>
        ${s.sent ? '<span class="muted">sent ✓</span>' : `<button class="btn" data-send="${k}">add to book</button>`}<button class="btn" data-drop="${k}" aria-label="remove ${esc(s.title)}">✕</button></li>`).join('')}</ul>
      ${store.get('gh') ? '<p class="muted">Your laptop turns it into a full page with a drawing; it shows up in “to try”.</p>' : ghSetup}` : ''}`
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
  onGhSetup(pantry);
  $('#copygh')?.addEventListener('click', e => navigator.clipboard.writeText(store.get('gh')).then(() => { e.target.textContent = 'copied ✓ paste it in the other app'; }));
  $('.cupboard').open = store.get('cupOpen') ?? innerWidth >= 800; // a laptop has the room
  $('.cupboard').addEventListener('toggle', e => store.set('cupOpen', e.target.open));
  $('.cupboard').addEventListener('click', e => {
    const n = e.target.closest('[data-have]')?.dataset.have;
    if (!n) return;
    const have = !cupboard()[n];
    setHave(n, have); // running out puts it on the grocery list
    e.target.closest('[data-have]').classList.toggle('out', !have);
    if (!have) stamp('on the list!');
  });
  $('#addcup').addEventListener('submit', e => {
    e.preventDefault();
    const n = $('#cup').value.trim();
    if (n && !cupName(n)) { store.set('cupboard', { ...cupboard(), [n]: true }); pantry(); }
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
  app.onclick = e => {
    const c = e.target.closest('[data-send]')?.dataset.send;
    if (c) {
      if (!store.get('gh')) return alert('Paste your GitHub key below first.');
      const s = inbox[c];
      gh(REPO, { title: `recipe: ${s.title}`, body: `From our pantry chat.\n\n${s.recipe}` })
        .then(() => { s.sent = true; store.set('inbox', inbox); stamp('sent!'); pantry(); })
        .catch(err => alert(err.message));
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
// added again after he removed it: it's back
for (const r of recipes) if (statusOf(r) === 'gone' && r.added > (mine(r.slug).removed || '')) setMine(r.slug, { status: ratingOf(r)?.rating >= KEEP_AT ? 'keeper' : 'try' });
recipes = recipes.filter(r => statusOf(r) !== 'gone');
kitchen = await fetch('kitchen.json').then(r => r.json()).catch(() => kitchen);
// the old grocery list was worked out from recipes; carry what's on the phone over to the new list once
const old = store.get('groceries');
if (old) {
  for (const [s, p] of Object.entries(old)) { const r = recipes.find(x => x.slug === s); if (r) addRecipe(r, p); }
  addToList(store.get('extras', []));
  ['groceries', 'extras', 'ticked'].forEach(k => localStorage.removeItem('rb.' + k));
}
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
checkBackup();
shareList.run(true);
