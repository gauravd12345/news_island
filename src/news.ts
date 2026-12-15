// News provider: GDELT DOC 2.0 API (free, no key, global, updated every 15 min).
// GDELT asks clients to send at most one request every ~5s, so requests go through a
// small queue where the newest hover wins, and results are cached in localStorage.

export interface Article {
  title: string;
  url: string;
  domain: string;
  seen: number; // epoch ms
  image?: string;
  sourceCountry?: string;
}

export interface NewsResult {
  articles: Article[];
  fetchedAt: number;
}

const ENDPOINT = 'https://api.gdeltproject.org/api/v2/doc/doc';
const MIN_GAP_MS = 5200;
const TTL_MS = 15 * 60 * 1000;
const CACHE_PREFIX = 'news-island:v1:';

type Job = {
  query: string;
  resolve: (r: NewsResult) => void;
  reject: (e: Error) => void;
  priority: number;
};

export class NewsService {
  private mem = new Map<string, NewsResult>();
  private inflight = new Map<string, Promise<NewsResult>>();
  private queue: Job[] = [];
  private lastRequest = 0;
  private timer: number | null = null;

  /** Returns cached news synchronously if fresh. */
  peek(query: string): NewsResult | null {
    const hit = this.mem.get(query) ?? this.readStore(query);
    if (hit && Date.now() - hit.fetchedAt < TTL_MS) return hit;
    return null;
  }

  /** Milliseconds until a new request could go out (for "loading" copy). */
  waitEstimate(): number {
    return Math.max(0, this.lastRequest + MIN_GAP_MS - Date.now()) + this.queue.length * MIN_GAP_MS;
  }

  get(query: string, opts: { priority?: number } = {}): Promise<NewsResult> {
    const cached = this.peek(query);
    if (cached) return Promise.resolve(cached);
    const existing = this.inflight.get(query);
    if (existing) return existing;

    const p = new Promise<NewsResult>((resolve, reject) => {
      // Hover requests (priority 0) replace any other queued hover request: newest wins.
      const priority = opts.priority ?? 0;
      if (priority === 0) {
        for (const j of this.queue.filter(j => j.priority === 0)) {
          j.reject(new SupersededError());
          this.inflight.delete(j.query);
        }
        this.queue = this.queue.filter(j => j.priority !== 0);
      }
      this.queue.push({ query, resolve, reject, priority });
      this.queue.sort((a, b) => b.priority - a.priority);
      this.pump();
    });
    this.inflight.set(query, p);
    p.catch(() => {}).finally(() => this.inflight.delete(query));
    return p;
  }

  private pump() {
    if (this.timer !== null || this.queue.length === 0) return;
    const wait = Math.max(0, this.lastRequest + MIN_GAP_MS - Date.now());
    this.timer = window.setTimeout(async () => {
      this.timer = null;
      const job = this.queue.shift();
      if (!job) return;
      this.lastRequest = Date.now();
      try {
        const res = await this.fetchNow(job.query);
        this.mem.set(job.query, res);
        this.writeStore(job.query, res);
        job.resolve(res);
      } catch (e) {
        job.reject(e as Error);
      }
      this.pump();
    }, wait);
  }

  private async fetchNow(query: string): Promise<NewsResult> {
    const params = new URLSearchParams({
      query: `${query} sourcelang:english`,
      mode: 'artlist',
      format: 'json',
      maxrecords: '40',
      timespan: '2d',
      sort: 'hybridrel',
    });
    const resp = await fetch(`${ENDPOINT}?${params}`);
    const text = await resp.text();
    if (!resp.ok) throw new Error(`News service returned ${resp.status}`);
    let data: any;
    try {
      data = text.trim() ? JSON.parse(text) : {};
    } catch {
      // GDELT answers rate-limit and query errors with plain text.
      throw new Error(text.slice(0, 160) || 'Unexpected response from news service');
    }
    const seenTitles = new Set<string>();
    const articles: Article[] = [];
    for (const a of data.articles ?? []) {
      const title = cleanTitle(a.title ?? '');
      const key = title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
      if (!title || seenTitles.has(key)) continue;
      seenTitles.add(key);
      articles.push({
        title,
        url: a.url,
        domain: a.domain,
        seen: parseSeenDate(a.seendate),
        image: a.socialimage || undefined,
        sourceCountry: a.sourcecountry || undefined,
      });
      if (articles.length >= 20) break;
    }
    return { articles, fetchedAt: Date.now() };
  }

  private readStore(query: string): NewsResult | null {
    try {
      const raw = localStorage.getItem(CACHE_PREFIX + query);
      if (!raw) return null;
      const r = JSON.parse(raw) as NewsResult;
      this.mem.set(query, r);
      return r;
    } catch {
      return null;
    }
  }

  private writeStore(query: string, r: NewsResult) {
    try {
      localStorage.setItem(CACHE_PREFIX + query, JSON.stringify(r));
    } catch {
      /* storage full or unavailable: memory cache still works */
    }
  }
}

export class SupersededError extends Error {
  constructor() {
    super('superseded');
  }
}

function parseSeenDate(s: string | undefined): number {
  // Format: 20261215T183000Z
  const m = s?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) return Date.now();
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

function cleanTitle(t: string) {
  return t
    .replace(/\s+/g, ' ')
    .replace(/\s([,.:;!?'])/g, '$1')
    .replace(/\s-\s[^-]{2,40}$/, '') // trailing " - Publisher"
    .trim();
}

export function timeAgo(ms: number) {
  const mins = Math.max(1, Math.round((Date.now() - ms) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
