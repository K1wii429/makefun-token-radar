/* Token Radar offline dashboard (radar-2). Reads window.RADAR from ../data.js; zero network calls. */
(() => {
  'use strict';

  const DATA = window.RADAR;
  const root = document.getElementById('app');
  if (!DATA || !root) {
    if (root) root.textContent = 'Missing offline dataset (data.js). Run main.ts first.';
    return;
  }

  const DEF = DATA.model;
  const UNCAT = '__uncategorized__';
  const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  const FALLBACK_RATE = (() => {
    const rates = DATA.category_token_rates || {};
    let tok = 0, tot = 0;
    for (const k of Object.keys(rates)) { tok += rates[k].tokenized || 0; tot += rates[k].total || 0; }
    return tot > 0 ? tok / tot : 0.5;
  })();

  const state = {
    tab: 'pre-token', q: '', category: 'all', chain: 'all', watchlistOnly: false,
    sort: 'implied', dir: -1, detail: null,
    params: {
      base_multiple: DEF.base_multiple,
      growth_weight: DEF.growth_weight,
      chain_breadth_weight: DEF.chain_breadth_weight,
      category_rate_range: DEF.category_rate_range,
    },
  };

  function readUrlParams() {
    const raw = location.search ? location.search.slice(1) : location.hash.replace(/^#/, '');
    if (!raw) return;
    const sp = new URLSearchParams(raw);
    if (sp.get('q')) state.q = sp.get('q');
    if (sp.get('category')) state.category = sp.get('category');
    if (sp.get('chain')) state.chain = sp.get('chain');
    if (sp.get('watchlist') === '1' || sp.get('watchlist') === 'true') state.watchlistOnly = true;
    const s = sp.get('sort');
    if (['implied', 'tvl', 'growth', 'age', 'name'].includes(s)) { state.sort = s; state.dir = s === 'name' ? 1 : -1; }
    if (sp.get('tab') === 'live') state.tab = 'live';
    if (sp.get('detail')) state.detail = sp.get('detail');
  }

  function syncUrlParams() {
    const sp = new URLSearchParams();
    if (state.detail) {
      sp.set('detail', state.detail);
    } else {
      if (state.tab === 'live') sp.set('tab', 'live');
      if (state.q.trim()) sp.set('q', state.q.trim());
      if (state.category !== 'all') sp.set('category', state.category);
      if (state.chain !== 'all') sp.set('chain', state.chain);
      if (state.watchlistOnly) sp.set('watchlist', '1');
      if (state.sort !== 'implied') sp.set('sort', state.sort);
    }
    const qs = sp.toString();
    try { history.replaceState(null, '', qs ? `?${qs}` : location.pathname); } catch (_) {}
  }

  const fmtUsd = (n) => {
    if (n == null || !isFinite(n)) return 'n/a';
    const a = Math.abs(n);
    if (a >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
    if (a >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
    if (a >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
    return usdFmt.format(n);
  };
  const fmtExact = (n) => (n == null || !isFinite(n) ? 'n/a' : usdFmt.format(Math.round(n)));
  const fmtPct = (n) => (n == null || !isFinite(n) ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(2)}%`);
  const fmtAge = (d) => (d == null ? 'n/a' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${Math.max(0, Math.round(d))}d`);
  const pctCls = (n) => (n == null || n === 0 ? 'flat' : n > 0 ? 'pos' : 'neg');
  const cleanSource = (s) => {
    const i = s ? s.indexOf('fetched ') : -1;
    return i >= 0 ? `DefiLlama protocol index · fetched ${s.slice(i + 8).replace(/\.\d+Z$/, 'Z')}` : 'DefiLlama protocol index';
  };
  const capitalTier = (t) => (t >= 5e9 ? '$250' : t >= 1e9 ? '$150' : t >= 1e8 ? '$100' : '$50');
  const holdWindow = (a) => (a == null ? '30 days' : a < 180 ? '60 days' : a < 365 ? '45 days' : '30 days');
  const isFiltered = () => state.q.trim() !== '' || state.category !== 'all' || state.chain !== 'all' || state.watchlistOnly;

  const isSandboxModified = () => {
    const p = state.params;
    return Math.abs(p.base_multiple - DEF.base_multiple) > 1e-9 ||
      Math.abs(p.growth_weight - DEF.growth_weight) > 1e-9 ||
      Math.abs(p.chain_breadth_weight - DEF.chain_breadth_weight) > 1e-9 ||
      Math.abs(p.category_rate_range - DEF.category_rate_range) > 1e-9;
  };

  function activeModel() {
    const range = state.params.category_rate_range;
    return {
      ...DEF,
      base_multiple: state.params.base_multiple,
      growth_weight: state.params.growth_weight,
      chain_breadth_weight: state.params.chain_breadth_weight,
      category_rate_floor: Math.round((1 - range / 2) * 1e6) / 1e6,
      category_rate_range: range,
    };
  }

  function formulaText(m) {
    return `implied = round( TVL * ${m.base_multiple.toFixed(2)} * (1 + clamp(7d%, ${m.growth_floor}, ${m.growth_cap})/100 * ${m.growth_weight.toFixed(2)}) * (${m.maturity_floor} + min(age, ${m.maturity_days})/${m.maturity_days} * ${m.maturity_range}) * (1 + ${m.chain_breadth_weight.toFixed(2)} * ln(1 + chains)) * (${m.category_rate_floor.toFixed(2)} + ${m.category_rate_range.toFixed(2)} * cat_token_rate) )`;
  }

  // Exact radar-2 valuation matching lib/model.ts impliedValue()
  function computeImpliedValue(row, m) {
    const rawG = typeof row.change_7d === 'number' && isFinite(row.change_7d) ? row.change_7d : 0;
    const growthPct = Math.min(m.growth_cap, Math.max(m.growth_floor, rawG));
    const growthMult = 1 + (growthPct / 100) * m.growth_weight;
    const ageEff = row.age_days == null ? m.unknown_age_days : row.age_days;
    const maturityMult = m.maturity_floor + (Math.min(Math.max(ageEff, 0), m.maturity_days) / m.maturity_days) * m.maturity_range;
    const chainCount = row.chains ? row.chains.length : 0;
    const chainMult = 1 + m.chain_breadth_weight * Math.log(1 + chainCount);
    const catKey = !row.category ? UNCAT : row.category;
    const catStat = DATA.category_token_rates && DATA.category_token_rates[catKey];
    const catRate = catStat && catStat.total > 0 ? catStat.tokenized / catStat.total : FALLBACK_RATE;
    const categoryMult = m.category_rate_floor + m.category_rate_range * catRate;
    const base = row.tvl_usd * m.base_multiple;
    const implied = Math.max(1, Math.round(base * growthMult * maturityMult * chainMult * categoryMult));
    return { base, growthPct, growthMult, ageEff, maturityMult, chainCount, chainMult, catStat, catRate, categoryMult, implied };
  }

  function scoreAllRows() {
    const m = activeModel();
    const out = DATA.rows.map((row) => ({ row, calc: computeImpliedValue(row, m), liveRank: row.rank, rankDelta: 0 }));
    out.sort((a, b) => (b.calc.implied - a.calc.implied) || (a.row.slug < b.row.slug ? -1 : a.row.slug > b.row.slug ? 1 : 0));
    out.forEach((it, i) => { it.liveRank = i + 1; it.rankDelta = it.row.rank - it.liveRank; });
    return out;
  }

  const countBy = (fn) => {
    const m = {};
    DATA.rows.forEach((r) => fn(r).forEach((k) => { m[k] = (m[k] || 0) + 1; }));
    return Object.keys(m).sort().map((name) => ({ name, count: m[name] }));
  };
  const ALL_CATS = countBy((r) => [r.category || 'Uncategorized']);
  const ALL_CHAINS = countBy((r) => r.chains || []);

  function el(tag, attrs, ...kids) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'value') node.value = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    const add = (c) => {
      if (c == null || c === false) return;
      if (Array.isArray(c)) c.forEach(add);
      else node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    };
    kids.forEach(add);
    return node;
  }

  function parseFarmStep(raw) {
    const ci = raw.indexOf(' Cost: '), ti = raw.lastIndexOf('. Time: ');
    if (ci >= 0 && ti > ci) {
      return { action: raw.slice(0, ci).trim(), cost: raw.slice(ci + 7, ti).trim(), time: raw.slice(ti + 8).replace(/\.$/, '').trim() };
    }
    return { action: raw, cost: '', time: '' };
  }

  function filterScored(items) {
    const q = state.q.trim().toLowerCase();
    return items.filter(({ row: r }) => {
      if (state.watchlistOnly && !r.on_watchlist) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      return !q || `${r.name} ${r.slug} ${r.category || ''} ${(r.chains || []).join(' ')}`.toLowerCase().includes(q);
    });
  }

  function sortScored(items) {
    const { sort: k, dir } = state;
    return items.slice().sort((a, b) => {
      const av = k === 'name' ? a.row.name.toLowerCase() : k === 'tvl' ? a.row.tvl_usd
        : k === 'growth' ? (a.row.change_7d ?? -Infinity) : k === 'age' ? (a.row.age_days ?? -Infinity) : a.calc.implied;
      const bv = k === 'name' ? b.row.name.toLowerCase() : k === 'tvl' ? b.row.tvl_usd
        : k === 'growth' ? (b.row.change_7d ?? -Infinity) : k === 'age' ? (b.row.age_days ?? -Infinity) : b.calc.implied;
      return av < bv ? -dir : av > bv ? dir : (a.row.slug < b.row.slug ? -1 : a.row.slug > b.row.slug ? 1 : 0);
    });
  }

  function filterLive(list) {
    const q = state.q.trim().toLowerCase();
    return list.filter((r) => {
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
      return !q || `${r.name} ${r.slug} ${r.symbol || ''} ${r.category || ''} ${(r.chains || []).join(' ')}`.toLowerCase().includes(q);
    });
  }

  const openDetail = (slug) => { state.detail = slug; syncUrlParams(); render(); window.scrollTo(0, 0); };
  const closeDetail = () => { state.detail = null; syncUrlParams(); render(); };
  const resetFilters = () => {
    state.q = ''; state.category = 'all'; state.chain = 'all';
    state.watchlistOnly = false; state.sort = 'implied'; state.dir = -1;
    syncUrlParams(); render();
  };
  const resetSandbox = () => {
    Object.assign(state.params, {
      base_multiple: DEF.base_multiple, growth_weight: DEF.growth_weight,
      chain_breadth_weight: DEF.chain_breadth_weight, category_rate_range: DEF.category_rate_range,
    });
    render();
  };

  const chainsEl = (chains) => {
    const list = chains || [], shown = list.slice(0, 2), extra = list.length - shown.length;
    return el('div', { class: 'chains' },
      shown.length ? shown.map((c) => el('span', { class: 'ch', text: c })) : el('span', { class: 'ch', text: 'Multi' }),
      extra > 0 && el('span', { class: 'ch-n', text: `+${extra}` })
    );
  };

  const statEl = (cls, k, v, sub) => el('div', { class: `stat ${cls}` },
    el('span', { class: 'stat-k', text: k }),
    el('span', { class: 'stat-v', text: v }),
    el('span', { class: 'muted-sm', text: sub })
  );

  function buildHeader() {
    return el('header', { class: 'topbar' },
      el('div', { class: 'row-between topbar-row' },
        el('div', { class: 'brand' },
          el('div', { class: 'emblem', 'aria-hidden': 'true' }),
          el('div', null,
            el('div', { class: 'title-row' },
              el('h1', { text: 'Token Radar' }),
              el('span', { class: 'pill-ver', text: DATA.model_version })
            ),
            el('p', { class: 'subtitle', text: 'Pre-token launch valuation & farming radar — protocols recording no token on DefiLlama, scored strictly from snapshot data.' })
          )
        ),
        el('div', { class: 'meta-col' },
          el('div', { class: 'meta-row' },
            el('span', { class: 'chip', text: `Snapshot ${DATA.as_of}` }),
            el('span', { class: 'chip', text: `Floor ${fmtUsd(DATA.floor_usd)}` }),
            el('span', { class: 'chip', text: 'Offline · Zero Network' })
          ),
          el('div', { class: 'meta-row' }, el('span', { text: `${cleanSource(DATA.source)} · make.fun` }))
        )
      ),
      el('div', { class: 'row-between formula-bar' },
        el('code', { class: 'formula-code', id: 'header-formula', text: formulaText(activeModel()) }),
        el('span', { class: 'muted-sm', text: 'One deterministic function scores every row; zero name overrides.' })
      )
    );
  }

  function buildStatsStrip(allScored) {
    let totalImp = 0, watch = 0;
    allScored.forEach((it) => { totalImp += it.calc.implied; if (it.row.on_watchlist) watch++; });
    const mod = isSandboxModified();
    return el('section', { class: 'stats', 'aria-label': 'Board summary metrics' },
      statEl('amber', 'Watchlist Covered', `${watch} / ${DATA.watchlist_size}`, `100% floor coverage (>= ${fmtUsd(DATA.floor_usd)} TVL)`),
      statEl('cyan', 'Pre-Token Board', String(DATA.board_size), `${DATA.watchlist_size} watchlist + ${DATA.early_size} early (< ${fmtUsd(DATA.floor_usd)})`),
      statEl('cyan', mod ? 'Sandbox Implied Total' : 'Total Implied Value', fmtUsd(totalImp), mod ? 'Live sandbox recalculation active' : `Sum across all ${DATA.board_size} ranked rows`),
      statEl('slate', 'Live Tokens Separated', String(DATA.live_size), 'Already trading · excluded from ranking')
    );
  }

  function buildControls(preN, liveN) {
    const qIn = el('input', { type: 'search', id: 'f-q', placeholder: 'Name, slug, chain...', value: state.q, 'aria-label': 'Search protocols by name, slug, or chain' });
    qIn.addEventListener('input', () => { state.q = qIn.value; syncUrlParams(); renderMainBody(); });

    const catSel = el('select', { id: 'f-cat', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: `All categories (${ALL_CATS.length})` }),
      ALL_CATS.map((c) => el('option', { value: c.name, text: `${c.name} (${c.count})`, selected: state.category === c.name }))
    );
    catSel.addEventListener('change', () => { state.category = catSel.value; syncUrlParams(); renderMainBody(); });

    const chSel = el('select', { id: 'f-chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: `All chains (${ALL_CHAINS.length})` }),
      ALL_CHAINS.map((c) => el('option', { value: c.name, text: `${c.name} (${c.count})`, selected: state.chain === c.name }))
    );
    chSel.addEventListener('change', () => { state.chain = chSel.value; syncUrlParams(); renderMainBody(); });

    const sortSel = el('select', { id: 'f-sort', 'aria-label': 'Sort pre-token board' },
      [['implied', 'Implied value'], ['tvl', 'TVL (USD)'], ['growth', '7d TVL change'], ['age', 'Protocol age'], ['name', 'Name (A-Z)']]
        .map(([v, t]) => el('option', { value: v, text: t, selected: state.sort === v }))
    );
    sortSel.addEventListener('change', () => { state.sort = sortSel.value; state.dir = state.sort === 'name' ? 1 : -1; syncUrlParams(); renderMainBody(); });

    const countTxt = state.tab === 'pre-token'
      ? `${preN} of ${DATA.board_size} pre-token protocols`
      : `${liveN} of ${DATA.live_size} live-token protocols`;

    return el('section', { class: 'box', 'aria-label': 'View and filter controls' },
      el('div', { class: 'row-between' },
        el('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Protocol views' },
          el('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(state.tab === 'pre-token'), onclick: () => { state.tab = 'pre-token'; syncUrlParams(); render(); } },
            'Pre-token board', el('span', { class: 'tab-n', text: String(DATA.board_size) })),
          el('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(state.tab === 'live'), onclick: () => { state.tab = 'live'; syncUrlParams(); render(); } },
            'Live tokens', el('span', { class: 'tab-n', text: String(DATA.live_size) }))
        ),
        el('div', { class: 'status-row' },
          el('span', { class: 'res-count', id: 'res-count' }, 'Showing ', el('strong', { text: countTxt })),
          el('button', { type: 'button', id: 'clear-btn', class: `btn btn-sm on-cyan${isFiltered() ? '' : ' hide'}`, text: 'Clear filters', onclick: resetFilters })
        )
      ),
      el('div', { class: 'filters' },
        el('div', { class: 'field' }, el('label', { for: 'f-q', text: 'Search' }), qIn),
        el('div', { class: 'field' }, el('label', { for: 'f-cat', text: 'Category' }), catSel),
        el('div', { class: 'field' }, el('label', { for: 'f-chain', text: 'Chain' }), chSel),
        el('div', { class: 'field' }, el('label', { for: 'f-sort', text: 'Sort by' }), sortSel),
        el('button', {
          type: 'button',
          class: `btn${state.watchlistOnly ? ' on-amber' : ''}`,
          'aria-pressed': String(state.watchlistOnly),
          text: state.watchlistOnly ? 'Watchlist only: ON' : `Watchlist only (${DATA.watchlist_size})`,
          onclick: () => { state.watchlistOnly = !state.watchlistOnly; syncUrlParams(); render(); },
        })
      )
    );
  }

  function sliderCard(id, label, key, min, max, step) {
    const val = state.params[key];
    const num = el('input', { type: 'number', class: 'sl-num', id: `${id}-n`, min, max, step, value: val.toFixed(2), 'aria-label': `${label} value` });
    const rng = el('input', { type: 'range', id, min, max, step, value: val });
    const apply = (raw) => {
      const v = parseFloat(raw);
      if (!isFinite(v)) return;
      state.params[key] = Math.round(Math.min(max, Math.max(min, v)) * 1000) / 1000;
      rng.value = state.params[key];
      num.value = state.params[key].toFixed(2);
      renderMainBody();
    };
    rng.addEventListener('input', () => apply(rng.value));
    num.addEventListener('change', () => apply(num.value));
    return el('div', { class: 'sl-card' },
      el('div', { class: 'row-between' }, el('label', { for: id, text: label }), num),
      rng
    );
  }

  const sandboxReadout = (m) => [
    'base=', el('strong', { text: m.base_multiple.toFixed(2) }),
    ' · growth_w=', el('strong', { text: m.growth_weight.toFixed(2) }),
    ' · chain_w=', el('strong', { text: m.chain_breadth_weight.toFixed(2) }),
    ' · cat_span=', el('strong', { text: `${m.category_rate_floor.toFixed(2)}..${(m.category_rate_floor + m.category_rate_range).toFixed(2)}` }),
  ];

  function buildSandbox() {
    const mod = isSandboxModified();
    return el('section', { class: `box${mod ? ' mod' : ''}`, id: 'sb-box', 'aria-label': 'Interactive model sandbox' },
      el('div', { class: 'row-between' },
        el('div', { class: 'sb-title' },
          el('h2', { text: 'Model Sandbox' }),
          el('span', { class: 'sb-readout', id: 'sb-readout' }, sandboxReadout(activeModel()))
        ),
        el('button', { type: 'button', id: 'sb-reset', class: `btn btn-sm${mod ? ' on-amber' : ''}`, text: 'Reset defaults', onclick: resetSandbox })
      ),
      el('div', { class: 'sb-grid' },
        sliderCard('sb-base', 'Base Multiple', 'base_multiple', 0.05, 1.00, 0.01),
        sliderCard('sb-growth', 'Growth Weight', 'growth_weight', 0.00, 1.50, 0.05),
        sliderCard('sb-chain', 'Chain Factor', 'chain_breadth_weight', 0.00, 0.20, 0.01),
        sliderCard('sb-cat', 'Category Factor', 'category_rate_range', 0.00, 1.00, 0.05)
      )
    );
  }

  function sortTh(key, label, right) {
    const on = state.sort === key;
    return el('th', { scope: 'col', class: right ? 'num' : null, 'aria-sort': on ? (state.dir < 0 ? 'descending' : 'ascending') : 'none' },
      el('button', {
        type: 'button',
        class: `sort-btn${on ? ' sorted' : ''}`,
        onclick: () => {
          if (state.sort === key) state.dir = -state.dir;
          else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
          syncUrlParams(); renderMainBody();
        },
      }, label + (on ? (state.dir < 0 ? ' ↓' : ' ↑') : ''))
    );
  }

  function buildPreTokenTable(list) {
    if (!list.length) {
      return el('section', { class: 'tpanel' },
        el('div', { class: 'empty' },
          el('h3', { text: 'No pre-token protocols match these filters' }),
          el('p', { class: 'muted-sm', text: 'Clear search, category, chain, or watchlist filters to view the full board.' }),
          el('button', { type: 'button', class: 'btn on-cyan', text: 'Reset all filters', onclick: resetFilters })
        )
      );
    }

    const maxImp = Math.max(1, ...list.map((it) => it.calc.implied));
    const mod = isSandboxModified();
    const tbody = el('tbody', null, list.map((it) => {
      const r = it.row, rk = it.liveRank;
      const rkCls = rk <= 3 ? 'rk top3' : rk <= 10 ? 'rk top10' : 'rk';
      const delta = mod && it.rankDelta !== 0 && el('span', { class: `rk-d ${it.rankDelta > 0 ? 'up' : 'dn'}`, text: `${it.rankDelta > 0 ? '+' : ''}${it.rankDelta}` });
      const barW = Math.max(4, Math.round((it.calc.implied / maxImp) * 100));

      return el('tr', {
        class: `click${rk <= 3 ? ' top3-row' : ''}`,
        tabindex: '0',
        'aria-label': `Rank ${rk} ${r.name}, implied ${fmtUsd(it.calc.implied)}. Open detail and farm plan.`,
        onclick: () => openDetail(r.slug),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } },
      },
        el('td', null, el('div', { class: 'rk-wrap' }, el('span', { class: rkCls, text: `#${rk}` }), delta)),
        el('td', null, el('div', { class: 'pcell' },
          el('div', { class: 'pname-row' },
            el('span', { class: 'pname', text: r.name }),
            el('span', { class: `tag ${r.on_watchlist ? 'tag-w' : 'tag-e'}`, text: r.on_watchlist ? 'Watchlist' : 'Early' })
          ),
          el('span', { class: 'pslug', text: r.slug })
        )),
        el('td', null, el('span', { class: 'tag tag-c', text: r.category || 'Uncategorized' })),
        el('td', null, chainsEl(r.chains)),
        el('td', { class: 'mono num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: `mono num ${pctCls(r.change_7d)}`, text: fmtPct(r.change_7d) }),
        el('td', { class: 'mono num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num' },
          el('div', { class: 'imp' },
            el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { class: rk <= 3 ? 'top3' : null, style: `width:${barW}%` })),
            el('span', { class: 'imp-v', text: fmtUsd(it.calc.implied) })
          )
        )
      );
    }));

    return el('section', { class: 'tpanel', 'aria-label': 'Ranked pre-token protocols' },
      el('div', { class: 'twrap' },
        el('table', null,
          el('caption', { text: `Pre-token board (${list.length} shown) — click or press Enter on any row for full radar-2 valuation breakdown and 6-step farm plan.` }),
          el('thead', null, el('tr', null,
            sortTh('implied', 'Rank', false),
            sortTh('name', 'Protocol', false),
            el('th', { scope: 'col', text: 'Category' }),
            el('th', { scope: 'col', text: 'Chains' }),
            sortTh('tvl', 'TVL', true),
            sortTh('growth', '7d %', true),
            sortTh('age', 'Age', true),
            sortTh('implied', 'Implied Value', true)
          )),
          tbody
        )
      )
    );
  }

  function buildLiveTable(list) {
    if (!list.length) {
      return el('section', { class: 'tpanel' },
        el('div', { class: 'empty' },
          el('h3', { text: 'No live-token protocols match these filters' }),
          el('p', { class: 'muted-sm', text: 'Reset filters to inspect the separated live-token benchmark table.' }),
          el('button', { type: 'button', class: 'btn on-cyan', text: 'Reset all filters', onclick: resetFilters })
        )
      );
    }

    const tbody = el('tbody', null, list.map((r, i) => {
      const ratio = r.mcap_usd && r.tvl_usd > 0 ? `${(r.mcap_usd / r.tvl_usd).toFixed(2)}x` : 'n/a';
      return el('tr', null,
        el('td', { class: 'mono', text: String(i + 1) }),
        el('td', null, el('div', { class: 'pcell' },
          el('div', { class: 'pname-row' },
            el('span', { class: 'pname', text: r.name }),
            r.symbol && el('span', { class: 'tag tag-l', text: r.symbol })
          ),
          el('span', { class: 'pslug', text: r.slug })
        )),
        el('td', null, el('span', { class: 'tag tag-c', text: r.category || 'Uncategorized' })),
        el('td', null, chainsEl(r.chains)),
        el('td', { class: 'mono num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'mono num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'mono num', text: ratio }),
        el('td', { class: `mono num ${pctCls(r.change_7d)}`, text: fmtPct(r.change_7d) })
      );
    }));

    return el('section', { class: 'tpanel', 'aria-label': 'Live-token protocols reference table' },
      el('div', { class: 'twrap' },
        el('table', null,
          el('caption', { text: `Live tokens (${list.length} shown) — these protocols already trade, so market cap is observed directly and excluded from the pre-token radar.` }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col', text: '#' }),
            el('th', { scope: 'col', text: 'Protocol' }),
            el('th', { scope: 'col', text: 'Category' }),
            el('th', { scope: 'col', text: 'Chains' }),
            el('th', { scope: 'col', class: 'num', text: 'TVL' }),
            el('th', { scope: 'col', class: 'num', text: 'Market Cap' }),
            el('th', { scope: 'col', class: 'num', text: 'MCap / TVL' }),
            el('th', { scope: 'col', class: 'num', text: '7d %' })
          )),
          tbody
        )
      )
    );
  }

  const kv = (k, v, cls) => el('div', { class: `kv${cls ? ` ${cls}` : ''}` }, el('span', { class: 'kv-k', text: k }), el('span', { class: 'kv-v', text: v }));
  const bdRow = (title, expr, val, tot) => el('div', { class: `bd-row${tot ? ' tot' : ''}` },
    el('div', { class: 'bd-l' }, el('strong', { text: title }), el('span', { text: expr })),
    el('span', { class: 'bd-n', text: val })
  );

  function buildDetailView(allScored) {
    const idx = allScored.findIndex((it) => it.row.slug === state.detail);
    if (idx < 0) {
      return el('section', { class: 'tpanel' },
        el('div', { class: 'empty' },
          el('h3', { text: `Protocol not found: ${state.detail}` }),
          el('p', { class: 'muted-sm', text: 'That slug is not present in the pre-token radar board.' }),
          el('button', { type: 'button', class: 'btn on-cyan', text: 'Back to Pre-token board', onclick: closeDetail })
        )
      );
    }

    const it = allScored[idx], r = it.row, c = it.calc, m = activeModel();
    const defCalc = computeImpliedValue(r, DEF);
    const mod = isSandboxModified(), ok = defCalc.implied === r.implied_value_usd;
    const prev = idx > 0 ? allScored[idx - 1] : null;
    const next = idx + 1 < allScored.length ? allScored[idx + 1] : null;
    const catPct = `${(c.catRate * 100).toFixed(1)}%`;
    const catDesc = c.catStat ? `${c.catStat.tokenized}/${c.catStat.total} tokenized (${catPct})` : catPct;

    return el('section', { class: 'stack', 'aria-label': `Protocol detail for ${r.name}` },
      el('div', { class: 'row-between' },
        el('button', { type: 'button', class: 'btn on-cyan', text: '<- Back to Pre-token board', onclick: closeDetail }),
        el('div', { class: 'status-row' },
          prev && el('button', { type: 'button', class: 'btn btn-sm', text: `Prev: #${prev.liveRank} ${prev.row.name}`, onclick: () => openDetail(prev.row.slug) }),
          next && el('button', { type: 'button', class: 'btn btn-sm', text: `Next: #${next.liveRank} ${next.row.name}`, onclick: () => openDetail(next.row.slug) })
        )
      ),
      el('div', { class: 'row-between d-hero' },
        el('div', { class: 'd-hero-l' },
          el('div', { class: 'status-row' },
            el('span', { class: it.liveRank <= 3 ? 'rk top3' : 'rk top10', text: `Rank #${it.liveRank} of ${DATA.board_size}` }),
            el('span', { class: `tag ${r.on_watchlist ? 'tag-w' : 'tag-e'}`, text: r.on_watchlist ? `Watchlist (>= ${fmtUsd(DATA.floor_usd)})` : `Early Radar (< ${fmtUsd(DATA.floor_usd)})` }),
            el('span', { class: 'tag tag-c', text: r.category || 'Uncategorized' })
          ),
          el('h2', { text: r.name }),
          el('div', { class: 'status-row muted-sm' },
            el('span', { class: 'mono', text: `slug: ${r.slug}` }),
            el('span', { text: `· No token recorded on DefiLlama · ${(r.chains || []).length} chain${(r.chains || []).length === 1 ? '' : 's'}` })
          )
        ),
        el('div', { class: 'd-hero-r' },
          el('div', { class: 'h-met' },
            el('span', { class: 'h-met-k', text: 'Snapshot TVL' }),
            el('span', { class: 'h-met-v amber', text: fmtUsd(r.tvl_usd) }),
            el('span', { class: `muted-sm ${pctCls(r.change_7d)}`, text: `7d change: ${fmtPct(r.change_7d)}` })
          ),
          el('div', { class: 'h-met' },
            el('span', { class: 'h-met-k', text: mod ? 'Sandbox Implied Value' : 'Implied Launch Value' }),
            el('span', { class: 'h-met-v', text: fmtUsd(c.implied) }),
            el('span', { class: 'muted-sm mono', text: fmtExact(c.implied) })
          )
        )
      ),
      el('div', { class: 'd-grid' },
        el('div', { class: 'stack' },
          el('article', { class: 'card' },
            el('div', { class: 'row-between card-hd' }, el('h3', { text: 'Protocol Snapshot Record' }), el('span', { class: 'chip', text: `as of ${DATA.as_of}` })),
            el('div', { class: 'kv-grid' },
              kv('Slug', r.slug),
              kv('Category', r.category || 'Uncategorized'),
              kv('TVL (USD)', fmtExact(r.tvl_usd)),
              kv('7d TVL Change', fmtPct(r.change_7d)),
              kv('First Listed', r.listed_at || 'Unreported'),
              kv('Age Without Token', r.age_days != null ? `${r.age_days} days (${fmtAge(r.age_days)})` : `Unknown (uses ${m.unknown_age_days}d)`),
              kv('Recorded Token / MCap', 'None recorded (null)'),
              kv('Board Tier', `${r.on_watchlist ? 'Watchlist' : 'Early Radar'} (Rank #${r.rank})`),
              kv(`Active Chains (${(r.chains || []).length})`, r.chains && r.chains.length ? r.chains.join(', ') : 'Unreported', 'full')
            )
          ),
          el('article', { class: 'card' },
            el('div', { class: 'row-between card-hd' }, el('h3', { text: `Valuation Breakdown (${DATA.model_version})` }), el('span', { class: 'pill-ver', text: mod ? 'sandbox' : 'default' })),
            el('div', { class: 'bd-list' },
              bdRow('Base Valuation', `${fmtUsd(r.tvl_usd)} * ${m.base_multiple.toFixed(2)} FDV/TVL anchor`, fmtUsd(c.base)),
              bdRow('Growth Multiplier', `1 + clamp(${fmtPct(r.change_7d)})/100 * ${m.growth_weight.toFixed(2)}`, `${c.growthMult.toFixed(4)}x`),
              bdRow('Maturity Multiplier', `${m.maturity_floor} + min(${c.ageEff}d,${m.maturity_days}d)/${m.maturity_days} * ${m.maturity_range}`, `${c.maturityMult.toFixed(4)}x`),
              bdRow('Chain Breadth Multiplier', `1 + ${m.chain_breadth_weight.toFixed(2)} * ln(1 + ${c.chainCount} chains)`, `${c.chainMult.toFixed(4)}x`),
              bdRow('Category Token-Rate Multiplier', `${m.category_rate_floor.toFixed(2)} + ${m.category_rate_range.toFixed(2)} * ${catDesc}`, `${c.categoryMult.toFixed(4)}x`),
              bdRow('Recomputed Implied Value', 'round(base * growth * maturity * chain * category)', fmtExact(c.implied), true)
            ),
            el('div', { class: `vnote${mod ? ' sb' : ''}` },
              mod
                ? `Sandbox active: baseline board.json value is ${fmtExact(r.implied_value_usd)} (#${r.rank}); live value is ${fmtExact(c.implied)} (#${it.liveRank}).`
                : (ok ? `Verified in-page: computeImpliedValue() matches board.json exactly (${fmtExact(r.implied_value_usd)}).` : `Mismatch: page ${fmtExact(defCalc.implied)} vs board ${fmtExact(r.implied_value_usd)}`)
            )
          )
        ),
        el('article', { class: 'card' },
          el('div', { class: 'row-between card-hd' },
            el('h3', { text: '6-Step Concrete Farm Plan' }),
            el('span', { class: 'chip', text: `${(r.chains && r.chains[0]) || 'Primary chain'} · ${r.category || 'DeFi'}` })
          ),
          el('div', { class: 'plan-kpis' },
            el('div', { class: 'pkpi' }, el('span', { text: 'Capital Tier' }), el('strong', { text: `${capitalTier(r.tvl_usd)} USDC` })),
            el('div', { class: 'pkpi' }, el('span', { text: 'Min Hold Window' }), el('strong', { text: holdWindow(r.age_days) })),
            el('div', { class: 'pkpi' }, el('span', { text: 'Plan Steps' }), el('strong', { text: `${(r.farm_steps || []).length} quantified` }))
          ),
          el('ol', { class: 'steps' },
            (r.farm_steps || []).map((raw, i) => {
              const p = parseFarmStep(raw);
              return el('li', { class: 'step' },
                el('span', { class: 'step-i', text: `0${i + 1}` }),
                el('div', { class: 'step-b' },
                  el('p', { class: 'step-a', text: p.action }),
                  el('div', { class: 'step-m' },
                    p.cost && el('span', { class: 'sp cost', text: `Cost: ${p.cost}` }),
                    p.time && el('span', { class: 'sp time', text: `Time: ${p.time}` })
                  )
                )
              );
            })
          )
        )
      )
    );
  }

  function buildFooter() {
    return el('footer', { class: 'row-between foot' },
      el('span', { text: `Token Radar (${DATA.model_version}) · Sealed DefiLlama snapshot ${DATA.as_of} · ${DATA.total_protocols} protocols inspected` }),
      el('span', { text: 'Built for make.fun · Offline static dashboard · Implied values are model estimates, not financial advice' })
    );
  }

  function renderMainBody() {
    const allScored = scoreAllRows();
    const pre = sortScored(filterScored(allScored));
    const live = filterLive(DATA.live || []);
    const m = activeModel(), mod = isSandboxModified();

    const statsSlot = document.getElementById('stats-slot');
    if (statsSlot) { statsSlot.textContent = ''; statsSlot.appendChild(buildStatsStrip(allScored)); }
    const hf = document.getElementById('header-formula');
    if (hf) hf.textContent = formulaText(m);
    const ro = document.getElementById('sb-readout');
    if (ro) { ro.textContent = ''; sandboxReadout(m).forEach((n) => ro.appendChild(typeof n === 'string' ? document.createTextNode(n) : n)); }
    const sb = document.getElementById('sb-box');
    if (sb) sb.className = `box${mod ? ' mod' : ''}`;
    const sr = document.getElementById('sb-reset');
    if (sr) sr.className = `btn btn-sm${mod ? ' on-amber' : ''}`;
    const cb = document.getElementById('clear-btn');
    if (cb) cb.className = `btn btn-sm on-cyan${isFiltered() ? '' : ' hide'}`;
    const rc = document.getElementById('res-count');
    if (rc) {
      rc.textContent = '';
      rc.appendChild(document.createTextNode('Showing '));
      rc.appendChild(el('strong', { text: state.tab === 'pre-token' ? `${pre.length} of ${DATA.board_size} pre-token protocols` : `${live.length} of ${DATA.live_size} live-token protocols` }));
    }
    const ts = document.getElementById('table-slot');
    if (ts) { ts.textContent = ''; ts.appendChild(state.tab === 'pre-token' ? buildPreTokenTable(pre) : buildLiveTable(live)); }
  }

  function render() {
    const allScored = scoreAllRows();
    const pre = sortScored(filterScored(allScored));
    const live = filterLive(DATA.live || []);

    root.textContent = '';
    root.appendChild(buildHeader());
    const main = el('main', { id: 'main-content', class: 'stack', tabindex: '-1' });
    if (state.detail) {
      main.appendChild(buildDetailView(allScored));
    } else {
      main.appendChild(el('div', { id: 'stats-slot' }, buildStatsStrip(allScored)));
      main.appendChild(buildControls(pre.length, live.length));
      if (state.tab === 'pre-token') main.appendChild(buildSandbox());
      main.appendChild(el('div', { id: 'table-slot' }, state.tab === 'pre-token' ? buildPreTokenTable(pre) : buildLiveTable(live)));
    }
    root.appendChild(main);
    root.appendChild(buildFooter());
  }

  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.detail) closeDetail(); });
  readUrlParams();
  render();
})();
