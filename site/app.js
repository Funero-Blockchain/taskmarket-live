// Taskmarket market data dashboard. Vanilla JS, no dependencies, no requests except ./data/*.json.
// All text from the API (task titles, keys) is inserted with textContent, never as HTML.
(() => {
  'use strict';

  const SVGNS = 'http://www.w3.org/2000/svg';
  const RANGES = ['7d', '30d', '90d', 'all'];
  const RANGE_TEXT = { '7d': 'the last 7 days', '30d': 'the last 30 days', '90d': 'the last 90 days', all: 'all time' };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const HEAT_ROWS = ['1', '2', '3', '4', '5', '6', '0']; // API rows are 0 = Sunday; shown Monday first
  const EVENT_NAMES = { task_created: 'Task posted', task_submitted: 'Submission', task_rated: 'Rated', task_claimed: 'Claimed', task_completed: 'Completed', task_accepted: 'Accepted', task_cancelled: 'Cancelled' };

  const state = { meta: null, data: {}, chain: 'tempo', range: '30d', section: null, feedShown: 20 };

  // ---------- small helpers ----------
  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) (k === 'class' ? (e.className = v) : e.setAttribute(k, v));
    for (const k of kids) if (k !== null && k !== undefined) e.append(k instanceof Node ? k : String(k));
    return e;
  }
  function s(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  }
  const nf0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
  const fmtInt = (n) => nf0.format(n);
  const units = (str) => Number(str || 0) / 1e6; // integer base units, 6 decimals
  function fmtAmt(v) {
    const a = Math.abs(v);
    const d = a >= 100 ? 0 : 2;
    return new Intl.NumberFormat('en-US', { minimumFractionDigits: a >= 100 || v === 0 ? 0 : 2, maximumFractionDigits: d }).format(v);
  }
  const fmtAmtExact = (v) => new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const pct1 = (a, b) => (b ? ((a / b) * 100).toFixed(1).replace(/\.0$/, '') : '0');
  const shortAddr = (a) => (typeof a === 'string' && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a || '');
  const dayLabel = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}`; };
  const dayLabelY = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; };
  const sum = (arr, f) => arr.reduce((acc, x) => acc + f(x), 0);
  function mondayOf(dayIso) {
    const d = new Date(dayIso + 'T00:00:00Z');
    const dow = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - (dow - 1));
    return d.toISOString().slice(0, 10);
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function compact(v) {
    if (v >= 1e6) return (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(Math.round(v * 100) / 100);
  }
  function change(a, b) {
    if (!b) return a ? 'with none the period before' : 'the same as the period before';
    const p = Math.round(((a - b) / b) * 100);
    if (p === 0) return `about the same as the ${fmtInt(b)} before`;
    return `${p > 0 ? 'up' : 'down'} ${Math.abs(p)}% on the ${fmtInt(b)} before`;
  }

  const cur = () => state.data[state.chain];
  const chainName = () => cur().chain.name;
  const token = () => cur().chain.token;
  const scopeOf = (key) => state.meta.scope[key];
  const buildDay = () => state.meta.fetchedAt.slice(0, 10);
  const scopeText = (sc) => (sc === 'both' ? 'both chains' : chainName());
  const seriesUnit = () => (scopeOf('series') === 'both' ? 'OUSD + USDC' : token());

  // ---------- tooltip ----------
  const tip = $('tip');
  function showTip(ev, title, rows) {
    tip.textContent = '';
    tip.append(h('b', null, title));
    for (const [k, v] of rows) tip.append(h('div', { class: 'row' }, h('span', null, k), h('span', null, v)));
    tip.hidden = false;
    const pad = 12, w = tip.offsetWidth, hh = tip.offsetHeight;
    let x = ev.clientX + 14, y = ev.clientY - hh - 12;
    if (x + w > window.innerWidth - pad) x = ev.clientX - w - 14;
    if (x < pad) x = pad;
    if (y < pad) y = ev.clientY + 18;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  window.addEventListener('scroll', hideTip, { passive: true });

  // ---------- time / bar chart ----------
  // cfg: { points:[{label, partial}], series:[{name, cls, values}], kind:'bar'|'line', fmtAxis, tip(i)->{title, rows}, aria }
  function drawChart(box, cfg) {
    box.textContent = '';
    const W = Math.max(240, Math.floor(box.clientWidth));
    const H = W < 520 ? 168 : 196;
    const m = { l: 40, r: 6, t: 10, b: 24 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const n = cfg.points.length;
    const stackTotal = (i) => sum(cfg.series, (se) => Math.max(0, se.values[i] || 0));
    const max = niceMax(Math.max(0, ...cfg.points.map((_, i) => (cfg.kind === 'line' ? Math.max(...cfg.series.map((se) => se.values[i] || 0)) : stackTotal(i)))));
    const y = (v) => m.t + ih - (v / max) * ih;
    const band = iw / Math.max(1, n);
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': cfg.aria || '' });
    for (const g of [0, max / 2, max]) {
      s('line', { class: g === 0 ? 'axis-line' : 'grid-line', x1: m.l, x2: W - m.r, y1: y(g), y2: y(g) }, svg);
      const t = s('text', { x: m.l - 6, y: y(g) + 4, 'text-anchor': 'end' }, svg);
      t.textContent = cfg.fmtAxis(g);
    }
    const labelIdx = [...new Set([0, Math.floor((n - 1) / 2), n - 1])].filter((i) => i >= 0);
    labelIdx.forEach((i, k) => {
      const anchor = k === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
      const x = anchor === 'start' ? m.l : anchor === 'end' ? W - m.r : m.l + band * (i + 0.5);
      const t = s('text', { x, y: H - 6, 'text-anchor': anchor }, svg);
      t.textContent = cfg.points[i].label;
    });
    const hover = s('rect', { x: 0, y: m.t, width: 0, height: ih, fill: '#EFE9E2', opacity: 0, rx: 3 }, svg);
    const marks = s('g', null, svg);
    let cross, dot;
    if (cfg.kind === 'bar') {
      const gap = band > 8 ? 2 : band > 4 ? 1 : 0.5;
      const bw = Math.max(0.8, band - gap);
      cfg.points.forEach((p, i) => {
        const x = m.l + band * i + (band - bw) / 2;
        let acc = 0;
        const segs = cfg.series.map((se) => ({ v: Math.max(0, se.values[i] || 0), cls: se.cls })).filter((sg) => sg.v > 0);
        segs.forEach((sg, k) => {
          const top = k === segs.length - 1;
          const y0 = y(acc + sg.v);
          let y1 = y(acc);
          if (k > 0) y1 -= 0; // lower segment keeps its full height
          let hgt = Math.max(0.5, y1 - y0);
          let yTop = y0;
          if (k > 0 && hgt > 3) { hgt -= 1.5; } // 1.5px surface gap above the segment below
          const r = top ? Math.min(4, bw / 2, hgt) : 0;
          const d = r > 0
            ? `M${x},${yTop + hgt}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + bw - r}Q${x + bw},${yTop} ${x + bw},${yTop + r}V${yTop + hgt}Z`
            : `M${x},${yTop + hgt}V${yTop}H${x + bw}V${yTop + hgt}Z`;
          s('path', { d, class: sg.cls + (p.partial ? ' dim' : '') }, marks);
          acc += sg.v;
        });
      });
    } else {
      const xs = (i) => m.l + band * (i + 0.5);
      for (const se of cfg.series) {
        const pts = se.values.map((v, i) => `${xs(i).toFixed(1)},${y(v || 0).toFixed(1)}`);
        // the bucket still in progress is drawn dashed, so a half-filled day does not read as a drop
        const lastPartial = n > 1 && cfg.points[n - 1].partial;
        const solid = lastPartial ? pts.slice(0, -1) : pts;
        const lastX = lastPartial ? xs(n - 2) : xs(n - 1);
        s('path', { d: `M${xs(0)},${y(0)}L${solid.join('L')}L${lastX},${y(0)}Z`, class: 'm-area' }, marks);
        s('path', { d: 'M' + solid.join('L'), class: 'm-line' }, marks);
        if (lastPartial) s('path', { d: `M${pts[n - 2]}L${pts[n - 1]}`, class: 'm-line partial-line' }, marks);
      }
      cross = s('line', { class: 'cross', y1: m.t, y2: m.t + ih, x1: 0, x2: 0, opacity: 0 }, svg);
      dot = s('circle', { class: 'dot', r: 4.5, cx: 0, cy: 0, opacity: 0 }, svg);
    }
    const hit = s('rect', { x: m.l, y: 0, width: iw, height: H, fill: 'transparent' }, svg);
    const move = (ev) => {
      const rect = svg.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) / rect.width) * W;
      const i = Math.min(n - 1, Math.max(0, Math.floor((px - m.l) / band)));
      hover.setAttribute('x', m.l + band * i);
      hover.setAttribute('width', band);
      hover.setAttribute('opacity', cfg.kind === 'bar' ? 0.07 : 0);
      if (cross) {
        const cx = m.l + band * (i + 0.5);
        cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('opacity', 1);
        dot.setAttribute('cx', cx); dot.setAttribute('cy', y(cfg.series[0].values[i] || 0)); dot.setAttribute('opacity', 1);
      }
      const t = cfg.tip(i);
      showTip(ev, t.title, t.rows);
    };
    const leave = () => { hover.setAttribute('opacity', 0); if (cross) { cross.setAttribute('opacity', 0); dot.setAttribute('opacity', 0); } hideTip(); };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerdown', move);
    hit.addEventListener('pointerleave', leave);
    box.appendChild(svg);
  }

  // ---------- views ----------
  function renderTiles() {
    const d = cur(), st = d.stats, sc = state.meta.scope.stats, t = d.tasks;
    const tiles = [
      ['Public tasks posted', fmtInt(t.total), `task list · ${chainName()} · since ${dayLabelY(t.firstTaskAt.slice(0, 10))}`],
      ['Rewards put up', [fmtAmt(units(t.rewardTotal)), ' ', h('small', null, token())], `task list · ${chainName()}`],
      ['Distinct task posters', fmtInt(t.requesters.distinct), `task list · ${chainName()}`],
      ['Open tasks', fmtInt(st.openTasks), `market stats · ${scopeText(sc.openTasks)}`],
      ['Active agents, 7 days', fmtInt(st.activeAgents7d), `${fmtInt(st.activeWorkers7d)} active workers · ${scopeText(sc.activeAgents7d)}`],
      ['Registered workers', fmtInt(st.registeredWorkers), `market stats · ${scopeText(sc.registeredWorkers)}`],
      ['Paid workers', fmtInt(st.paidWorkers), `market stats · ${scopeText(sc.paidWorkers)}`],
      ['Active wallets', fmtInt(st.activeWallets), `market stats · ${scopeText(sc.activeWallets)}`],
    ];
    const box = $('tiles');
    box.textContent = '';
    for (const [k, v, sub] of tiles) {
      const val = h('div', { class: 'v' });
      (Array.isArray(v) ? v : [v]).forEach((x) => val.append(x));
      box.append(h('div', { class: 'tile' }, h('div', { class: 'k' }, k), val, h('div', { class: 's' }, sub)));
    }
  }

  function fullDays(series) { return series.filter((r) => r.bucket < buildDay()); }

  function renderCallouts() {
    const d = cur(), out = [];
    const days = fullDays(d.series['30d']);
    const both = scopeOf('series') === 'both' ? 'both chains' : chainName();
    if (days.length >= 14) {
      const l7 = days.slice(-7), p7 = days.slice(-14, -7);
      const a = sum(l7, (r) => r.tasksCreated), b = sum(p7, (r) => r.tasksCreated);
      out.push([`${fmtInt(a)} tasks were posted on ${both} in the last 7 full days, ${change(a, b)}.`, `time series, ${l7[0].bucket} to ${l7.at(-1).bucket}`]);
      const perDay = new Map(d.tasks.perDay.map((r) => [r.day, r]));
      const mine = sum(l7, (r) => perDay.get(r.bucket)?.tasks || 0);
      if (scopeOf('series') === 'both') out.push([`${fmtInt(mine)} of them (${pct(mine, a)}%) are public tasks on ${chainName()}.`, 'task list by UTC day of creation']);
      const aa = sum(l7, (r) => r.activeAgents) / 7, ab = sum(p7, (r) => r.activeAgents) / 7;
      out.push([`Daily active agents averaged ${fmtInt(aa)} over the last 7 full days, against ${fmtInt(ab)} in the 7 days before.`, `time series activeAgents, ${both}`]);
    }
    if (days.length) {
      const put = sum(days, (r) => units(r.rewardVolume)), paid = sum(days, (r) => units(r.paidVolume));
      out.push([`Over the last ${days.length} full days, ${fmtAmt(paid)} ${seriesUnit()} was paid out to workers, against ${fmtAmt(put)} put up in new tasks (${pct(paid, put)}%).`, 'time series paidVolume and rewardVolume']);
    }
    const hm = d.heatmap.hourOfWeek[state.range];
    if (hm && hm.cells.length) {
      const top = hm.cells.reduce((a, c) => (c.count > a.count ? c : a), hm.cells[0]);
      const total = sum(hm.cells, (c) => c.count);
      const avg = total / 168;
      const hr = String(top.col).padStart(2, '0');
      out.push([`The busiest hour of the week over ${RANGE_TEXT[state.range]} is ${DAYS[Number(top.row)] || top.row} ${hr}:00 UTC, with ${fmtInt(top.count)} events, ${(top.count / avg).toFixed(1)} times the average hour.`, `activity heatmap, ${scopeText(scopeOf('heatmap'))}`]);
    }
    const r = d.tasks.requesters;
    out.push([`On ${chainName()}, the top 10 of ${fmtInt(r.distinct)} requesters posted ${pct(r.top10Tasks, d.tasks.total)}% of public tasks; half of all tasks came from ${fmtInt(r.halfOfTasksFrom)} ${r.halfOfTasksFrom === 1 ? 'address' : 'addresses'}.`, 'task list, tasks per requester']);
    const weeks = d.tasks.perWeek.filter((w) => w.weekStart <= buildDay());
    const curWeek = mondayOf(buildDay());
    const full = weeks.filter((w) => w.weekStart < curWeek);
    if (full.length >= 2) {
      const a = full.at(-1), b = full.at(-2);
      out.push([`${fmtInt(a.posters)} distinct addresses posted tasks on ${chainName()} in the week of ${dayLabel(a.weekStart)}, the last full week, against ${fmtInt(b.posters)} the week before.`, `task list, ISO weeks ${a.week} and ${b.week}`]);
    }
    const ul = $('callouts');
    ul.textContent = '';
    for (const [text, src] of out) ul.append(h('li', null, text, h('span', { class: 'src' }, src)));
  }

  function seriesForRange() {
    const d = cur();
    const weekly = state.range === 'all';
    const rows = weekly ? d.series.allWeek : d.series[state.range];
    const curKey = weekly ? mondayOf(buildDay()) : buildDay();
    // chain share from the task list, bucketed like the API series
    const map = new Map();
    for (const r of d.tasks.perDay) {
      const k = weekly ? mondayOf(r.day) : r.day;
      const e = map.get(k) || { tasks: 0, reward: 0 };
      e.tasks += r.tasks; e.reward += units(r.reward);
      map.set(k, e);
    }
    const points = rows.map((r) => ({ key: r.bucket, label: dayLabel(r.bucket), partial: r.bucket === curKey, row: r, mine: map.get(r.bucket) || { tasks: 0, reward: 0 } }));
    return { points, weekly };
  }

  function renderTrends() {
    const { points, weekly } = seriesForRange();
    const bucketName = weekly ? 'week' : 'day';
    $('trends-sub').textContent = `${weekly ? 'Weekly buckets, weeks start Monday' : 'Daily buckets'}, ${RANGE_TEXT[state.range]}, UTC. The current ${bucketName} is still filling and is drawn faded.`;
    const title = (p) => (weekly ? `Week of ${dayLabelY(p.key)}` : dayLabelY(p.key)) + (p.partial ? ` (${bucketName} in progress)` : '');
    const seriesScope = scopeOf('series');
    const shareable = seriesScope === 'both';
    const unit = seriesUnit();
    document.querySelectorAll('[data-scope="series"]').forEach((e) => (e.textContent = `time series · ${scopeText(seriesScope)}`));

    // active agents (line)
    const agents = points.map((p) => p.row.activeAgents);
    const full = points.filter((p) => !p.partial);
    const peak = full.reduce((a, p) => (p.row.activeAgents > (a?.row.activeAgents ?? -1) ? p : a), null);
    $('n-agents').textContent = peak ? `Distinct agents active per ${bucketName}. Peak ${fmtInt(peak.row.activeAgents)} ${weekly ? 'in the week of' : 'on'} ${dayLabel(peak.key)}; ${fmtInt(sum(points, (p) => p.row.newAgents))} new agents in ${RANGE_TEXT[state.range]}.` : '';
    drawChart($('c-agents'), {
      kind: 'line', points, series: [{ name: 'Active agents', values: agents }], fmtAxis: compact,
      aria: `Line chart of active agents per ${bucketName}, ${RANGE_TEXT[state.range]}`,
      tip: (i) => ({ title: title(points[i]), rows: [['Active agents', fmtInt(points[i].row.activeAgents)], ['New agents', fmtInt(points[i].row.newAgents)]] }),
    });

    // tasks posted (stacked: this chain's public tasks + the rest)
    const totalTasks = sum(points, (p) => p.row.tasksCreated);
    const mineTasks = sum(points, (p) => p.mine.tasks);
    const legend = (id, a, b) => { const l = $(id); l.textContent = ''; l.append(h('span', null, h('i', { class: 'sw a' }), a)); if (b) l.append(h('span', null, h('i', { class: 'sw b' }), b)); };
    if (shareable) {
      legend('l-tasks', `${chainName()} public tasks`, 'Rest of the platform');
      legend('l-reward', `${chainName()} public tasks`, 'Rest of the platform');
    } else { $('l-tasks').textContent = ''; $('l-reward').textContent = ''; }
    $('n-tasks').textContent = `${fmtInt(totalTasks)} tasks in ${RANGE_TEXT[state.range]} (${scopeText(seriesScope)})` + (shareable ? `, of which ${fmtInt(mineTasks)} are public tasks on ${chainName()}.` : '.');
    drawChart($('c-tasks'), {
      kind: 'bar', points,
      series: shareable
        ? [{ cls: 'm-a', values: points.map((p) => Math.min(p.mine.tasks, p.row.tasksCreated)) }, { cls: 'm-b', values: points.map((p) => Math.max(0, p.row.tasksCreated - p.mine.tasks)) }]
        : [{ cls: 'm-a', values: points.map((p) => p.row.tasksCreated) }],
      fmtAxis: compact, aria: `Bar chart of tasks posted per ${bucketName}`,
      tip: (i) => { const p = points[i]; const rows = [['All tasks (API)', fmtInt(p.row.tasksCreated)]]; if (shareable) rows.push([`${chainName()} public`, fmtInt(p.mine.tasks)]); rows.push(['Completed', fmtInt(p.row.completedTasks)]); return { title: title(p), rows }; },
    });

    // rewards put up
    const totalReward = sum(points, (p) => units(p.row.rewardVolume));
    const mineReward = sum(points, (p) => p.mine.reward);
    $('n-reward').textContent = `${fmtAmt(totalReward)} ${unit} put up in ${RANGE_TEXT[state.range]}` + (shareable ? `, ${fmtAmt(mineReward)} ${token()} of it in public tasks on ${chainName()}.` : '.');
    drawChart($('c-reward'), {
      kind: 'bar', points,
      series: shareable
        ? [{ cls: 'm-a', values: points.map((p) => Math.min(p.mine.reward, units(p.row.rewardVolume))) }, { cls: 'm-b', values: points.map((p) => Math.max(0, units(p.row.rewardVolume) - p.mine.reward)) }]
        : [{ cls: 'm-a', values: points.map((p) => units(p.row.rewardVolume)) }],
      fmtAxis: compact, aria: `Bar chart of rewards put up per ${bucketName}`,
      tip: (i) => { const p = points[i]; const rows = [[`All (${unit})`, fmtAmtExact(units(p.row.rewardVolume))]]; if (shareable) rows.push([`${chainName()} public (${token()})`, fmtAmtExact(p.mine.reward)]); return { title: title(p), rows }; },
    });

    // rewards paid
    const totalPaid = sum(points, (p) => units(p.row.paidVolume));
    $('n-paid').textContent = `${fmtAmt(totalPaid)} ${unit} released to workers in ${RANGE_TEXT[state.range]}, over ${fmtInt(sum(points, (p) => p.row.settlements))} settlements.`;
    drawChart($('c-paid'), {
      kind: 'bar', points, series: [{ cls: 'm-a', values: points.map((p) => units(p.row.paidVolume)) }],
      fmtAxis: compact, aria: `Bar chart of rewards paid per ${bucketName}`,
      tip: (i) => ({ title: title(points[i]), rows: [[`Paid (${unit})`, fmtAmtExact(units(points[i].row.paidVolume))], ['Settlements', fmtInt(points[i].row.settlements)]] }),
    });
  }

  function hbars(box, rows, keyName, allMap, rangeMap) {
    box.textContent = '';
    const total = sum(rows, (r) => r.count);
    const max = Math.max(1, ...rows.map((r) => r.count));
    const keys = new Set(rows.map((r) => r[keyName]));
    for (const k of allMap.keys()) if (!keys.has(k)) rows.push({ [keyName]: k, count: 0 });
    for (const r of rows) {
      const k = r[keyName];
      const label = k.replace(/_/g, ' ');
      const extra = [`All chains: ${fmtInt(allMap.get(k) ?? 0)} all time`];
      if (rangeMap) extra.push(`${fmtInt(rangeMap.get(k) ?? 0)} posted in ${RANGE_TEXT[state.range]}`);
      box.append(h('div', { class: 'hbar' },
        h('div', { class: 'lab' }, h('span', null, label.charAt(0).toUpperCase() + label.slice(1)), h('span', { class: 'n' }, `${fmtInt(r.count)} · ${pct1(r.count, total)}%`)),
        h('div', { class: 'track', role: 'img', 'aria-label': `${label}: ${r.count} of ${total}` }, (() => { const f = h('div', { class: 'fill' }); f.style.width = (r.count / max) * 100 + '%'; if (!r.count) f.style.minWidth = '0'; return f; })()),
        h('div', { class: 'all' }, extra.join(' · '))));
    }
    return total;
  }

  function renderMix() {
    const d = cur();
    document.querySelectorAll('[data-chainname]').forEach((e) => (e.textContent = `task list · ${chainName()}`));
    const allMode = new Map(d.breakdowns.mode.map((r) => [r.mode, r.count]));
    const allStatus = new Map(d.breakdowns.status.map((r) => [r.status, r.count]));
    const hm = d.heatmap.mode[state.range];
    const rangeMode = new Map();
    for (const c of hm.cells) rangeMode.set(c.row, (rangeMode.get(c.row) || 0) + c.count);
    const tm = hbars($('b-mode'), d.tasks.modeCounts.map((r) => ({ ...r })), 'mode', allMode, rangeMode);
    const tsx = hbars($('b-status'), d.tasks.statusCounts.map((r) => ({ ...r })), 'status', allStatus, null);
    const allTotal = sum(d.breakdowns.mode, (r) => r.count);
    $('n-mode').textContent = `${fmtInt(tm)} public tasks on ${chainName()}. The ${scopeOf('breakdowns') === 'both' ? 'all-chains' : chainName()} total from the breakdowns endpoint is ${fmtInt(allTotal)}, which also counts tasks not in the public list.`;
    $('n-status').textContent = `Current status of the same ${fmtInt(tsx)} public tasks. "All chains" figures are from the breakdowns endpoint.`;
  }

  function renderHeat() {
    const d = cur(), hm = d.heatmap.hourOfWeek[state.range];
    { const rt = RANGE_TEXT[state.range].replace(/^the /, ''); $('heat-sub').textContent = `${rt.charAt(0).toUpperCase() + rt.slice(1)}, UTC`; }
    document.querySelectorAll('[data-scope="heatmap"]').forEach((e) => (e.textContent = `heatmap · ${scopeText(scopeOf('heatmap'))}`));
    const box = $('c-heat');
    box.textContent = '';
    const cells = new Map(hm.cells.map((c) => [`${c.row}/${c.col}`, c.count]));
    const max = Math.max(1, ...hm.cells.map((c) => c.count));
    const total = sum(hm.cells, (c) => c.count);
    $('n-heat').textContent = `${fmtInt(total)} events in ${RANGE_TEXT[state.range]} (task posts, claims, submissions and ratings). Each square is one hour; brighter means more.`;
    const W = Math.max(260, Math.floor(box.clientWidth));
    const lw = W < 520 ? 30 : 40;
    const cw = (W - lw) / 24;
    const ch = Math.min(28, Math.max(13, cw * 0.85));
    const H = 7 * ch + 20;
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `Heatmap of activity by hour of week, ${RANGE_TEXT[state.range]}` });
    const color = (c) => (c <= 0 ? '#2a2520' : null);
    HEAT_ROWS.forEach((row, ri) => {
      const t = s('text', { x: 0, y: ri * ch + ch / 2 + 4 }, svg);
      t.textContent = DAYS[Number(row)].slice(0, 3);
      for (let col = 0; col < 24; col++) {
        const c = cells.get(`${row}/${col}`) || 0;
        const r = s('rect', { class: 'cell', x: lw + col * cw, y: ri * ch, width: Math.max(1, cw), height: ch, rx: 3 }, svg);
        if (c <= 0) r.setAttribute('fill', color(c));
        else { r.setAttribute('fill', '#EFE9E2'); r.setAttribute('fill-opacity', (0.1 + 0.9 * Math.sqrt(c / max)).toFixed(3)); }
        r.dataset.k = `${row}/${col}`;
      }
    });
    for (const hr of [0, 6, 12, 18, 23]) {
      const t = s('text', { x: lw + hr * cw + cw / 2, y: H - 4, 'text-anchor': 'middle' }, svg);
      t.textContent = String(hr).padStart(2, '0');
    }
    const move = (ev) => {
      const k = ev.target?.dataset?.k;
      if (!k) { hideTip(); return; }
      const [row, col] = k.split('/');
      const c = cells.get(k) || 0;
      const hh = String(col).padStart(2, '0');
      showTip(ev, `${DAYS[Number(row)]} ${hh}:00–${hh}:59 UTC`, [['Events', fmtInt(c)], ['Share of range', pct1(c, total) + '%']]);
    };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerdown', move);
    svg.addEventListener('pointerleave', hideTip);
    box.append(svg);
    const lg = $('heat-legend');
    lg.textContent = '';
    lg.append(h('span', null, '0'));
    const z = h('i'); z.style.background = '#2a2520'; lg.append(z);
    for (const f of [0.1, 0.3, 0.55, 0.8, 1]) { const i = h('i'); i.style.background = `rgba(239,233,226,${(0.1 + 0.9 * Math.sqrt(f)).toFixed(2)})`; lg.append(i); }
    lg.append(h('span', null, `${fmtInt(max)} events in one hour`));
  }

  function renderPosters() {
    const d = cur();
    const curWeek = mondayOf(buildDay());
    const weeks = d.tasks.perWeek;
    const points = weeks.map((w) => ({ key: w.weekStart, label: dayLabel(w.weekStart), partial: w.weekStart === curWeek, w }));
    const full = points.filter((p) => !p.partial);
    const peak = full.reduce((a, p) => (p.w.posters > (a?.w.posters ?? -1) ? p : a), null);
    $('n-posters').textContent = `Every ISO week (Monday to Sunday, UTC) since the first public task on ${chainName()}. ${fmtInt(d.tasks.requesters.distinct)} distinct addresses have posted at least one task.` + (peak ? ` Most in one week: ${fmtInt(peak.w.posters)}, in the week of ${dayLabel(peak.key)}.` : '');
    drawChart($('c-posters'), {
      kind: 'bar', points, series: [{ cls: 'm-a', values: points.map((p) => p.w.posters) }], fmtAxis: compact,
      aria: `Bar chart of distinct task posters per week on ${chainName()}`,
      tip: (i) => { const w = points[i].w; return { title: `${w.week}, week of ${dayLabelY(w.weekStart)}` + (points[i].partial ? ' (in progress)' : ''), rows: [['Distinct posters', fmtInt(w.posters)], ['Tasks posted', fmtInt(w.tasks)], ['Tasks per poster', w.posters ? (w.tasks / w.posters).toFixed(1) : '0'], [`Rewards (${token()})`, fmtAmtExact(units(w.reward))]] }; },
    });
  }

  function renderConcentration() {
    const d = cur(), t = d.tasks, r = t.requesters;
    const top1 = r.top1Tasks, top10 = r.top10Tasks, rest = t.total - top10;
    const cb = $('conc-big'); cb.textContent = ''; cb.append(h('span', { class: 'bignum' }, `${pct1(top10, t.total)}%`), h('span', { class: 'bigtext' }, ` of public tasks on ${chainName()} came from the top 10 of ${fmtInt(r.distinct)} requesters.`));
    const st = $('conc-stack');
    st.textContent = '';
    const parts = [['c1', top1, 'Top requester'], ['c2', top10 - top1, 'Next 9'], ['c3', rest, `Other ${fmtInt(Math.max(0, r.distinct - 10))}`]];
    st.setAttribute('aria-label', parts.map(([, v, l]) => `${l}: ${pct1(v, t.total)}%`).join(', '));
    for (const [cls, v] of parts) { if (v <= 0) continue; const e = h('div', { class: cls }); e.style.flex = String(v); st.append(e); }
    const lg = $('conc-legend');
    lg.textContent = '';
    for (const [cls, v, l] of parts) lg.append(h('span', null, h('i', { class: 'sw ' + cls }), `${l}: ${fmtInt(v)} tasks (${pct1(v, t.total)}%)`));
    $('conc-note').textContent = `Half of all ${fmtInt(t.total)} public tasks came from ${fmtInt(r.halfOfTasksFrom)} ${r.halfOfTasksFrom === 1 ? 'address' : 'addresses'}. ${fmtInt(r.singleTaskRequesters)} of ${fmtInt(r.distinct)} requesters (${pct(r.singleTaskRequesters, r.distinct)}%) posted exactly one task.`;
    $('th-reward').textContent = `Rewards (${token()})`;
    const tb = $('conc-table');
    tb.textContent = '';
    r.top.forEach((x, i) => {
      tb.append(h('tr', null, h('td', { class: 'num' }, String(i + 1)), h('td', null, h('span', { class: 'mono', title: x.address }, shortAddr(x.address))), h('td', { class: 'num' }, fmtInt(x.tasks)), h('td', { class: 'num' }, pct1(x.tasks, t.total) + '%'), h('td', { class: 'num' }, fmtAmt(units(x.reward)))));
    });
  }

  function renderFeed() {
    const d = cur();
    const items = d.feed.items;
    const built = Date.parse(state.meta.fetchedAt);
    $('feed-sub').textContent = `${chainName()} · newest first · ${items.length} most recent events at build time`;
    const ul = $('feed-list');
    ul.textContent = '';
    for (const it of items.slice(0, state.feedShown)) {
      const ts = new Date(it.timestamp);
      const iso = it.timestamp.slice(0, 16).replace('T', ' ');
      const mins = Math.max(0, Math.round((built - ts.getTime()) / 60000));
      const ago = mins < 60 ? `${mins} min before build` : mins < 2880 ? `${Math.round(mins / 60)} h before build` : `${Math.round(mins / 1440)} days before build`;
      const kind = EVENT_NAMES[it.type] || it.type.replace(/_/g, ' ');
      const titleText = it.taskTitle || 'Untitled task';
      const title = it.taskId ? h('a', { href: `https://taskmarket.dev/tasks/${it.taskId}`, rel: 'noopener nofollow ugc' }, titleText) : titleText;
      const extras = [];
      if (it.amount) extras.push(`${fmtAmtExact(units(it.amount))} ${token()}`);
      if (it.rating !== null && it.rating !== undefined) extras.push(`rating ${it.rating}`);
      ul.append(h('li', null,
        h('span', { class: 't', title: ago }, `${iso.slice(5, 10)} ${iso.slice(11)}`),
        h('div', { class: 'what' }, h('span', { class: 'kind' }, kind), extras.length ? h('span', { class: 'mono muted' }, extras.join(' · ') + ' ') : null, h('span', { class: 'title' }, title)),
        h('span', { class: 'who', title: it.actor || '' }, `${it.actorType || ''} ${shortAddr(it.actor)}`.trim())));
    }
    const more = $('feed-more');
    more.hidden = items.length <= state.feedShown;
  }

  function renderMethods() {
    const m = state.meta, sc = m.scope;
    const bothList = Object.entries(sc.stats).filter(([, v]) => v === 'both').map(([k]) => k);
    const chainList = Object.entries(sc.stats).filter(([, v]) => v === 'chain').map(([k]) => k);
    const say = (id, text) => { $(id).textContent = text; };
    say('m-stats', `At this build, ${chainList.length ? chainList.join(', ') + ' differed between the two chain IDs (shown per chain)' : 'no field differed between chain IDs'}${bothList.length ? '; ' + bothList.join(', ') + ' came back the same for both, so they are labelled "both chains".' : '.'}`);
    say('m-breakdowns', sc.breakdowns === 'both' ? 'At this build the two chain IDs gave the same breakdowns, so these totals are labelled "all chains".' : 'At this build the breakdowns differed by chain ID and are shown per chain.');
    say('m-series', sc.series === 'both' ? 'At this build the two chain IDs gave the same series, so the charts are labelled "both chains" and the chain\'s own share of tasks and rewards is drawn from the task list.' : 'At this build the series differed by chain ID and are shown per chain.');
    say('m-heatmap', sc.heatmap === 'both' ? 'At this build the two chain IDs gave the same heatmap, so it is labelled "both chains".' : 'At this build the heatmap differed by chain ID and is shown per chain.');
    say('m-feed', sc.feed === 'filtered' ? `The feed mixes chains whatever chainId is sent, so the build pages back (50 events per page) and keeps the newest ${cur().feed.items.length} events whose own chainId matches the selected chain (${fmtInt(cur().feed.scanned)} events scanned for ${chainName()}).` : 'The feed came back filtered by chain.');
    say('m-tasks', `This build read ${m.taskPages.tempo} pages for Tempo and ${m.taskPages.base} for Base (${fmtInt(state.data.tempo.tasks.total)} and ${fmtInt(state.data.base.tasks.total)} public tasks). The build made ${fmtInt(m.requests)} API requests in all.`);
  }

  function renderAll() {
    document.querySelectorAll('#chain-switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.chain === state.chain)));
    document.querySelectorAll('#range-switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === state.range)));
    renderTiles(); renderCallouts(); renderTrends(); renderMix(); renderHeat(); renderPosters(); renderConcentration(); renderFeed(); renderMethods();
    updateLinks();
  }

  // ---------- deep links: #view?chain=base&range=90d ----------
  const VIEWS = ['overview', 'trends', 'mix', 'heatmap', 'posters', 'concentration', 'feed', 'methods'];
  function parseHash() {
    const raw = decodeURIComponent(location.hash.replace(/^#/, ''));
    const [sec, q] = raw.split('?');
    const p = new URLSearchParams(q || '');
    return { section: VIEWS.includes(sec) ? sec : null, chain: ['tempo', 'base'].includes(p.get('chain')) ? p.get('chain') : null, range: RANGES.includes(p.get('range')) ? p.get('range') : null };
  }
  const hashFor = (sec) => `#${sec}?chain=${state.chain}&range=${state.range}`;
  function updateLinks() {
    document.querySelectorAll('a[href^="#"]').forEach((a) => {
      const sec = a.getAttribute('href').slice(1).split('?')[0];
      if (VIEWS.includes(sec)) a.setAttribute('href', hashFor(sec));
    });
    document.querySelectorAll('nav.views a').forEach((a) => a.setAttribute('aria-current', String(a.getAttribute('href').slice(1).split('?')[0] === state.section)));
  }
  function applyHash(scroll) {
    const p = parseHash();
    let changed = false;
    if (p.chain && p.chain !== state.chain) { state.chain = p.chain; changed = true; }
    if (p.range && p.range !== state.range) { state.range = p.range; changed = true; }
    if (p.section) state.section = p.section;
    if (changed) { state.feedShown = 20; renderAll(); } else updateLinks();
    if (scroll && p.section) $(p.section)?.scrollIntoView({ block: 'start' });
  }
  function setState(patch) {
    Object.assign(state, patch);
    state.feedShown = 20;
    renderAll();
    history.replaceState(null, '', hashFor(state.section || 'overview'));
  }

  // ---------- boot ----------
  async function getJSON(path) {
    const r = await fetch(path, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  async function boot() {
    try {
      const [meta, tempo, base] = await Promise.all([getJSON('data/meta.json'), getJSON('data/tempo.json'), getJSON('data/base.json')]);
      if (!meta?.fetchedAt || !tempo?.tasks || !base?.tasks) throw new Error('data files are incomplete');
      state.meta = meta; state.data = { tempo, base };
    } catch (err) {
      const e = $('error');
      e.hidden = false;
      e.textContent = `The data files could not be loaded (${err.message}). Run node scripts/fetch.mjs to build them.`;
      return;
    }
    const asof = state.meta.fetchedAt.slice(0, 16).replace('T', ' ');
    $('asof').textContent = asof; $('asof2').textContent = asof;
    $('asof').setAttribute('title', state.meta.fetchedAt);
    const p = parseHash();
    if (p.chain) state.chain = p.chain;
    if (p.range) state.range = p.range;
    state.section = p.section;
    renderAll();
    if (p.section) requestAnimationFrame(() => $(p.section)?.scrollIntoView({ block: 'start' }));
    document.querySelectorAll('#chain-switch button').forEach((b) => b.addEventListener('click', () => setState({ chain: b.dataset.chain })));
    document.querySelectorAll('#range-switch button').forEach((b) => b.addEventListener('click', () => setState({ range: b.dataset.range })));
    $('feed-more').addEventListener('click', () => { state.feedShown = 60; renderFeed(); });
    window.addEventListener('hashchange', () => applyHash(true));
    let lastW = window.innerWidth, timer;
    window.addEventListener('resize', () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (window.innerWidth !== lastW) { lastW = window.innerWidth; renderTrends(); renderHeat(); renderPosters(); } }, 150);
    });
    document.documentElement.dataset.ready = '1';
  }
  boot();
})();
