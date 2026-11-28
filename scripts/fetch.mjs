#!/usr/bin/env node
// Fetches public Taskmarket market data for Tempo and Base and writes site/data/*.json.
// Node 20+, zero dependencies (uses the global fetch). Every API response is treated as
// untrusted data: shapes are validated, only the fields the dashboard needs are kept,
// and the build fails (non-zero exit) instead of publishing blanks.

import { mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = (process.env.TASKMARKET_API || 'https://api.taskmarket.dev').replace(/\/+$/, '');
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'site', 'data');
const CHAINS = [
  { id: 4217, key: 'tempo', name: 'Tempo', token: 'OUSD' },
  { id: 8453, key: 'base', name: 'Base', token: 'USDC' },
];
const RANGES = ['7d', '30d', '90d', 'all'];
const FEED_KEEP = 60; // feed events kept per chain
const FEED_MAX_PAGES = 30; // 50 events per page (API maximum)
const TASK_PAGE = 100;
const TASK_MAX_PAGES = 400;
const GAP_MS = 120; // pause between requests, to be polite
const UA = 'taskmarket-public-dashboard-build (read-only, hourly)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let requestCount = 0;

async function getJSON(path, params = {}) {
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  let lastErr;
  for (let attempt = 1; attempt <= 5; attempt++) {
    await sleep(GAP_MS);
    requestCount++;
    try {
      const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': UA }, signal: AbortSignal.timeout(30000) });
      if (res.ok) return await res.json();
      lastErr = new Error(`HTTP ${res.status} for ${url.pathname}${url.search}`);
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) throw Object.assign(lastErr, { fatal: true });
      const ra = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) * 1000 : 1000 * 2 ** attempt);
    } catch (err) {
      if (err.fatal) throw err;
      lastErr = err;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw new Error(`Giving up on ${url.pathname}${url.search}: ${lastErr?.message}`);
}

// ---------- validation helpers ----------
function fail(msg) { throw new Error('Data check failed: ' + msg); }
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isUnits = (v) => typeof v === 'string' && /^\d+$/.test(v); // integer base units (6 decimals)
const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
const isIso = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const clip = (s, n) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n) : null);

function checkStats(j, where) {
  const keys = ['registeredWorkers', 'activeWorkers7d', 'activeAgents7d', 'openTasks', 'paidWorkers', 'activeWallets'];
  if (!j || typeof j !== 'object') fail(where + ' not an object');
  const out = {};
  for (const k of keys) { if (!isNum(j[k])) fail(`${where}.${k} missing`); out[k] = j[k]; }
  return out;
}

function checkBreakdowns(j, where) {
  const pick = (arr, key) => {
    if (!Array.isArray(arr) || !arr.length) fail(`${where}.${key} empty`);
    return arr.map((r) => {
      if (typeof r?.[key] !== 'string' || !isNum(r.count)) fail(`${where}.${key} row malformed`);
      return { [key]: clip(r[key], 40), count: r.count };
    }).sort((a, b) => b.count - a.count);
  };
  return { status: pick(j?.status, 'status'), mode: pick(j?.mode, 'mode'), actorType: pick(j?.actorType, 'actorType') };
}

function checkSeries(j, where) {
  if (!Array.isArray(j) || !j.length) fail(where + ' empty');
  return j.map((r) => {
    if (!isDay(r?.bucket)) fail(where + ' bad bucket');
    for (const k of ['tasksCreated', 'completedTasks', 'newAgents', 'activeAgents', 'settlements', 'ratings']) if (!isNum(r[k])) fail(`${where}.${k}`);
    for (const k of ['rewardVolume', 'paidVolume']) if (!isUnits(r[k])) fail(`${where}.${k}`);
    return { bucket: r.bucket, tasksCreated: r.tasksCreated, rewardVolume: r.rewardVolume, paidVolume: r.paidVolume, activeAgents: r.activeAgents, newAgents: r.newAgents, completedTasks: r.completedTasks, settlements: r.settlements, ratings: r.ratings };
  });
}

