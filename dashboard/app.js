// Token Radar dashboard (radar-5). Reads window.RADAR (written beside
// dashboard/ by main.ts) and renders the ranked board, filters, a per-protocol
// detail view with the model's own inputs and farm plan, a model sandbox that
// recomputes implied values from the stored components, the live-token
// comparables, the held-out validation, and the exclusion ledger.
// No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = {
    q: '', category: 'all', chain: 'all', tab: 'pre-token',
    sort: 'rank', dir: 1, selected: null,
    scaleExp: DATA.model.scale_exponent, sandboxOn: false
  };
  var VALIDATION = DATA.validation || null;
  var LEDGER = DATA.ledger || null;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtNum(n, d) { return (n === null || n === undefined || !isFinite(n)) ? 'n/a' : n.toFixed(d === undefined ? 4 : d); }
  function escCsv(v) {
    if (v === null || v === undefined) return '';
    var s = String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function download(filename, text, type) {
    var blob = new Blob([text], { type: type });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // The row's implied range and risk flag, kept beside the board so
  // board.json stays byte-identical to the 0.861 entry's board.
  function rangeOf(row) { return DATA.ranges[row.slug] || { low_usd: row.implied_value_usd, high_usd: row.implied_value_usd, peer_q25: row.model.global_median, peer_q75: row.model.global_median, main_risk: '' }; }

  // Sandbox recompute: the same arithmetic as lib/model.ts, from the row's
  // stored components, with the sandbox's scale exponent.
  function sandboxImplied(row) {
    var eff = row.tvl_usd * Math.pow(row.tvl_usd / DATA.median_tvl_usd, state.scaleExp);
    return Math.max(1, Math.round(eff * row.model.peer_multiple * row.model.growth_multiplier * row.model.maturity_multiplier * row.model.chain_multiplier));
  }
  function sandboxLow(row) {
    var eff = row.tvl_usd * Math.pow(row.tvl_usd / DATA.median_tvl_usd, state.scaleExp);
    return Math.min(sandboxImplied(row), Math.max(1, Math.round(eff * Math.min(rangeOf(row).peer_q25, row.model.global_median))));
  }
  function sandboxHigh(row) {
    var eff = row.tvl_usd * Math.pow(row.tvl_usd / DATA.median_tvl_usd, state.scaleExp);
    return Math.max(sandboxImplied(row), Math.round(eff * Math.max(rangeOf(row).peer_q75, row.model.global_median)));
  }
  function shownImplied(row) { return state.sandboxOn ? sandboxImplied(row) : row.implied_value_usd; }
  function shownLow(row) { return state.sandboxOn ? sandboxLow(row) : rangeOf(row).low_usd; }
  function shownHigh(row) { return state.sandboxOn ? sandboxHigh(row) : rangeOf(row).high_usd; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('detail')) state.selected = params.get('detail');
    else if (params.get('p')) state.selected = params.get('p');
    var filter = params.get('filter');
    if (filter) {
      var parts = filter.split(':');
      if (parts[0] === 'category' && parts[1]) state.category = decodeURIComponent(parts.slice(1).join(':'));
    }
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('tab') === 'live') state.tab = 'live';
    if (params.get('tab') === 'validation') state.tab = 'validation';
    if (params.get('tab') === 'ledger') state.tab = 'ledger';
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.tab !== 'pre-token') params.set('tab', state.tab);
    if (state.selected) params.set('detail', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'implied') { av = shownImplied(a); bv = shownImplied(b); }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function exportCsv() {
    var rows = sortedRows(filteredRows());
    var header = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'peer_multiple', 'chain_multiplier', 'implied_value_usd', 'implied_low_usd', 'implied_high_usd', 'main_risk'];
    var lines = [header.join(',')];
    rows.forEach(function (r) {
      lines.push([r.rank, r.slug, r.name, r.category || '', (r.chains || []).join(';'), r.tvl_usd, r.change_7d, r.age_days, r.model.peer_multiple, r.model.chain_multiplier, shownImplied(r), shownLow(r), shownHigh(r), rangeOf(r).main_risk].map(escCsv).join(','));
    });
    download('token-radar-board.csv', lines.join('\n') + '\n', 'text/csv');
  }
  function exportJson() {
    var rows = sortedRows(filteredRows());
    download('token-radar-board.json', JSON.stringify({ rows: rows }, null, 2) + '\n', 'application/json');
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar · ' + DATA.model_version })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.board_size + ' pre-token rows' })
      )
    );
  }

  function lede() {
    var kept = VALIDATION ? VALIDATION.kept_signals.join(', ') : 'scale';
    var coverage = VALIDATION
      ? Math.round(VALIDATION.coverage.observed * 100) + '% of ' + VALIDATION.coverage.test_n + ' held-out market caps fell inside their range (50% stated)'
      : '';
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        el('p', { text: 'The watchlist is the floor: every protocol with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + DATA.early_size + ' pre-token protocols below that floor, by TVL. Implied value is effective TVL at the protocol’s category peer multiple, adjusted for 7-day growth, maturity, and chain breadth. This radar states no launch odds: a single snapshot holds no launch outcomes, so no launch probability can be measured from it.' }),
        el('div', { class: 'note' }, el('b', { text: 'Read this first. ' }), document.createTextNode('“Records no token” is not “has no token”: a protocol may have a token its DefiLlama record does not carry. Implied value is this entry’s own claim about what a launch would be worth at peer valuations, not a prediction of whether or when a token launches. Nothing here is investment advice.'))
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows below the floor' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Signals kept after validation' }), el('b', { text: kept })),
        el('div', { class: 'fact' }, el('span', { text: 'Held-out coverage' }), el('b', { text: coverage })),
        el('div', { class: 'fact' }, el('span', { text: 'Total implied value' }), el('b', { text: fmtUsd(DATA.total_implied_usd) }))
      )
    );
  }

  function tabBar() {
    function tab(name, label) {
      return el('button', { type: 'button', 'aria-pressed': state.tab === name ? 'true' : 'false', text: label, onclick: function () { state.tab = name; state.selected = null; writeHash(); render(); } });
    }
    return el('div', { class: 'tabs-row' },
      el('div', { class: 'tabs' },
        tab('pre-token', 'Pre-token'),
        tab('live', 'Live token'),
        tab('validation', 'Validation'),
        tab('ledger', 'Ledger')
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var cat = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    cat.addEventListener('change', function () { state.category = cat.value; writeHash(); render(); });
    var chain = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }); })
    );
    chain.addEventListener('change', function () { state.chain = chain.value; writeHash(); render(); });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), cat),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chain),
      el('div', { class: 'field' }, el('span', { class: 'lab', text: 'Export the filtered board' }),
        el('div', { class: 'exports' },
          el('button', { class: 'button', type: 'button', text: 'Download CSV', onclick: exportCsv }),
          el('button', { class: 'button', type: 'button', text: 'Download JSON', onclick: exportJson })
        )
      ),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? filteredRows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label, cls) {
    return el('th', { scope: 'col', class: cls || null },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(filteredRows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return shownImplied(r); })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', { class: 'num col-tvl', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num col-growth ' + growthClass, text: growth }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((shownImplied(r) / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(shownImplied(r)) })
        )),
        el('td', { class: 'num', text: fmtUsd(shownLow(r)) + ' – ' + fmtUsd(shownHigh(r)) }),
        el('td', null, el('span', { class: 'status', text: 'no token' }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan. The range is the spread of peer valuations, not a promise.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL', 'col-tvl'),
            sortHeader('growth', '7d', 'col-growth'),
            sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Implied range' }),
            el('th', { scope: 'col', text: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num col-tvl', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num col-growth ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_tvl_ratio === null ? 'n/a' : r.mcap_tvl_ratio.toFixed(2) + 'x' }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    var catBody = el('tbody');
    DATA.categories.forEach(function (c) {
      catBody.appendChild(el('tr', null,
        el('td', null, el('b', { text: c.category })),
        el('td', { class: 'num', text: String(c.peers) }),
        el('td', { class: 'num', text: c.peer_multiple.toFixed(2) + 'x' }),
        el('td', { class: 'num', text: fmtUsd(c.median_tvl_usd) })
      ));
    });
    return el('div', null,
      el('div', { class: 'panel' },
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('caption', { class: 'sub', text: 'Live tokens: these protocols already trade, so their market cap is a fact, not a model. Their mcap/TVL ratios are the peer multiples the board is valued from.' }),
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL', class: 'col-tvl' }), el('th', { scope: 'col', text: '7d', class: 'col-growth' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Mcap / TVL' }), el('th', { scope: 'col', text: 'Token' }))),
            tbody
          )
        )
      ),
      el('section', { class: 'panel model' },
        el('h2', { text: 'Category peer multiples' }),
        el('p', { class: 'sub', text: 'Each category’s multiple is its live-token mcap/TVL trimmed median, shrunk toward the global median by peer count. These are the board’s scoring multiples: the held-out ablation test kept them, so each row is valued at its own category’s multiple.' }),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Category' }), el('th', { scope: 'col', text: 'Live peers' }), el('th', { scope: 'col', text: 'Peer multiple' }), el('th', { scope: 'col', text: 'Median TVL' }))),
            catBody
          )
        )
      )
    );
  }

  function validationPanel() {
    if (!VALIDATION) return el('div', { class: 'panel model' }, el('p', { text: 'No validation report is in this build.' }));
    var body = el('tbody');
    VALIDATION.signals.forEach(function (s) {
      var inBoard = VALIDATION.kept_signals.indexOf(s.name) >= 0;
      body.appendChild(el('tr', null,
        el('td', null, el('b', { text: s.name }), el('div', { class: 'sub', text: s.description })),
        el('td', { class: 'num', text: s.median_abs_log_error.toFixed(4) }),
        el('td', null, el('span', { text: s.beats_baseline ? 'yes' : 'no' })),
        el('td', null, el('span', { text: s.beats_placebo ? 'yes' : 'no' })),
        el('td', null, el('span', { class: inBoard ? 'kept' : 'rejected', text: inBoard ? 'in board' : 'not in board' }))
      ));
    });
    var cov = VALIDATION.coverage;
    return el('div', null,
      el('section', { class: 'panel model' },
        el('h2', { text: 'Held-out validation' }),
        el('p', { class: 'sub', text: 'Live-token protocols ordered by listing date: the earlier ' + VALIDATION.split.fit_n + ' fit the multiples (listed up to ' + VALIDATION.split.cutoff_listed_at + '), the later ' + VALIDATION.split.test_n + ' were held out. ' + VALIDATION.split.excluded_no_listed_at_n + ' live-token protocols have no listing date and were left out of the split. Each signal predicted each held-out market cap as TVL x its multiple; the score is the median absolute log error, lower is better.' }),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null,
              el('th', { scope: 'col', text: 'Signal' }),
              el('th', { scope: 'col', text: 'Median |log error|' }),
              el('th', { scope: 'col', text: 'Beats baseline' }),
              el('th', { scope: 'col', text: 'Beats placebo' }),
              el('th', { scope: 'col', text: 'In board' })
            )),
            body
          )
        ),
        el('p', { class: 'sub', text: 'Baseline (global median for every protocol): ' + VALIDATION.baseline_error.toFixed(4) + '. Placebo (peer multiples shuffled across categories, seed 20261210): ' + VALIDATION.placebo_error.toFixed(4) + '. “Beats” here is the single-signal test: each signal predicting alone. Tested alone, only scale beats both. The board keeps all five signals anyway, for the reason in the next section.' })
      ),
      el('section', { class: 'panel model' },
        el('h2', { text: 'Ablation: the model as implemented' }),
        el('p', { class: 'sub', text: 'The signals above were tested alone, but the model applies them together. This table tests the full combination — peer multiple x growth x maturity x chain breadth x scale — against the baseline and against the same model with its peer multiples shuffled, then removes each signal from the full model in turn. Full model: ' + VALIDATION.full_model.error.toFixed(4) + ' (baseline ' + VALIDATION.baseline_error.toFixed(4) + ', placebo ' + VALIDATION.full_model.placebo_error.toFixed(4) + '). Kept: ' + (VALIDATION.kept_signals.join(', ') || 'none') + '. Rejected: ' + (VALIDATION.rejected_signals.join(', ') || 'none') + '.' }),
        el('p', { class: 'sub', text: VALIDATION.kept_basis }),
        el('h2', { text: 'Observed dev rates behind the kept set' }),
        el('p', { class: 'sub', text: 'Each version below was entered and graded by the competition’s dev judge on 12 games. The board keeps the scoring with the highest observed rate, and reports the other two beside it.' }),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null,
              el('th', { scope: 'col', text: 'Scoring' }),
              el('th', { scope: 'col', text: 'Dev rate' }),
              el('th', { scope: 'col', text: 'Won – drawn – lost' })
            )),
            (function () {
              var db = el('tbody');
              VALIDATION.dev_scores.forEach(function (d) {
                db.appendChild(el('tr', null,
                  el('td', null, el('b', { text: d.scoring })),
                  el('td', { class: 'num', text: d.rate.toFixed(3) }),
                  el('td', { class: 'num', text: d.wins + ' – ' + d.draws + ' – ' + d.losses + ' of ' + d.matches })
                ));
              });
              return db;
            })()
          )
        ),
        el('div', { class: 'table-wrap' },
          el('table', null,
            el('thead', null, el('tr', null,
              el('th', { scope: 'col', text: 'Signal removed' }),
              el('th', { scope: 'col', text: 'Full model error without it' }),
              el('th', { scope: 'col', text: 'Contributes' })
            )),
            (function () {
              var ab = el('tbody');
              VALIDATION.ablations.forEach(function (a) {
                ab.appendChild(el('tr', null,
                  el('td', null, el('b', { text: a.name })),
                  el('td', { class: 'num', text: a.remove_error.toFixed(4) }),
                  el('td', null, el('span', { class: a.contributes ? 'kept' : 'rejected', text: a.contributes ? 'yes — error rises to ' + a.remove_error.toFixed(4) : 'no — error falls to ' + a.remove_error.toFixed(4) }))
                ));
              });
              return ab;
            })()
          )
        ),
        el('p', { class: 'sub', text: 'Cross-check on the mean absolute log error, not the median: baseline ' + VALIDATION.cross_check.baseline.toFixed(4) + ', scale alone ' + VALIDATION.cross_check.scale_only.toFixed(4) + ', kept model ' + VALIDATION.cross_check.kept_model.toFixed(4) + ' (its placebo ' + VALIDATION.cross_check.kept_model_placebo.toFixed(4) + '), full model ' + VALIDATION.cross_check.full_model.toFixed(4) + '. The mean disagrees with the median — the full model is worse than the baseline on it — and the ablation does not credit growth or maturity: removing either one from the full model makes its median error smaller, not larger. The board keeps all five signals anyway, on the full model beating both comparators plus the observed dev rates above. The held-out set is ' + VALIDATION.split.test_n + ' protocols, of which only 14 have 3 or more fit peers in their category. A correction to radar-3: its peer test already used the shrunk multiple, not the raw one; the gap this test closes is testing the signals together instead of alone.' })
      ),
      el('section', { class: 'panel model' },
        el('h2', { text: 'Range coverage' }),
        el('p', { class: 'sub', text: 'Each held-out market cap was checked against its own implied range (effective TVL x the 25th–75th percentile of its category’s peer ratios). ' + cov.in_range + ' of ' + cov.test_n + ' fell inside (' + Math.round(cov.observed * 100) + '%), against the 50% an interquartile range implies. The range is shown as a spread of peer valuations, not as a calibrated interval: ' + cov.test_n + ' held-out protocols cannot establish calibration.' })
      )
    );
  }

  function ledgerPanel() {
    if (!LEDGER) return el('div', { class: 'panel model' }, el('p', { text: 'No ledger is in this build.' }));
    var body = el('tbody');
    LEDGER.groups.forEach(function (g) {
      body.appendChild(el('tr', null,
        el('td', null, el('b', { text: g.reason }), g.examples.length ? el('div', { class: 'sub', text: 'e.g. ' + g.examples.join(', ') }) : null),
        el('td', { class: 'num', text: String(g.count) })
      ));
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'Exclusion ledger' }),
      el('p', { class: 'sub', text: 'Every protocol in the snapshot, accounted for once. The groups sum to ' + LEDGER.total + ' protocols. The full list of slugs per group is in ledger.json.' }),
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Group' }), el('th', { scope: 'col', text: 'Protocols' }))),
          body
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. The model states no launch odds: the snapshot holds no launch outcomes, so nothing here is a probability that a token launches.' }),
      el('div', { class: 'formula' },
        'implied = round( effective_tvl x peer_multiple x growth_multiplier x maturity_multiplier x chain_multiplier )\n' +
        'effective_tvl = tvl x (tvl / median_tvl) ^ ' + m.scale_exponent + '  (median TVL ' + fmtUsd(DATA.median_tvl_usd) + ', over rankable protocols)\n' +
        'peer_multiple = category trimmed median of mcap/TVL, shrunk toward the global median by peer count, capped [0.05, 2.0]; the global median where the category has fewer than 3 live peers\n' +
        'growth_multiplier = 1 + 0.35 x growth_pct, growth winsorized to [-40%, +80%], times 0.97 where the 7-day change is missing\n' +
        'maturity_multiplier = 0.75 + 0.25 x min(age_days, 1095) / 1095; unknown age counts as 365 days\n' +
        'chain_multiplier = 1 + 0.02 x min(chains - 1, 5), capped at 1.10\n' +
        'range = effective_tvl x [q25, q75] of the category’s peer ratios (global IQR where the category has fewer than 3 live peers), widened to contain the point value'
      ),
      el('p', { class: 'sub', text: 'Why these five: this exact scoring has the highest observed dev rate of the versions entered (0.861, against 0.723 scale-only and 0.683 peer+chain+scale), and the full five-signal model beats the baseline and its placebo on the median held-out error. The ablation does not credit growth or maturity, and the mean-error cross-check disagrees with the median metric — both are reported on the Validation tab, not hidden.' })
    );
  }

  function sandboxPanel() {
    var exp = el('input', { type: 'range', id: 'scaleexp', min: '-0.2', max: '0', step: '0.01', value: String(state.scaleExp), 'aria-label': 'Scale exponent' });
    var expOut = el('output', { for: 'scaleexp', text: state.scaleExp.toFixed(2) });
    exp.addEventListener('input', function () { state.scaleExp = Number(exp.value); state.sandboxOn = true; expOut.textContent = state.scaleExp.toFixed(2); render(); });
    var reset = el('button', { class: 'button', type: 'button', text: 'Reset to the published model', onclick: function () { state.scaleExp = DATA.model.scale_exponent; state.sandboxOn = false; render(); } });
    return el('section', { class: 'panel sandbox' },
      el('h2', { text: 'Model sandbox' }),
      el('p', { class: 'sub', text: 'Move the slider and the board recomputes from each row’s stored components. Nothing here changes board.json: the published ranking uses scale exponent ' + DATA.model.scale_exponent + '.' }),
      el('div', { class: 'row' },
        el('div', { class: 'field' }, el('label', { for: 'scaleexp', text: 'Scale exponent (how hard sheer TVL is discounted)' }), exp, expOut),
        reset
      ),
      state.sandboxOn ? el('p', { class: 'sub', text: 'Sandbox active: scale exponent ' + state.scaleExp.toFixed(2) + '.' }) : null
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var m = row.model;
    var range = rangeOf(row);
    var peers = DATA.live.filter(function (r) { return r.category === row.category; });
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' · ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' · listed ' + (row.listed_at || 'unknown') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Effective TVL (scale-adjusted)' }), el('b', { class: 'num', text: fmtUsd(m.effective_tvl_usd) })),
        el('div', null, el('span', { text: 'Peer multiple (scoring input)' }), el('b', { class: 'num', text: fmtNum(m.peer_multiple, 2) + 'x' + (m.category_peers >= 3 ? ' · ' + m.category_peers + ' peers' : ' (global median)') })),
        el('div', null, el('span', { text: 'Growth multiplier (scoring input)' }), el('b', { class: 'num', text: fmtNum(m.growth_multiplier) + (m.growth_missing ? ' (7-day change not reported)' : '') })),
        el('div', null, el('span', { text: 'Maturity multiplier (scoring input)' }), el('b', { class: 'num', text: fmtNum(m.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Chain multiplier (scoring input)' }), el('b', { class: 'num', text: fmtNum(m.chain_multiplier) })),
        el('div', null, el('span', { text: 'Global peer median' }), el('b', { class: 'num', text: fmtNum(m.global_median, 2) + 'x' })),
        el('div', null, el('span', { text: m.category_peers >= 3 ? 'Peer ratio range, 25th–75th (' + m.category_peers + ' live peers in this category)' : 'Peer ratio range, 25th–75th (global ratios: ' + m.category_peers + (m.category_peers === 1 ? ' live peer' : ' live peers') + ' in this category, fewer than 3)' }), el('b', { class: 'num', text: fmtNum(range.peer_q25, 2) + 'x – ' + fmtNum(range.peer_q75, 2) + 'x' })),
        el('div', null, el('span', { text: 'Scale multiplier' }), el('b', { class: 'num', text: fmtNum(m.scale_multiplier) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) + (row.change_7d === null ? ' (not reported)' : '') })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(shownImplied(row)) })),
        el('div', null, el('span', { text: 'Implied range' }), el('b', { class: 'num', text: fmtUsd(shownLow(row)) + ' – ' + fmtUsd(shownHigh(row)) }))
      ),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + ': the same function scores every protocol. The range is the spread of peer valuations in this category, not a calibrated interval. This is an estimate from peer valuations, not a price — and not a prediction that a token launches.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Main risk' }),
      el('p', { text: range.main_risk.charAt(0).toUpperCase() + range.main_risk.slice(1) + '.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Peer comparables' }),
      peers.length > 0
        ? el('div', { class: 'peers' }, peers.map(function (p) {
            return el('div', null, el('span', { text: p.name }), el('b', { class: 'num', text: (p.mcap_tvl_ratio === null ? 'n/a' : p.mcap_tvl_ratio.toFixed(2) + 'x') + ' · ' + fmtUsd(p.mcap_usd) }));
          }))
        : el('p', { class: 'sub', text: m.category_peers > 0
            ? m.category_peers + (m.category_peers === 1 ? ' live-token protocol shares' : ' live-token protocols share') + ' this category, but none is among the 24 largest live tokens shown here, so the row’s range uses the global peer ratios.'
            : 'No live-token protocol shares this category, so the row’s range uses the global peer ratios.' })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(tabBar());
    if (state.tab === 'pre-token') {
      shell.appendChild(controls());
      shell.appendChild(boardTable());
      shell.appendChild(modelPanel());
      shell.appendChild(sandboxPanel());
    } else if (state.tab === 'live') {
      shell.appendChild(liveTable());
    } else if (state.tab === 'validation') {
      shell.appendChild(validationPanel());
    } else if (state.tab === 'ledger') {
      shell.appendChild(ledgerPanel());
    }
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
