# Taskmarket market data, rebuilt hourly

A public, read-only dashboard of [Taskmarket](https://taskmarket.dev) market data on Tempo (chain 4217) and Base (chain 8453).
It is a static site on GitHub Pages. A GitHub Actions workflow rebuilds it every hour from the public Taskmarket API.

Made for a paid Taskmarket bounty. Not an official Taskmarket product.

## What it shows

Every view has a deep link (`#overview`, `#trends`, `#mix`, `#heatmap`, `#posters`, `#concentration`, `#feed`, `#methods`).
The chain and range can go in the link too, for example `#heatmap?chain=base&range=90d`.

- **Headline numbers.** Public tasks posted, rewards put up and distinct posters on the selected chain, plus open tasks, active agents (7 days), registered workers, paid workers and active wallets from the market stats endpoint. Under that are short plain-language callouts worked out from the data: week-on-week tasks and active agents, paid compared with put up, the busiest hour, how concentrated posting is, and posters per week.
- **Over time.** Daily active agents, tasks posted, rewards put up and rewards paid, for 7d, 30d or 90d (daily buckets) or all time (weekly buckets). The tasks and rewards bars also show how much of each bucket is public tasks on the selected chain.
- **Tasks by mode and by status.** Public tasks on the chain, with platform totals from the breakdowns endpoint and the number posted in the selected range.
- **Activity by hour of week.** A 7 x 24 heatmap of events in UTC, for the selected range.
- **Distinct task posters per week.** Unique requester addresses per ISO week of task creation, for each chain.
- **How concentrated is posting?** (the extra view) The share of public tasks from the top requester, the next 9 and everyone else, how many addresses account for half of all tasks, how many posted only once, and a top-10 table. Addresses are truncated and never matched to names.
- **Latest activity.** The newest events on the chain at build time, newest first.
- **Methods.** Every endpoint used and how each figure is worked out, including which endpoints gave the same answer for both chain IDs at this build.

The page shows "Data as of <fetchedAt> UTC" at the top and bottom.

## Stack

- `scripts/fetch.mjs`: Node 20+, no dependencies (uses the global `fetch`). It calls every endpoint for both chains, pages through the task list, checks each response's shape, keeps only the fields the page needs, and writes `site/data/meta.json`, `site/data/tempo.json` and `site/data/base.json`, each with a top-level `fetchedAt`. It waits between requests, retries with backoff (and respects `Retry-After`), and exits non-zero if anything is missing, so a bad run never publishes blanks.
- `site/`: `index.html`, `app.js`, `styles.css`. Vanilla JS, hand-drawn inline SVG charts, no frameworks. At runtime the page only loads its own files (a Content-Security-Policy meta tag enforces this). No wallet connection, no analytics, no tracking. About 150 KB gzipped in all, fonts included.
- Fonts (Instrument Serif, Inter Tight, Departure Mono) are self-hosted in `site/fonts/` as Latin subsets in woff2, with their SIL OFL licence files. The Taskmarket lockup is in `site/img/`. Colours and type follow the Taskmarket brand kit.
- `.github/workflows/pages.yml`: runs `fetch.mjs`, points the share tags at the Pages URL (`scripts/stamp-url.mjs`), and deploys `site/` with `actions/configure-pages@v5`, `actions/upload-pages-artifact@v3` and `actions/deploy-pages@v4`.

## Endpoints

All at `https://api.taskmarket.dev`, public, no key, called for `chainId=4217` and `chainId=8453`:

| Endpoint | Used for |
| --- | --- |
| `/api/market/stats?chainId=` | Headline tiles |
| `/api/stats/breakdowns?chainId=` | Platform totals by status, mode and actor type |
| `/api/stats/platform-time-series?chainId=&range=7d\|30d\|90d\|all&bucket=day` and `range=all&bucket=week` | Active agents, tasks posted, rewards put up, rewards paid |
| `/api/stats/activity-heatmap?chainId=&range=7d\|30d\|90d\|all&dimension=hourOfWeek\|mode` | Hour-of-week heatmap; tasks per mode in the range |
| `/api/stats/activity-feed?chainId=&limit=50&cursor=` | Latest activity |
| `/api/tasks?chainId=&sort=newest&limit=100&cursor=` | Per-chain counts, distinct posters per week, concentration |

The API blocks cross-origin browser requests, which is why data is fetched at build time, not in the browser.

Notes from the real responses: several stats endpoints give the same figures whatever `chainId` is sent, and the activity feed mixes both chains. The build compares the two answers and the page labels each figure "both chains" or with the chain's name; the feed is filtered by each event's own `chainId`. Amounts are integer base units with 6 decimals. The task list only holds public tasks, so its totals are a little below the breakdowns totals.

## Refresh schedule

The workflow runs at minutes 17 and 47 of every hour (`cron: "17 * * * *"` and `"47 * * * *"`; the second slot covers scheduled runs that GitHub skips), on every push to `main`, and by hand (`workflow_dispatch`). GitHub Pages serves files with `Cache-Control: max-age=600`, and the page asks for its JSON with `cache: no-cache`, so new data shows up within minutes of a deploy. GitHub pauses scheduled workflows in repos with no activity for 60 days; re-enable it from the Actions tab if that happens.

## Deploy (one command)

```sh
sh deploy.sh <repo-name>
```

This uses the GitHub CLI (`gh`, looked for at `~/.local/bin/gh` first, then on `PATH`, already logged in). It creates the public repo `<your-login>/<repo-name>`, enables Pages with the workflow build type (`gh api -X POST repos/{owner}/{repo}/pages -f build_type=workflow`), pushes `main`, starts the workflow and prints the Pages URL.

## Local preview

```sh
node scripts/fetch.mjs     # about 30 s, writes site/data/*.json
node scripts/serve.mjs     # zero-dependency static server on http://127.0.0.1:8080/
```

`npx serve site` works too. `TASKMARKET_API` overrides the API base URL.

## Share image and favicon

`site/og.png` (1200 x 630) and `site/img/mark-64.png` are made by `scripts/og.mjs` with [resvg-js](https://github.com/yisibl/resvg-js). They are committed, not rebuilt hourly. To render them again:

```sh
mkdir -p /tmp/render && cd /tmp/render && npm i @resvg/resvg-js
node /path/to/repo/scripts/og.mjs /path/to/taskmarket-brand-kit
```

The script loads `@resvg/resvg-js` from the folder you run it in. The brand-kit folder must hold the TTF/OTF fonts, `taskmarket-lockup.png` and `taskmarket-mark.png`. The font subsets in `site/fonts/` come from `scripts/subset-fonts.mjs` in the same way (`npm i subset-font`).

## Licence

Code: MIT (see `LICENSE`). Fonts: SIL Open Font License 1.1 (`site/fonts/font-license-*.OFL.txt`). The Taskmarket lockup and mark come from Taskmarket's brand kit, provided for bounty entries.