function checkHeatmap(j, where) {
  if (!Array.isArray(j?.rowKeys) || !Array.isArray(j?.colKeys) || !Array.isArray(j?.cells)) fail(where + ' malformed');
  if (!j.rowKeys.length || !j.colKeys.length) fail(where + ' has no rows/cols');
  const rows = j.rowKeys.map((k) => clip(String(k), 40));
  const cols = j.colKeys.map((k) => clip(String(k), 40));
  const cells = j.cells.map((c) => {
    if (!isNum(c?.count)) fail(where + ' cell count');
    return { row: clip(String(c.row), 40), col: clip(String(c.col), 40), count: c.count, volume: isUnits(c.volume) ? c.volume : '0' };
  });
  return { rowKeys: rows, colKeys: cols, cells, maxCount: isNum(j.maxCount) ? j.maxCount : Math.max(0, ...cells.map((c) => c.count)) };
}

function cleanFeedItem(it) {
  if (typeof it?.type !== 'string' || !isIso(it.timestamp) || !isNum(it.chainId)) return null;
  return {
    type: clip(it.type, 40),
    timestamp: it.timestamp,
    chainId: it.chainId,
    taskId: typeof it.taskId === 'string' && /^0x[0-9a-fA-F]{64}$/.test(it.taskId) ? it.taskId : null,
    taskTitle: clip(it.taskTitle, 90),
    actor: isAddr(it.actor) ? it.actor : null,
    actorType: it.actorType === 'agent' || it.actorType === 'human' ? it.actorType : null,
    amount: isUnits(it.amount) ? it.amount : null,
    rating: isNum(it.rating) ? it.rating : null,
  };
}

// ---------- ISO week ----------
function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dow = d.getUTCDay() || 7; // Mon=1..Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dow); // Thursday of this week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (dow - 1)));
  return { key: `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`, start: monday.toISOString().slice(0, 10) };
}

// ---------- per-chain fetching ----------
async function fetchTasks(chain) {
  const byId = new Map();
  let cursor = null, pages = 0, wrongChain = 0;
  for (;;) {
    const j = await getJSON('/api/tasks', { chainId: chain.id, sort: 'newest', limit: TASK_PAGE, cursor });
    if (!Array.isArray(j?.tasks)) fail(`/api/tasks page ${pages} for ${chain.name} has no tasks array`);
    pages++;
    for (const t of j.tasks) {
      if (t?.chainId !== chain.id) { wrongChain++; continue; }
      if (typeof t.id !== 'string' || !isAddr(t.requester) || !isIso(t.createdAt)) continue;
      byId.set(t.id, {
        requester: t.requester.toLowerCase(),
        createdAt: t.createdAt,
        reward: isUnits(t.reward) ? t.reward : '0',
        status: clip(t.status, 40) || 'unknown',
        mode: clip(t.mode, 40) || 'unknown',
      });
    }
    if (!j.hasMore || !j.nextCursor || !j.tasks.length) break;
    if (j.nextCursor === cursor) fail('/api/tasks cursor did not advance');
    if (pages >= TASK_MAX_PAGES) fail('/api/tasks paging exceeded ' + TASK_MAX_PAGES + ' pages');
    cursor = j.nextCursor;
  }
  if (!byId.size) fail(`no tasks for ${chain.name}`);
  return { tasks: [...byId.values()], pages, wrongChain };
}

