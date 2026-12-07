// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/
// by main.ts) and renders the ranked board: a top-5 spotlight, a filterable
// and sortable table, a per-protocol detail drawer carrying the model's own
// inputs plus the protocol's farm plan, and the live-token set kept apart.
// No network anywhere: every byte on screen comes from data.js.

const RADAR = window.RADAR;
if (RADAR) {
  const board = document.getElementById('board');
  const view = { query: '', cat: 'all', chain: 'all', tab: 'pre-token', sortKey: 'implied', sortDir: -1, open: null };
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  /** Short money: $1.23B, $4.5M, $12K, or the full figure below a thousand. */
  function moneyShort(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    const size = Math.abs(n);
    if (size >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (size >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (size >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return money.format(n);
  }

  /** A weekly move with its sign: +3.42%, -0.50%, or n/a. */
  function pctLabel(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  /** An age in days as 1.2y past a year, 45d below it, unknown when absent. */
  function ageLabel(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  // The model in one place: the page rescores a row from the snapshot
  // figures and checks the number board.json carries, so the page's code
  // and the board's data are visibly the same arithmetic.
  function scoreRow(row, model) {
    const raw = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    const pinned = Math.max(model.growth_floor, Math.min(model.growth_cap, raw));
    const growth = 1 + (pinned / 100) * model.growth_weight;
    const age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    const capped = Math.max(0, Math.min(age, model.maturity_days));
    const maturity = model.maturity_floor + (capped / model.maturity_days) * model.maturity_range;
    const extra = Math.max(0, Math.min((row.chains || []).length - 1, model.breadth_cap));
    const breadth = 1 + model.breadth_step * extra;
    const value = Math.max(1, Math.round(row.tvl_usd * model.base_multiple * growth * maturity * breadth));
    return { value, growth, maturity, breadth };
  }

  /**
   * Build a DOM node: `h('div', { cls: 'x', txt: 'hi', onclick: fn }, kid1, kid2)`.
   * Props named `cls` set the class, `txt` sets text, `html` sets inner HTML,
   * `on*` adds a listener, everything else becomes an attribute.
   */
  function h(tag, props, ...kids) {
    const node = document.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const val = props[key];
        if (key === 'cls') node.className = val;
        else if (key === 'txt') node.textContent = val;
        else if (key === 'html') node.innerHTML = val;
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), val);
        else if (val !== null && val !== undefined) node.setAttribute(key, val);
      }
    }
    for (const kid of kids) {
      if (kid === null || kid === undefined) continue;
      if (Array.isArray(kid)) {
        for (const c of kid) if (c) node.appendChild(c);
      } else if (typeof kid === 'string') {
        node.appendChild(document.createTextNode(kid));
      } else {
        node.appendChild(kid);
      }
    }
    return node;
  }

  // The farm plan is the same derivation main.ts writes to board.json:
  // category, chains, TVL and age decide the move, the stake, the hold and
  // every cost and time. No name is special-cased.
  function firstChain(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function stakeFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  const MOVE_RULES = [
    { test: (c) => c.includes('lend') || c.includes('cdp') || c.includes('collateral'),
      write: (name, stake, chain) => 'Lend $' + stake + ' of USDC into ' + name + ' on ' + chain + ' and leave the supply position open.' },
    { test: (c) => c.includes('dex') || c.includes('yield') || c.includes('leveraged farm'),
      write: (name, stake, chain) => 'Add $' + stake + ' of liquidity to ' + name + "'s deepest pool on " + chain + ' and hold the LP position.' },
    { test: (c) => c.includes('bridge'),
      write: (name, stake, chain) => 'Bridge $' + stake + ' of USDC into ' + chain + ' through ' + name + ', then use the bridged funds inside its app.' },
    { test: (c) => c.includes('staking') || c.includes('restak'),
      write: (name, stake, chain) => 'Stake $' + stake + " of the chain's staking asset through " + name + ' and keep the receipt token.' },
    { test: (c) => c.includes('perpetual') || c.includes('derivative'),
      write: (name, stake, chain) => 'Post $' + stake + ' of USDC as margin on ' + name + ' and open one small hedged position.' },
    { test: (c) => c.includes('prediction'),
      write: (name, stake) => 'Fund an account with $' + stake + ' and take one market position on ' + name + '.' },
    { test: (c) => c.includes('curator') || c.includes('allocator'),
      write: (name, stake, chain) => 'Deposit $' + stake + ' into a ' + name + ' vault on ' + chain + ' and hold the vault shares.' },
    { test: (c) => c.includes('stable'),
      write: (name, stake, chain) => 'Mint or deposit $' + stake + ' of the stable asset through ' + name + ' on ' + chain + '.' },
    { test: (c) => c.includes('rwa'),
      write: (name, stake, chain) => 'Mint $' + stake + " of the protocol's yield-bearing asset on " + chain + ' and hold it.' },
    { test: (c) => c.includes('insurance'),
      write: (name, stake, chain) => 'Buy $' + stake + ' of cover from ' + name + ' on ' + chain + ' and keep the policy active.' },
    { test: (c) => c.includes('liquid'),
      write: (name, stake, chain) => 'Deposit $' + stake + ' of the liquid staking asset into ' + name + ' on ' + chain + ' and hold the receipt.' },
  ];
  function moveFor(p, stake, chain) {
    const cat = (p.category || '').toLowerCase();
    for (const rule of MOVE_RULES) if (rule.test(cat)) return rule.write(p.name, stake, chain);
    return 'Deposit $' + stake + ' of USDC into ' + p.name + ' on ' + chain + ' and keep the position open.';
  }
  function flattenStep(step) {
    let flat = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (flat.length > 600) flat = flat.slice(0, 596) + '...';
    if (flat.length < 20) flat += ' Keep the position open and check the protocol\u2019s own page.';
    return flat;
  }
  function farmPlan(p) {
    const chain = firstChain(p);
    const stake = stakeFor(p);
    const hold = holdFor(p.age_days);
    const gas = stake >= 150 ? 8 : 4;
    return [
      { text: 'Open a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: moveFor(p, stake, chain), cost: '$' + stake + ' of capital and about $' + gas + ' of gas', time: '15 minutes to set up' },
      { text: 'Do one qualifying action each week \u2014 a deposit, a borrow, a swap, or a vote \u2014 so the wallet stays active.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days, so the activity is counted in more than one snapshot.', cost: 'the $' + stake + ' stays in the position', time: hold + ' days' },
      { text: 'Before withdrawing, open the protocol\u2019s own points or rewards page and claim only from the link it publishes.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Log the wallet, the dates, and every transaction, so you can repeat the position or unwind it cleanly.', cost: 'nothing but the log', time: '5 minutes' },
    ].map(flattenStep);
  }

  /** Read the view back out of the URL hash: #q= #p= #category= #chain= #tab=. */
  function readHash() {
    const hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    const params = new URLSearchParams(hash);
    if (params.get('q')) view.query = params.get('q');
    if (params.get('p')) view.open = params.get('p');
    if (params.get('category')) view.cat = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
    if (params.get('tab')) view.tab = params.get('tab');
  }

  /** Write the view into the URL hash so a row, a filter or a tab is a link. */
  function writeHash() {
    const params = new URLSearchParams();
    if (view.query) params.set('q', view.query);
    if (view.cat !== 'all') params.set('category', view.cat);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.tab !== 'pre-token') params.set('tab', view.tab);
    if (view.open) params.set('p', view.open);
    const next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  /** The board rows that survive the search, category and chain filters. */
  function filteredRows() {
    const q = view.query.trim().toLowerCase();
    return RADAR.rows.filter((r) => {
      if (view.cat !== 'all' && r.category !== view.cat) return false;
      if (view.chain !== 'all' && !(r.chains || []).includes(view.chain)) return false;
      if (!q) return true;
      const hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  /** The filtered rows in the chosen sort order, ties broken by slug. */
  function sortedRows(list) {
    const key = view.sortKey;
    const dir = view.sortDir;
    return list.slice().sort((a, b) => {
      let av;
      let bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function topBar() {
    return h('header', { cls: 'top' },
      h('div', { cls: 'brand' }, h('span', { cls: 'mark' }), h('span', { cls: 'brand-name', txt: 'Token Radar' })),
      h('div', { cls: 'top-meta' },
        h('span', { txt: 'Snapshot ' + RADAR.as_of }),
        h('span', { txt: 'DefiLlama protocol index' }),
        h('span', { txt: RADAR.model_version + ' model' })
      )
    );
  }

  function intro() {
    return h('section', { cls: 'lede' },
      h('div', null,
        h('h1', { txt: RADAR.watchlist_size + ' watchlist protocols, ranked by implied value' }),
        h('p', { txt: 'The watchlist is the floor: every protocol with at least $' + Math.round(RADAR.floor_usd / 1e6) + 'M of TVL and no token on record. The early radar adds ' + RADAR.early_size + ' pre-token protocols below that floor. Implied value is a model, not a promise — and never a prediction of whether or when a token is issued.' })
      ),
      h('div', { cls: 'facts' },
        h('div', { cls: 'fact' }, h('span', { txt: 'Watchlist covered' }), h('b', { txt: RADAR.watchlist_size + ' / ' + RADAR.watchlist_size })),
        h('div', { cls: 'fact' }, h('span', { txt: 'Pre-token rows scored' }), h('b', { txt: String(RADAR.board_size) })),
        h('div', { cls: 'fact' }, h('span', { txt: 'Early rows below the floor' }), h('b', { txt: String(RADAR.early_size) })),
        h('div', { cls: 'fact' }, h('span', { txt: 'Live-token protocols set aside' }), h('b', { txt: String(RADAR.live_size) }))
      )
    );
  }

  function spotlight() {
    const top = RADAR.rows.slice(0, 5);
    return h('section', { cls: 'spot', 'aria-label': 'Top five by implied value' },
      top.map((r) => h('button', { type: 'button', cls: 'spot-card', onclick: () => showDetail(r.slug) },
        h('span', { cls: 'rank', txt: '#' + r.rank }),
        h('b', { txt: r.name }),
        h('span', { cls: 'val', txt: moneyShort(r.implied_value_usd) }),
        h('span', { cls: 'sub', txt: 'TVL ' + moneyShort(r.tvl_usd) + ' · ' + pctLabel(r.change_7d) + ' 7d' })
      ))
    );
  }

  function filters() {
    const cats = Array.from(new Set(RADAR.rows.map((r) => r.category || 'Other'))).sort();
    const chains = Array.from(new Set(RADAR.rows.reduce((acc, r) => acc.concat(r.chains || []), []))).sort();
    const search = h('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.query, 'aria-label': 'Search the board' });
    search.addEventListener('input', () => { view.query = search.value; writeHash(); render(); });
    const catSelect = h('select', { id: 'category', 'aria-label': 'Filter by category' },
      h('option', { value: 'all', txt: 'All categories' }),
      cats.map((c) => h('option', { value: c, txt: c, selected: c === view.cat ? 'selected' : null }))
    );
    catSelect.addEventListener('change', () => { view.cat = catSelect.value; writeHash(); render(); });
    const chainSelect = h('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      h('option', { value: 'all', txt: 'All chains' }),
      chains.map((c) => h('option', { value: c, txt: c, selected: c === view.chain ? 'selected' : null }))
    );
    chainSelect.addEventListener('change', () => { view.chain = chainSelect.value; writeHash(); render(); });
    const preBtn = h('button', { type: 'button', 'aria-pressed': view.tab === 'pre-token' ? 'true' : 'false', txt: 'Pre-token', onclick: () => { view.tab = 'pre-token'; render(); } });
    const liveBtn = h('button', { type: 'button', 'aria-pressed': view.tab === 'live' ? 'true' : 'false', txt: 'Live token', onclick: () => { view.tab = 'live'; render(); } });
    const count = view.tab === 'pre-token' ? filteredRows().length + ' rows shown' : RADAR.live.length + ' live-token protocols';
    return h('div', { cls: 'controls' },
      h('div', { cls: 'field' }, h('label', { for: 'q', txt: 'Search' }), search),
      h('div', { cls: 'field' }, h('label', { for: 'category', txt: 'Category' }), catSelect),
      h('div', { cls: 'field' }, h('label', { for: 'chain', txt: 'Chain' }), chainSelect),
      h('div', { cls: 'field' }, h('span', { cls: 'sub', txt: 'Token status' }), h('div', { cls: 'tabs' }, preBtn, liveBtn)),
      h('span', { cls: 'count', txt: count })
    );
  }

  /** A sortable column head: click once to sort, again to flip direction. */
  function sortHead(key, label) {
    const marker = view.sortKey === key ? h('span', { 'aria-hidden': 'true', txt: view.sortDir < 0 ? ' v' : ' ^' }) : null;
    return h('th', { scope: 'col' },
      h('button', { type: 'button', onclick: () => { if (view.sortKey === key) view.sortDir = -view.sortDir; else { view.sortKey = key; view.sortDir = -1; } render(); } },
        label, marker
      )
    );
  }

  /** "Protocol on chains" as a name line plus a muted sub-line. */
  function nameCell(r) {
    const chainText = r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain';
    return h('div', { cls: 'name' },
      h('b', { txt: r.name }),
      h('span', { cls: 'sub', txt: (r.category || 'Other') + ' on ' + chainText })
    );
  }

  function preTokenTable() {
    const list = sortedRows(filteredRows());
    if (list.length === 0) {
      return h('div', { cls: 'panel' }, h('div', { cls: 'empty' },
        h('h2', { txt: 'No protocol matches that filter' }),
        h('p', { txt: 'Clear the search or pick another category to see the board again.' }),
        h('button', { cls: 'button primary', type: 'button', txt: 'Clear filters', onclick: () => { view.query = ''; view.cat = 'all'; view.chain = 'all'; writeHash(); render(); } })
      ));
    }
    const top = list[0].implied_value_usd || 1;
    const tbody = h('tbody');
    for (const r of list) {
      const growthText = r.change_7d === null ? 'n/a' : pctLabel(r.change_7d);
      const growthCls = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      const width = Math.max(3, Math.round((r.implied_value_usd / top) * 100));
      const tr = h('tr', {
        'data-selected': view.open === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: () => showDetail(r.slug),
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r.slug); } },
      },
        h('td', { cls: 'num', txt: String(r.rank) }),
        h('td', null, nameCell(r)),
        h('td', { cls: 'num', txt: moneyShort(r.tvl_usd) }),
        h('td', { cls: 'num ' + growthCls, txt: growthText }),
        h('td', { cls: 'num', txt: ageLabel(r.age_days) }),
        h('td', null, h('div', { cls: 'implied' },
          h('div', { cls: 'bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + width + '%' })),
          h('span', { cls: 'num', txt: moneyShort(r.implied_value_usd) })
        )),
        h('td', null, h('span', { cls: 'status', txt: 'no token' }))
      );
      tbody.appendChild(tr);
    }
    return h('div', { cls: 'panel' },
      h('div', { cls: 'table-wrap' },
        h('table', null,
          h('caption', { cls: 'sub', txt: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          h('thead', null, h('tr', null,
            sortHead('implied', 'Rank'),
            sortHead('name', 'Protocol'),
            sortHead('tvl', 'TVL'),
            sortHead('growth', '7d'),
            sortHead('age', 'Age'),
            sortHead('implied', 'Implied value'),
            h('th', { scope: 'col', txt: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    const tbody = h('tbody');
    for (const r of RADAR.live) {
      const growthCls = r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg';
      tbody.appendChild(h('tr', null,
        h('td', { cls: 'num', txt: 'live' }),
        h('td', null, nameCell(r)),
        h('td', { cls: 'num', txt: moneyShort(r.tvl_usd) }),
        h('td', { cls: 'num ' + growthCls, txt: pctLabel(r.change_7d) }),
        h('td', { cls: 'num', txt: moneyShort(r.mcap_usd) }),
        h('td', null, h('span', { cls: 'status live', txt: 'already trades' }))
      ));
    }
    return h('div', { cls: 'panel' },
      h('div', { cls: 'table-wrap' },
        h('table', null,
          h('caption', { cls: 'sub', txt: 'Token live: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking.' }),
          h('thead', null, h('tr', null,
            h('th', { scope: 'col', txt: 'Status' }),
            h('th', { scope: 'col', txt: 'Protocol' }),
            h('th', { scope: 'col', txt: 'TVL' }),
            h('th', { scope: 'col', txt: '7d' }),
            h('th', { scope: 'col', txt: 'Market cap' }),
            h('th', { scope: 'col', txt: 'Token' })
          )),
          tbody
        )
      )
    );
  }

  function modelNote() {
    const m = RADAR.model;
    const formula = [
      'implied = round( tvl_usd x ', m.base_multiple,
      ' x (1 + clamp(change_7d, ', m.growth_floor, ', ', m.growth_cap,
      ') / 100 x ', m.growth_weight,
      ') x (', m.maturity_floor, ' + min(age_days, ', m.maturity_days,
      ') / ', m.maturity_days, ' x ', m.maturity_range,
      ') x (1 + ', m.breadth_step, ' x min(chains - 1, ', m.breadth_cap, ')) )',
    ].join('');
    return h('section', { cls: 'panel model' },
      h('h2', { txt: 'How implied value is computed' }),
      h('p', { cls: 'sub', txt: 'Every row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked.' }),
      h('div', { cls: 'formula' }, formula),
      h('p', { cls: 'sub', txt: 'TVL and seven-day growth come from the snapshot. Age is the time since the protocol was first listed, the best record of how long it has run with no token; an unlisted age uses ' + m.unknown_age_days + ' days. Chain count is distribution breadth: a protocol already on several chains reaches more wallets. The early radar is every pre-token protocol below the watchlist floor, by TVL, and the live-token protocols are set aside with their market caps shown.' })
    );
  }

  const drawer = h('dialog', { cls: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  drawer.addEventListener('close', () => { view.open = null; writeHash(); });

  /** Open the detail drawer for one slug: model breakdown plus farm plan. */
  function showDetail(slug) {
    const row = RADAR.rows.filter((r) => r.slug === slug)[0];
    if (!row) return;
    view.open = slug;
    writeHash();
    drawer.textContent = '';
    const steps = farmPlan(row);
    const score = scoreRow(row, RADAR.model);
    const check = score.value === row.implied_value_usd
      ? ', the same number board.json carries.'
      : ', which differs from the board: the data would be stale.';
    const chainText = row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain';
    drawer.appendChild(h('div', { cls: 'detail-head' },
      h('div', null,
        h('span', { cls: 'brand-name', txt: 'Rank ' + row.rank + ' of ' + RADAR.board_size }),
        h('h2', { id: 'detail-title', txt: row.name }),
        h('p', { cls: 'sub', txt: (row.category || 'Other') + ' on ' + chainText })
      ),
      h('button', { cls: 'close', type: 'button', 'aria-label': 'Close details', txt: 'Close', onclick: () => drawer.close() })
    ));
    drawer.appendChild(h('section', { cls: 'detail-section' },
      h('h3', { txt: 'Implied value' }),
      h('div', { cls: 'equation' },
        h('div', null, h('span', { txt: 'TVL' }), h('b', { cls: 'num', txt: moneyShort(row.tvl_usd) })),
        h('div', null, h('span', { txt: 'Seven-day growth' }), h('b', { cls: 'num', txt: pctLabel(row.change_7d) })),
        h('div', null, h('span', { txt: 'Age with no token' }), h('b', { cls: 'num', txt: ageLabel(row.age_days) })),
        h('div', null, h('span', { txt: 'Chains' }), h('b', { cls: 'num', txt: String((row.chains || []).length) })),
        h('div', null, h('span', { txt: 'Growth multiplier' }), h('b', { cls: 'num', txt: String(score.growth.toFixed(4)) })),
        h('div', null, h('span', { txt: 'Maturity multiplier' }), h('b', { cls: 'num', txt: String(score.maturity.toFixed(4)) })),
        h('div', null, h('span', { txt: 'Breadth multiplier' }), h('b', { cls: 'num', txt: String(score.breadth.toFixed(4)) })),
        h('div', null, h('span', { txt: 'Implied value' }), h('b', { cls: 'num', txt: moneyShort(row.implied_value_usd) }))
      ),
      h('p', { cls: 'sub', txt: 'Model ' + RADAR.model_version + ': the same function scores every protocol. The page recomputes this row as ' + moneyShort(score.value) + check + ' This is an estimate, not a price.' })
    ));
    drawer.appendChild(h('section', { cls: 'detail-section' },
      h('h3', { txt: 'Farm plan' }),
      h('ol', { cls: 'steps' }, steps.map((s) => {
        const at = s.indexOf(' Cost: ');
        const action = at >= 0 ? s.slice(0, at) : s;
        const tail = at >= 0 ? s.slice(at + 1) : '';
        return h('li', null, h('b', { txt: action }), h('span', { cls: 'cost', txt: tail }));
      }))
    ));
    if (typeof drawer.showModal === 'function') {
      if (!drawer.open) drawer.showModal();
    } else {
      drawer.setAttribute('open', '');
    }
  }

  function render() {
    board.textContent = '';
    const shell = h('div', { cls: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(intro());
    shell.appendChild(spotlight());
    shell.appendChild(filters());
    shell.appendChild(view.tab === 'pre-token' ? preTokenTable() : liveTable());
    if (view.tab === 'pre-token') shell.appendChild(modelNote());
    board.appendChild(shell);
    board.setAttribute('aria-busy', 'false');
    if (!drawer.isConnected) board.appendChild(drawer);
    if (view.open) showDetail(view.open);
  }

  readHash();
  render();
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer.open) drawer.close();
  });
}
