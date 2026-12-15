import './style.css';
import { feature } from 'topojson-client';
import { WorldMap, type Region, type MapData } from './map';
import { NewsService, SupersededError, timeAgo, type Article, type NewsResult } from './news';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const bubble = $('bubble');
const panel = $('panel');
const news = new NewsService();

const esc = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const KIND_LABEL: Record<Region['kind'], string> = { country: 'Country', state: 'State', city: 'City' };

async function loadData(): Promise<MapData> {
  const base = import.meta.env.BASE_URL;
  const get = (f: string) => fetch(`${base}data/${f}`).then(r => r.json());
  const [w110, w50, us, cities] = await Promise.all([
    get('countries-110m.json'),
    get('countries-50m.json'),
    get('states-10m.json'),
    get('cities.json'),
  ]);
  const fc = (topo: any, key: string) => (feature(topo, topo.objects[key]) as any).features;
  return {
    countries110: fc(w110, 'countries'),
    countries50: fc(w50, 'countries'),
    states: fc(us, 'states'),
    cities,
  };
}

// ---------- clock ----------
function tickClock() {
  const now = new Date();
  const el = $('clock');
  el.querySelector('.clock-time')!.textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  el.querySelector('.clock-date')!.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'long', day: 'numeric' });
}

// ---------- breadcrumbs ----------
function renderCrumbs(crumbs: string[]) {
  const all = ['🌏 World', ...crumbs];
  $('crumbs').innerHTML = all
    .map((c, i) => `<span class="crumb ${i === all.length - 1 ? 'current' : ''}">${esc(c)}</span>`)
    .join('<span class="sep">›</span>');
}

// ---------- hover bubble ----------
let hoverRegion: Region | null = null;
let hoverTimer: number | undefined;
let lastPos = { x: 0, y: 0 };

function placeBubble(x: number, y: number) {
  const w = bubble.offsetWidth || 330;
  const h = bubble.offsetHeight || 160;
  let left = x + 22;
  let top = y + 22;
  if (left + w > innerWidth - 12) left = x - w - 22;
  if (top + h > innerHeight - 12) top = y - h - 22;
  bubble.style.left = `${Math.max(12, left)}px`;
  bubble.style.top = `${Math.max(70, top)}px`;
}

function bubbleHTML(r: Region, body: string) {
  return `<div class="nametag kind-${r.kind}">${esc(r.name)}</div>
    <div class="kind">${KIND_LABEL[r.kind]}${r.parents.length ? ' · ' + esc(r.parents.join(', ')) : ''}</div>${body}`;
}

function typing(label = 'Asking around') {
  const wait = news.waitEstimate();
  const extra = wait > 1500 ? ` (~${Math.ceil(wait / 1000)}s)` : '';
  return `<div class="typing"><i></i><i></i><i></i><span>${label}${extra}…</span></div>`;
}

function previewList(res: NewsResult) {
  if (!res.articles.length) return `<div class="meta">It's quiet here… no headlines in the last 2 days.</div>`;
  const items = res.articles
    .slice(0, 3)
    .map(a => `<li><div>${esc(a.title)}<div class="meta">${esc(a.domain)} · ${timeAgo(a.seen)}</div></div></li>`)
    .join('');
  return `<ul>${items}</ul><div class="more">Click for ${res.articles.length} stories</div>`;
}

function showBubble(r: Region, at: { x: number; y: number }) {
  const cached = news.peek(r.query);
  bubble.hidden = false;
  bubble.innerHTML = bubbleHTML(r, cached ? previewList(cached) : typing());
  placeBubble(at.x, at.y);
  if (cached) return;
  news
    .get(r.query)
    .then(res => {
      if (hoverRegion?.query !== r.query) return;
      bubble.innerHTML = bubbleHTML(r, previewList(res));
      placeBubble(lastPos.x, lastPos.y);
    })
    .catch(e => {
      if (e instanceof SupersededError || hoverRegion?.query !== r.query) return;
      bubble.innerHTML = bubbleHTML(r, `<div class="meta">Couldn't reach the news wire (${esc(e.message)}). Click to retry.</div>`);
    });
}

function onHover(r: Region | null, at: { x: number; y: number }) {
  lastPos = at;
  const same = r?.query === hoverRegion?.query;
  hoverRegion = r;
  if (!r) {
    clearTimeout(hoverTimer);
    bubble.hidden = true;
    return;
  }
  if (same) {
    if (!bubble.hidden) placeBubble(at.x, at.y);
    return;
  }
  clearTimeout(hoverTimer);
  bubble.hidden = true;
  // Short dwell so sweeping the mouse across the map doesn't fire a request per country.
  hoverTimer = window.setTimeout(() => hoverRegion && showBubble(hoverRegion, lastPos), 220);
}

// ---------- side panel ----------
let panelRegion: Region | null = null;

function card(a: Article) {
  const img = a.image
    ? `<img src="${esc(a.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
    : '';
  return `<a class="card" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">
    ${img}
    <div>
      <div class="t">${esc(a.title)}</div>
      <div class="m"><img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(a.domain)}&sz=32" alt="" onerror="this.remove()" />${esc(a.domain)} · ${timeAgo(a.seen)}</div>
    </div>
  </a>`;
}

function openPanel(r: Region) {
  panelRegion = r;
  bubble.hidden = true;
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  const tag = $('panel-tag');
  tag.textContent = r.name;
  tag.className = `nametag kind-${r.kind}`;
  $('panel-sub').textContent = [KIND_LABEL[r.kind], ...r.parents].join(' · ');
  const body = $('panel-body');
  body.scrollTop = 0;
  const cached = news.peek(r.query);
  body.innerHTML = cached ? '' : typing('Fetching the latest headlines');
  const render = (res: NewsResult) => {
    if (panelRegion?.query !== r.query) return;
    body.innerHTML = res.articles.length
      ? res.articles.map(card).join('')
      : `<div class="empty"><span class="big">🌙</span>No headlines from ${esc(r.name)} in the last 48 hours.</div>`;
  };
  if (cached) return render(cached);
  news
    .get(r.query, { priority: 1 })
    .then(render)
    .catch(e => {
      if (panelRegion?.query !== r.query) return;
      body.innerHTML = `<div class="error"><span class="big">📡</span>Couldn't reach the news wire.<br><small>${esc(e.message)}</small><br><button id="retry">Try again</button></div>`;
      $('retry').onclick = () => openPanel(r);
    });
}

function closePanel() {
  panelRegion = null;
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
}

// ---------- boot ----------
async function main() {
  tickClock();
  setInterval(tickClock, 10_000);
  renderCrumbs([]);

  const data = await loadData();
  await document.fonts?.ready;
  const map = new WorldMap($('map'), data);
  map.onHover(onHover);
  map.onClick(openPanel);
  let interacted = false;
  map.onView((crumbs, k) => {
    renderCrumbs(crumbs);
    if (!interacted && k > 1.3) {
      interacted = true;
      $('hint').classList.add('faded');
    }
  });

  $('zoom-in').onclick = () => map.zoomBy(1.8);
  $('zoom-out').onclick = () => map.zoomBy(1 / 1.8);
  $('zoom-home').onclick = () => { map.reset(); closePanel(); };
  $('panel-close').onclick = closePanel;
  addEventListener('keydown', e => e.key === 'Escape' && closePanel());

  $('loading').classList.add('done');
}

main().catch(err => {
  console.error(err);
  $('loading').innerHTML = `<div class="loading-island">🌧️</div><div>The map got rained on: ${esc(String(err))}</div>`;
});