function deriveFromTasks(tasks) {
  const units = (s) => BigInt(s);
  const sorted = tasks.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const weeks = new Map(), days = new Map(), req = new Map();
  const statusCounts = {}, modeCounts = {};
  let rewardTotal = 0n;
  for (const t of sorted) {
    const d = new Date(t.createdAt);
    const w = isoWeek(d);
    if (!weeks.has(w.key)) weeks.set(w.key, { week: w.key, weekStart: w.start, tasks: 0, posters: new Set(), reward: 0n });
    const W = weeks.get(w.key); W.tasks++; W.posters.add(t.requester); W.reward += units(t.reward);
    const day = t.createdAt.slice(0, 10);
    if (!days.has(day)) days.set(day, { day, tasks: 0, reward: 0n });
    const D = days.get(day); D.tasks++; D.reward += units(t.reward);
    if (!req.has(t.requester)) req.set(t.requester, { address: t.requester, tasks: 0, reward: 0n });
    const R = req.get(t.requester); R.tasks++; R.reward += units(t.reward);
    statusCounts[t.status] = (statusCounts[t.status] || 0) + 1;
    modeCounts[t.mode] = (modeCounts[t.mode] || 0) + 1;
    rewardTotal += units(t.reward);
  }
  // fill empty ISO weeks so the chart has no silent gaps
  const perWeek = [];
  if (sorted.length) {
    let cur = new Date(isoWeek(new Date(sorted[0].createdAt)).start + 'T00:00:00Z');
    const last = new Date(isoWeek(new Date(sorted.at(-1).createdAt)).start + 'T00:00:00Z');
    while (cur <= last) {
      const w = isoWeek(cur);
      const W = weeks.get(w.key);
      perWeek.push({ week: w.key, weekStart: w.start, tasks: W ? W.tasks : 0, posters: W ? W.posters.size : 0, reward: (W ? W.reward : 0n).toString() });
      cur = new Date(cur.getTime() + 7 * 86400000);
    }
  }
  const perDay = [...days.values()].map((d) => ({ day: d.day, tasks: d.tasks, reward: d.reward.toString() }));
  const ranked = [...req.values()].sort((a, b) => b.tasks - a.tasks || a.address.localeCompare(b.address));
  const total = sorted.length;
  const topN = (n) => ranked.slice(0, n).reduce((s, r) => s + r.tasks, 0);
  // how many requesters account for half of all tasks
  let acc = 0, half = 0;
  for (const r of ranked) { acc += r.tasks; half++; if (acc * 2 >= total) break; }
  const oneTask = ranked.filter((r) => r.tasks === 1).length;
  return {
    total,
    rewardTotal: rewardTotal.toString(),
    firstTaskAt: sorted[0]?.createdAt ?? null,
    lastTaskAt: sorted.at(-1)?.createdAt ?? null,
    statusCounts: Object.entries(statusCounts).map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    modeCounts: Object.entries(modeCounts).map(([mode, count]) => ({ mode, count })).sort((a, b) => b.count - a.count),
    perWeek,
    perDay,
    requesters: {
      distinct: ranked.length,
      top1Tasks: topN(1),
      top10Tasks: topN(10),
      halfOfTasksFrom: half,
      singleTaskRequesters: oneTask,
      top: ranked.slice(0, 10).map((r) => ({ address: r.address, tasks: r.tasks, reward: r.reward.toString() })),
    },
  };
}

async function fetchFeed(chain) {
  const keep = [];
  const seenChains = new Set();
  let cursor = null, pages = 0, scanned = 0;
  while (pages < FEED_MAX_PAGES && keep.length < FEED_KEEP) {
    const j = await getJSON('/api/stats/activity-feed', { chainId: chain.id, limit: 50, cursor });
    if (!Array.isArray(j?.items)) fail('/api/stats/activity-feed has no items array');
    pages++;
    for (const raw of j.items) {
      const it = cleanFeedItem(raw);
      if (!it) continue;
      scanned++;
      seenChains.add(it.chainId);
      if (it.chainId === chain.id && keep.length < FEED_KEEP) keep.push(it);
    }
    if (!j.nextCursor || !j.items.length || j.nextCursor === cursor) break;
    cursor = j.nextCursor;
  }
  if (!keep.length) fail(`activity feed had no events for ${chain.name} in ${scanned} scanned`);
  keep.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return { items: keep, scanned, pages, mixedChains: [...seenChains].some((c) => c !== chain.id) };
}

