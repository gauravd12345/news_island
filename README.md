# 🏝️ News Island

A cozy, Animal Crossing–style world map that works as a news reader. Hover over any place to see what's happening there right now.

- **Zoomed out:** hover a country to see its top headlines, and click it to open the full list.
- **Zoom in on the US:** states appear, and hovering one gives you that state's news.
- **Zoom further:** city pins pop up (more appear the closer you get). Hover a city to get its local news.

![screenshot](docs/screenshot.png)

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
```

## How it works

| Piece | File | Notes |
| --- | --- | --- |
| Map renderer | `src/map.ts` | Canvas + `d3-geo` (Equal Earth projection) + `d3-zoom`. The land layer is cached offscreen and only redrawn on pan or zoom. Waves, clouds, hover lift and pins animate every frame. |
| Hit testing | `src/map.ts` | `isPointInPath` on precomputed `Path2D`s with a bounding-box prefilter. Priority is city pin, then US state (at zoom ≥ 2.2), then country. |
| Level of detail | `src/map.ts` | 110m countries when zoomed out and 50m when zoomed in. States fade in at 2.2×. Cities appear from 2.5×, and the minimum population drops as you zoom. Labels use greedy collision avoidance. |
| News | `src/news.ts` | [GDELT DOC 2.0 API](https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/): free, no key, global, last 48h. Requests are throttled to 1 per ~5s, as GDELT asks. When you hover quickly, the newest hover replaces any queued one, and clicks get priority. Results are cached in `localStorage` for 15 minutes. |
| Search terms | `src/names.ts` | Cleans up abbreviated map names ("Dem. Rep. Congo") and handles ambiguous places (Georgia the country vs. the state, Washington state vs. D.C.). |
| Data | `public/data/` | `world-atlas`, `us-atlas`, and `cities.json` built from GeoNames via `npm run build:cities`. |

## Deploying

`.github/workflows/deploy.yml` builds the site and publishes it to GitHub Pages on every push to `main`. To turn it on, go to **Settings → Pages → Source → GitHub Actions**.

## Roadmap

- [ ] **Backend cache** (Cloudflare Worker or Vercel function): pre-fetch headlines for every country and US state on a cron, so hovers are instant and never hit GDELT's rate limit.
- [ ] **"Hot spots" heat layer**: glow on regions with the most coverage in the last few hours.
- [ ] Admin-1 regions (provinces and states) for countries beyond the US.
- [ ] Search box ("fly to Tokyo").
- [ ] Topic filters (politics, tech, sports, weather).
- [ ] Day and night tint that follows the real sun terminator.
