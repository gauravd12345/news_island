import { geoEqualEarth, geoPath, geoGraticule10, type GeoProjection } from 'd3-geo';
import { zoom as d3zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import { select } from 'd3-selection';
import 'd3-transition';
import type { Feature, Geometry } from 'geojson';
import { cityQuery, countryDisplayName, countryQuery, stateQuery, US_STATES } from './names';

export type RegionKind = 'country' | 'state' | 'city';

export interface Region {
  kind: RegionKind;
  key: string;
  name: string;
  query: string;
  /** Breadcrumb, outermost first, e.g. ["United States", "California"] */
  parents: string[];
}

interface Shape {
  key: string;
  name: string;
  path: Path2D;
  bounds: [[number, number], [number, number]]; // projected (world) coords
  labelAt: [number, number];
  labelWidth: number; // projected width of largest polygon
  focusBounds: [[number, number], [number, number]]; // bounds of largest polygon (for click-to-zoom)
  tint: string;
}

export interface City {
  name: string;
  country: string;
  admin: string;
  pop: number;
  lon: number;
  lat: number;
  x: number; // projected
  y: number;
}

export interface MapData {
  countries110: Feature<Geometry, { name: string }>[];
  countries50: Feature<Geometry, { name: string }>[];
  states: Feature<Geometry, { name: string }>[];
  cities: [string, string, string, number, number, number][];
}

// Zoom thresholds (relative to the "whole world fits" zoom).
export const STATE_ZOOM = 2.2;
const HI_RES_ZOOM = 1.8;
const CITY_ZOOM = 2.5;
const MAX_ZOOM = 60;

const LAND_TINTS = ['#a6d98b', '#9fd286', '#b2df92', '#97cc7f', '#addc8e', '#a2d58f'];
const STATE_TINTS = ['#b4e09a', '#a9db92', '#bde5a2', '#a3d48c'];
const C = {
  oceanTop: '#86d4e6',
  oceanBottom: '#6cc3dc',
  wave: 'rgba(255,255,255,0.55)',
  sand: '#f6e7b9',
  cliff: '#7fb36c',
  border: 'rgba(255,255,255,0.85)',
  hover: '#fff1a8',
  ink: '#6b5536',
  halo: 'rgba(255,250,235,0.95)',
};

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h);
}

type HoverHandler = (r: Region | null, at: { x: number; y: number }) => void;