async function fetchChain(chain) {
  const t0 = Date.now();
  const stats = checkStats(await getJSON('/api/market/stats', { chainId: chain.id }), 'market/stats');
  const breakdowns = checkBreakdowns(await getJSON('/api/stats/breakdowns', { chainId: chain.id }), 'stats/breakdowns');
  const series = {};
  for (const range of RANGES) {
    series[range] = checkSeries(await getJSON('/api/stats/platform-time-series', { chainId: chain.id, range, bucket: 'day' }), `time-series ${range}/day`);
  }
  series.allWeek = checkSeries(await getJSON('/api/stats/platform-time-series', { chainId: chain.id, range: 'all', bucket: 'week' }), 'time-series all/week');
  const heatmap = { hourOfWeek: {}, mode: {} };
  for (const dimension of ['hourOfWeek', 'mode']) {
    for (const range of RANGES) {
      heatmap[dimension][range] = checkHeatmap(await getJSON('/api/stats/activity-heatmap', { chainId: chain.id, range, dimension }), `heatmap ${dimension}/${range}`);
    }
  }
  for (const range of RANGES) {
    const h = heatmap.hourOfWeek[range];
    if (h.rowKeys.length !== 7 || h.colKeys.length !== 24) fail(`hourOfWeek ${range} is not 7x24`);
  }
  const feed = await fetchFeed(chain);
  const { tasks, pages, wrongChain } = await fetchTasks(chain);
  const derived = deriveFromTasks(tasks);
  console.log(`  ${chain.name}: ${derived.total} tasks over ${pages} pages, ${derived.requesters.distinct} requesters, feed ${feed.items.length}/${feed.scanned} events, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return { stats, breakdowns, series, heatmap, feed, tasks: derived, taskPages: pages, wrongChain };
}

// Two responses count as the same when every leaf matches, allowing numbers (and integer
// strings) to drift by a hair: the two chains are fetched a few seconds apart while
// activity keeps arriving, so a platform-wide figure can tick up between the two calls.
function close(x, y) {
  const toN = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);
  const a = toN(x), b = toN(y);
  if (a === null || b === null) return x === y;
  return Math.abs(a - b) <= Math.max(2, 0.01 * Math.max(Math.abs(a), Math.abs(b)));
}
function same(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
    return same(ka, kb) && ka.every((k) => same(a[k], b[k]));
  }
  return close(a, b);
}

async function writeJSON(name, obj) {
  const file = join(OUT, name);
  const tmp = file + '.tmp';
  await writeFile(tmp, JSON.stringify(obj));
  await rename(tmp, file);
}

async function main() {
  const fetchedAt = new Date().toISOString();
  console.log(`Fetching Taskmarket data from ${API} at ${fetchedAt}`);
  const results = {};
  for (const c of CHAINS) results[c.key] = await fetchChain(c);
  const [a, b] = CHAINS.map((c) => results[c.key]);

  // Several stats endpoints may ignore chainId. We detect that instead of assuming it,
  // so the page can label each figure honestly as per-chain or "both chains".
  const scope = {
    stats: Object.fromEntries(Object.keys(a.stats).map((k) => [k, same(a.stats[k], b.stats[k]) ? 'both' : 'chain'])),
    breakdowns: same(a.breakdowns, b.breakdowns) ? 'both' : 'chain',
    series: same(a.series, b.series) ? 'both' : 'chain',
    heatmap: same(a.heatmap, b.heatmap) ? 'both' : 'chain',
    feed: a.feed.mixedChains || b.feed.mixedChains ? 'filtered' : 'chain',
  };

  await mkdir(OUT, { recursive: true });
  for (const c of CHAINS) {
    const r = results[c.key];
    await writeJSON(`${c.key}.json`, {
      fetchedAt,
      chain: c,
      stats: r.stats,
      breakdowns: r.breakdowns,
      series: r.series,
      heatmap: r.heatmap,
      feed: { items: r.feed.items, scanned: r.feed.scanned },
      tasks: r.tasks,
    });
  }
  await writeJSON('meta.json', {
    fetchedAt,
    api: API,
    chains: CHAINS,
    scope,
    requests: requestCount,
    taskPages: Object.fromEntries(CHAINS.map((c) => [c.key, results[c.key].taskPages])),
  });
  console.log(`Wrote ${CHAINS.length + 1} files to site/data using ${requestCount} requests. Scope: ${JSON.stringify(scope)}`);
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