export class WorldMap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private land = document.createElement('canvas');
  private landCtx: CanvasRenderingContext2D;
  private hitCtx = document.createElement('canvas').getContext('2d')!;
  private dpr = Math.min(window.devicePixelRatio || 1, 2);
  private W = 0;
  private H = 0;
  private projection: GeoProjection = geoEqualEarth();
  private baseK = 1;
  private t: ZoomTransform = zoomIdentity;
  private zoomer!: ZoomBehavior<HTMLCanvasElement, unknown>;

  private countries110: Shape[] = [];
  private countries50: Shape[] = [];
  private states: Shape[] = [];
  private usShape?: Shape;
  private cities: City[] = [];
  private sphere?: Path2D;
  private graticule?: Path2D;

  private landDirty = true;
  private hovered: Region | null = null;
  private hoverShape: Shape | null = null;
  private hoverCity: City | null = null;
  private hoverStart = 0;
  private visibleCities: City[] = [];
  private mouse: { x: number; y: number } | null = null;
  private onHoverCb: HoverHandler = () => {};
  private onClickCb: (r: Region) => void = () => {};
  private onViewCb: (crumbs: string[], k: number) => void = () => {};
  private clouds = Array.from({ length: 7 }, (_, i) => ({
    x: Math.random(),
    y: 0.08 + (i / 7) * 0.85,
    s: 0.6 + Math.random() * 0.8,
    v: 0.004 + Math.random() * 0.006,
  }));

  constructor(container: HTMLElement, private data: MapData) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'map-canvas';
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.landCtx = this.land.getContext('2d')!;

    this.zoomer = d3zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([1, MAX_ZOOM])
      .on('zoom', e => {
        this.t = e.transform;
        this.landDirty = true;
        this.emitView();
        if (this.mouse) this.updateHover(this.mouse.x, this.mouse.y);
      });
    select(this.canvas).call(this.zoomer).on('dblclick.zoom', null);

    this.canvas.addEventListener('pointermove', e => {
      this.mouse = { x: e.offsetX, y: e.offsetY };
      this.updateHover(e.offsetX, e.offsetY);
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.mouse = null;
      this.setHover(null, null, null, { x: 0, y: 0 });
    });
    let down: { x: number; y: number } | null = null;
    this.canvas.addEventListener('pointerdown', e => (down = { x: e.offsetX, y: e.offsetY }));
    this.canvas.addEventListener('click', e => {
      if (down && Math.hypot(e.offsetX - down.x, e.offsetY - down.y) > 5) return; // was a drag
      this.updateHover(e.offsetX, e.offsetY);
      if (!this.hovered) return;
      this.onClickCb(this.hovered);
      if (this.hoverShape && this.hovered.kind !== 'city') this.zoomToShape(this.hoverShape);
    });

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    requestAnimationFrame(this.frame);
  }

  onHover(cb: HoverHandler) { this.onHoverCb = cb; }
  onClick(cb: (r: Region) => void) { this.onClickCb = cb; }
  onView(cb: (crumbs: string[], k: number) => void) { this.onViewCb = cb; this.emitView(); }

  /** Relative zoom: 1 = whole world fits the screen. */
  get k() { return this.t.k; }

  zoomBy(f: number) {
    select(this.canvas).transition().duration(450).call(this.zoomer.scaleBy, f);
  }

  reset() {
    select(this.canvas).transition().duration(900).call(this.zoomer.transform, zoomIdentity);
  }

  zoomToRegionKey(kind: RegionKind, key: string) {
    const list = kind === 'state' ? this.states : this.countries50;
    const s = list.find(x => x.key === key);
    if (s) this.zoomToShape(s);
  }

  // ---------- setup ----------

  private resize() {
    const r = this.canvas.parentElement!.getBoundingClientRect();
    this.W = Math.max(320, r.width);
    this.H = Math.max(320, r.height);
    for (const c of [this.canvas, this.land]) {
      c.width = Math.round(this.W * this.dpr);
      c.height = Math.round(this.H * this.dpr);
    }
    this.canvas.style.width = `${this.W}px`;
    this.canvas.style.height = `${this.H}px`;

    const pad = Math.min(this.W, this.H) * 0.04;
    this.projection = geoEqualEarth().fitExtent(
      [[pad, pad + 40], [this.W - pad, this.H - pad]],
      { type: 'Sphere' },
    );
    this.baseK = 1;
    this.build();
    this.zoomer
      .extent([[0, 0], [this.W, this.H]])
      .translateExtent([[-this.W * 0.25, -this.H * 0.25], [this.W * 1.25, this.H * 1.25]]);
    this.landDirty = true;
    this.emitView();
  }

  private build() {
    const path = geoPath(this.projection);
    const toShape = (f: Feature<Geometry, { name: string }>, key: string, name: string, tints: string[]): Shape => {
      // Label at the largest polygon so e.g. France's label isn't pulled toward French Guiana.
      let labelFeature: any = f;
      if (f.geometry?.type === 'MultiPolygon') {
        let best = -1;
        for (const coords of f.geometry.coordinates) {
          const poly = { type: 'Polygon', coordinates: coords } as any;
          const a = path.area(poly);
          if (a > best) { best = a; labelFeature = poly; }
        }
      }
      const lb = path.bounds(labelFeature);
      return {
        key, name,
        path: new Path2D(path(f) ?? ''),
        bounds: path.bounds(f),
        labelAt: path.centroid(labelFeature),
        labelWidth: lb[1][0] - lb[0][0],
        focusBounds: lb,
        tint: tints[hash(key) % tints.length],
      };
    };
    const mkCountry = (f: Feature<Geometry, { name: string }>) => {
      const name = countryDisplayName(f.properties.name);
      return toShape(f, name, name, LAND_TINTS);
    };
    this.countries110 = this.data.countries110.filter(f => f.properties.name !== 'Antarctica').map(mkCountry);
    this.countries50 = this.data.countries50.filter(f => f.properties.name !== 'Antarctica').map(mkCountry);
    this.states = this.data.states.map(f => toShape(f, f.properties.name, f.properties.name, STATE_TINTS));
    this.usShape = this.countries50.find(s => s.key === 'United States');
    this.sphere = new Path2D(path({ type: 'Sphere' }) ?? '');
    this.graticule = new Path2D(path(geoGraticule10()) ?? '');
    this.cities = this.data.cities.map(([name, country, admin, pop, lon, lat]) => {
      const [x, y] = this.projection([lon, lat]) ?? [0, 0];
      return { name, country, admin, pop, lon, lat, x, y };
    });
  }

  // ---------- hover / hit testing ----------

  private inShape(s: Shape, wx: number, wy: number) {
    const [[x0, y0], [x1, y1]] = s.bounds;
    if (wx < x0 || wx > x1 || wy < y0 || wy > y1) return false;
    return this.hitCtx.isPointInPath(s.path, wx, wy);
  }

  private countryAt(wx: number, wy: number) {
    const list = this.k < HI_RES_ZOOM ? this.countries110 : this.countries50;
    return list.find(s => this.inShape(s, wx, wy)) ?? this.countries50.find(s => this.inShape(s, wx, wy)) ?? null;
  }

  private stateAt(wx: number, wy: number) {
    return this.states.find(s => this.inShape(s, wx, wy)) ?? null;
  }

  private updateHover(sx: number, sy: number) {
    const [wx, wy] = this.t.invert([sx, sy]);

    // 1. City pins (screen-space radius).
    if (this.k >= CITY_ZOOM) {
      let best: City | null = null;
      let bestD = 14;
      for (const c of this.visibleCities) {
        const d = Math.hypot(this.t.applyX(c.x) - sx, this.t.applyY(c.y) - sy);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (best) {
        this.setHover(this.cityRegion(best), null, best, { x: sx, y: sy });
        return;
      }
    }

    // 2. US states when zoomed in.
    if (this.k >= STATE_ZOOM) {
      const st = this.stateAt(wx, wy);
      if (st) {
        this.setHover(
          { kind: 'state', key: st.key, name: st.name, query: stateQuery(st.name), parents: ['United States'] },
          st, null, { x: sx, y: sy },
        );
        return;
      }
    }

    // 3. Countries.
    const c = this.countryAt(wx, wy);
    if (c) {
      this.setHover({ kind: 'country', key: c.key, name: c.name, query: countryQuery(c.name), parents: [] }, c, null, { x: sx, y: sy });
    } else {
      this.setHover(null, null, null, { x: sx, y: sy });
    }
  }

  private cityRegion(c: City): Region {
    const parents: string[] = [];
    const country = this.countryAt(c.x, c.y);
    if (c.country === 'US') {
      parents.push('United States');
      if (US_STATES[c.admin]) parents.push(US_STATES[c.admin]);
    } else if (country) {
      parents.push(country.name);
    }
    return {
      kind: 'city',
      key: `${c.name}|${c.country}|${c.admin}`,
      name: c.name,
      query: cityQuery(c.name, c.country, c.admin, c.pop, country?.name),
      parents,
    };
  }

  private setHover(r: Region | null, shape: Shape | null, city: City | null, at: { x: number; y: number }) {
    const changed = r?.key !== this.hovered?.key || r?.kind !== this.hovered?.kind;
    this.hovered = r;
    this.hoverShape = shape;
    this.hoverCity = city;
    if (changed) this.hoverStart = performance.now();
    this.canvas.style.cursor = r ? 'pointer' : 'grab';
    this.onHoverCb(r, at);
  }

  private zoomToShape(s: Shape) {
    // Use the main landmass so e.g. the US zooms to the lower 48, not Alaska + Aleutians.
    const [[x0, y0], [x1, y1]] = s.focusBounds;
    const w = x1 - x0, h = y1 - y0;
    // Countries that wrap the globe (Russia, Fiji) or are huge: cap the zoom sensibly.
    let k = Math.min(MAX_ZOOM, 0.75 / Math.max(w / (this.W > 900 ? this.W - 440 : this.W), h / this.H));
    k = Math.max(k, this.k < STATE_ZOOM ? STATE_ZOOM + 0.3 : this.k);
    k = Math.min(k, 40);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    // Leave room for the news panel on wide screens so the region isn't hidden behind it.
    const focusX = this.W > 900 ? (this.W - 440) / 2 : this.W / 2;
    const target = zoomIdentity.translate(focusX, this.H / 2).scale(k).translate(-cx, -cy);
    select(this.canvas).transition().duration(900).call(this.zoomer.transform, target);
  }

  private emitView() {
    // Breadcrumb from what's under the viewport center.
    const [wx, wy] = this.t.invert([this.W / 2, this.H / 2]);
    const crumbs: string[] = [];
    if (this.k >= 1.6) {
      const c = this.countryAt(wx, wy);
      if (c) {
        crumbs.push(c.name);
        if (c.key === 'United States' && this.k >= STATE_ZOOM) {
          const st = this.stateAt(wx, wy);
          if (st) crumbs.push(st.name);
        }
      }
    }
    this.onViewCb(crumbs, this.k);
  }

  // ---------- rendering ----------

  private frame = (now: number) => {
    if (this.landDirty) {
      this.drawLand();
      this.landDirty = false;
    }
    const ctx = this.ctx;
    const { W, H, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Ocean
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, C.oceanTop);
    g.addColorStop(1, C.oceanBottom);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    this.drawWaves(now);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.land, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.drawHover(now);
    this.drawCities(now);
    this.drawLabels();
    if (this.k < 2.2) this.drawClouds(now);

    requestAnimationFrame(this.frame);
  };

  private drawWaves(now: number) {
    const ctx = this.ctx;
    const s = 54;
    const ox = ((this.t.x % s) + s) % s;
    const oy = ((this.t.y % s) + s) % s;
    ctx.strokeStyle = C.wave;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let row = -1; row * s < this.H + s; row++) {
      for (let col = -1; col * s < this.W + s; col++) {
        const stagger = row % 2 ? s / 2 : 0;
        const phase = (row * 7 + col * 3) % 11;
        const bob = Math.sin(now / 900 + phase) * 2.5;
        const x = col * s + ox + stagger + Math.cos(now / 1400 + phase) * 2;
        const y = row * s + oy + bob;
        // a tiny "︶︶" wave mark
        ctx.moveTo(x - 7, y);
        ctx.quadraticCurveTo(x - 3.5, y + 4, x, y);
        ctx.quadraticCurveTo(x + 3.5, y + 4, x + 7, y);
      }
    }
    ctx.stroke();
  }

  private drawLand() {
    const ctx = this.landCtx;
    const { dpr, t } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.land.width, this.land.height);
    ctx.setTransform(dpr * t.k, 0, 0, dpr * t.k, dpr * t.x, dpr * t.y);
    const px = 1 / t.k; // one screen pixel in world units
    const shapes = this.k < HI_RES_ZOOM ? this.countries110 : this.countries50;

    // Faint lat/long grid on the sea, like a treasure map.
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1 * px;
    ctx.setLineDash([3 * px, 5 * px]);
    ctx.stroke(this.graticule!);
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 2 * px;
    ctx.stroke(this.sphere!);

    // Cliff shadow: land shifted down a few pixels.
    const cliff = Math.min(6, 3 + this.k * 0.4) * px;
    ctx.save();
    ctx.translate(0, cliff);
    ctx.fillStyle = C.cliff;
    for (const s of shapes) ctx.fill(s.path);
    ctx.restore();

    // Sandy beach ring.
    ctx.strokeStyle = C.sand;
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.min(7, 3 + this.k * 0.25) * px;
    for (const s of shapes) ctx.stroke(s.path);

    // Grass.
    for (const s of shapes) {
      ctx.fillStyle = s.tint;
      ctx.fill(s.path);
    }

    // States inside the US.
    if (this.k >= STATE_ZOOM) {
      const a = Math.min(1, (this.k - STATE_ZOOM) / 0.6);
      ctx.globalAlpha = a;
      for (const s of this.states) {
        ctx.fillStyle = s.tint;
        ctx.fill(s.path);
      }
      ctx.strokeStyle = C.border;
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([5 * px, 4 * px]);
      for (const s of this.states) ctx.stroke(s.path);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // Country borders: dotted white "fence" lines.
    ctx.strokeStyle = C.border;
    ctx.lineWidth = 1.6 * px;
    ctx.setLineDash([1 * px, 4.5 * px]);
    ctx.lineCap = 'round';
    for (const s of shapes) ctx.stroke(s.path);
    ctx.setLineDash([]);
  }

  private drawHover(now: number) {
    const s = this.hoverShape;
    if (!s) return;
    const ctx = this.ctx;
    const t = this.t;
    const px = 1 / t.k;
    const pulse = 0.5 + 0.5 * Math.sin((now - this.hoverStart) / 260);
    const rise = Math.min(1, (now - this.hoverStart) / 160);
    ctx.save();
    ctx.translate(t.x, t.y);
    ctx.scale(t.k, t.k);
    ctx.translate(0, -3 * rise * px); // the island "lifts" when hovered
    ctx.fillStyle = C.hover;
    ctx.globalAlpha = 0.85;
    ctx.fill(s.path);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = (3 + pulse * 1.5) * px;
    ctx.lineJoin = 'round';
    ctx.stroke(s.path);
    ctx.restore();
  }

  private minCityPop() {
    return Math.max(75_000, 3_000_000 / Math.pow(this.k / CITY_ZOOM, 1.6));
  }

  private drawCities(now: number) {
    this.visibleCities = [];
    if (this.k < CITY_ZOOM) return;
    const ctx = this.ctx;
    const minPop = this.minCityPop();
    const placed: [number, number, number, number][] = [];
    const fade = Math.min(1, (this.k - CITY_ZOOM) / 0.5);
    ctx.font = '800 12px Nunito, system-ui, sans-serif';
    ctx.textBaseline = 'middle';

    for (const c of this.cities) {
      if (c.pop < minPop) continue; // cities are sorted by population
      const x = this.t.applyX(c.x), y = this.t.applyY(c.y);
      if (x < -20 || y < -20 || x > this.W + 20 || y > this.H + 20) continue;
      const tw = ctx.measureText(c.name).width;
      const box: [number, number, number, number] = [x - 8, y - 10, x + 14 + tw, y + 10];
      if (placed.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      placed.push(box);
      this.visibleCities.push(c);
    }

    ctx.globalAlpha = fade;
    for (const c of this.visibleCities) {
      const hovered = c === this.hoverCity;
      const x = this.t.applyX(c.x);
      let y = this.t.applyY(c.y);
      if (hovered) y -= 4 + Math.abs(Math.sin((now - this.hoverStart) / 180)) * 5;
      const r = hovered ? 7 : c.pop > 5e6 ? 5.5 : 4.5;
      ctx.fillStyle = 'rgba(80,60,30,0.25)';
      ctx.beginPath();
      ctx.ellipse(x, this.t.applyY(c.y) + 3, r, r * 0.45, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hovered ? '#ff8a65' : '#f4a259';
      ctx.strokeStyle = '#fffaf0';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.lineWidth = 4;
      ctx.strokeStyle = C.halo;
      ctx.fillStyle = C.ink;
      ctx.lineJoin = 'round';
      ctx.strokeText(c.name, x + r + 5, y);
      ctx.fillText(c.name, x + r + 5, y);
    }
    ctx.globalAlpha = 1;
  }

  private drawLabels() {
    const ctx = this.ctx;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const placed: [number, number, number, number][] = [];
    const drawSet = (shapes: Shape[], minW: number, size: number, alpha: number) => {
      if (alpha <= 0) return;
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${size}px Nunito, system-ui, sans-serif`;
      for (const s of shapes) {
        const w = s.labelWidth * this.t.k;
        if (w < minW) continue;
        const [lx, ly] = s.labelAt;
        const x = this.t.applyX(lx), y = this.t.applyY(ly);
        if (x < -50 || y < -20 || x > this.W + 50 || y > this.H + 20) continue;
        const tw = ctx.measureText(s.name).width;
        if (tw > w * 1.1) continue;
        const box: [number, number, number, number] = [x - tw / 2 - 3, y - size / 2 - 2, x + tw / 2 + 3, y + size / 2 + 2];
        if (placed.some(b => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
        placed.push(box);
        ctx.lineWidth = 4;
        ctx.strokeStyle = C.halo;
        ctx.strokeText(s.name, x, y);
        ctx.fillStyle = C.ink;
        ctx.fillText(s.name, x, y);
      }
    };
    const countryAlpha = this.k < CITY_ZOOM ? 0.9 : Math.max(0, 0.9 - (this.k - CITY_ZOOM) * 0.5);
    const shapes = this.k < HI_RES_ZOOM ? this.countries110 : this.countries50;
    drawSet(
      shapes.filter(s => !(this.k >= STATE_ZOOM && s.key === 'United States')),
      70, 13, countryAlpha,
    );
    if (this.k >= STATE_ZOOM && this.k < 9) drawSet(this.states, 55, 11, 0.75);
    ctx.globalAlpha = 1;
    ctx.textAlign = 'start';
  }

  private drawClouds(now: number) {
    const ctx = this.ctx;
    const alpha = 0.7 * Math.max(0, 1 - (this.k - 1) / 1.2);
    if (alpha <= 0.02) return;
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    for (const c of this.clouds) {
      const x = (((c.x + (now / 1000) * c.v) % 1.2) - 0.1) * this.W + this.t.x * 0.15;
      const y = c.y * this.H + this.t.y * 0.15;
      const s = 18 * c.s;
      ctx.beginPath();
      ctx.arc(x, y, s, 0, Math.PI * 2);
      ctx.arc(x + s * 1.1, y - s * 0.4, s * 1.2, 0, Math.PI * 2);
      ctx.arc(x + s * 2.3, y, s * 0.9, 0, Math.PI * 2);
      ctx.rect(x, y - s * 0.2, s * 2.3, s * 1.1 - s * 0.2 + s * 0.1);
      ctx.fill();
    }
  }
}
