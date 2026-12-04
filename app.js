/* Solana Long Tail Radar
 * Data: CoinGecko API v3 (Demo plan, no key) + Solana devnet JSON-RPC.
 * No keys, no backend, no third-party libraries. Vanilla JS only.
 */
'use strict';

const CG = 'https://api.coingecko.com/api/v3';
const RPC = 'https://api.devnet.solana.com';
const RPC_MAINNET = 'https://solana-rpc.publicnode.com'; // free public RPC; the official
// api.mainnet-beta.solana.com answers browser-origin requests with 403 "Access
// forbidden" (verified: the Origin header triggers it), so it cannot serve a
// static client-side page. PublicNode allows browser calls; getSupply there
// needs a personal token, so supply comes from CoinGecko instead (see below).
const CACHE_TTL_MS = 60 * 1000;
const DEVNET_WALLET = 'HteiuJdZm7D5zzxZnGALxTLXqL2nnNbPBZaRxkd3FjzG';
const START_CASH = 1000;

const state = {
  markets: [],
  selected: { id: 'solana', symbol: 'SOL', name: 'Solana' },
  chartPrices: [],
  paper: loadPaper(),
};

/* ---------- helpers ---------- */
function $(id) { return document.getElementById(id); }
function fmtUSD(n, dp) {
  if (n == null || isNaN(n)) return '—';
  const d = dp != null ? dp : (Math.abs(n) >= 100 ? 2 : Math.abs(n) >= 1 ? 4 : 6);
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtCompact(n) {
  if (n == null || isNaN(n)) return '—';
  return '$' + Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
}
function fmtPct(n) {
  if (n == null || isNaN(n)) return '—';
  return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
}
function pctClass(n) { return n >= 0 ? 'up' : 'down'; }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

async function cachedJson(key, url, opts) {
  try {
    const raw = localStorage.getItem('ltr-cache-' + key);
    if (raw) {
      const hit = JSON.parse(raw);
      if (Date.now() - hit.t < CACHE_TTL_MS) return hit.v;
    }
  } catch (e) { /* storage unavailable: fetch fresh */ }
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
  const v = await res.json();
  try { localStorage.setItem('ltr-cache-' + key, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* ignore */ }
  return v;
}

async function rpc(method, params, url) {
  const res = await fetch(url || RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params || [] }),
  });
  if (!res.ok) throw new Error('RPC HTTP ' + res.status);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || 'RPC error');
  return j.result;
}

/* One POST carrying several calls: fewer requests, less rate-limit pressure
 * on the public RPCs (api.mainnet-beta.solana.com 403s bursts). Retries a few
 * times because public endpoints rate-limit shared IPs intermittently. */
async function rpcBatch(calls, url) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url || RPC, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(calls.map((c, i) => ({ jsonrpc: '2.0', id: i + 1, method: c[0], params: c[1] || [] }))),
      });
      if (!res.ok) throw new Error('RPC HTTP ' + res.status);
      const arr = await res.json();
      const out = [];
      for (const r of arr) {
        if (r.error) throw new Error(r.error.message || 'RPC error');
        out[r.id - 1] = r.result;
      }
      return out;
    } catch (e) {
      lastErr = e;
      await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/* Tail Score: unusual volume for the token's size, amplified by the size of the 24h move.
 * tail = (24h volume / market cap) * (1 + |24h %| / 100). Higher = more action in the tail. */
function tailScore(c) {
  if (!c.market_cap || c.market_cap <= 0) return 0;
  const ratio = (c.total_volume || 0) / c.market_cap;
  return ratio * (1 + Math.abs(c.price_change_percentage_24h || 0) / 100);
}

/* ---------- paper trading (virtual, localStorage only) ---------- */
function loadPaper() {
  try {
    const p = JSON.parse(localStorage.getItem('ltr-paper') || 'null');
    if (p && typeof p.cash === 'number' && p.holdings) return p;
  } catch (e) { /* fall through */ }
  return { cash: START_CASH, holdings: {} };
}
function savePaper() {
  try { localStorage.setItem('ltr-paper', JSON.stringify(state.paper)); } catch (e) { /* ignore */ }
}
function livePrice(id) {
  const c = state.markets.find(m => m.id === id);
  return c ? c.current_price : null;
}
function portfolioValue() {
  let v = state.paper.cash;
  for (const [id, h] of Object.entries(state.paper.holdings)) {
    const p = livePrice(id);
    if (p != null) v += h.qty * p;
  }
  return v;
}
function renderPaper() {
  const sel = state.selected;
  const h = state.paper.holdings[sel.id];
  const total = portfolioValue();
  $('ptCash').textContent = fmtUSD(state.paper.cash);
  $('ptHold').textContent = h ? h.qty.toFixed(4) + ' ' + sel.symbol + ' (avg ' + fmtUSD(h.avg) + ')' : '—';
  $('ptTotal').textContent = fmtUSD(total);
  const pnl = total - START_CASH;
  const el = $('ptPnl');
  el.textContent = (pnl >= 0 ? '+' : '') + fmtUSD(pnl, 2);
  el.className = pctClass(pnl);
  $('ptBuySym').textContent = sel.symbol;
  $('ptSellSym').textContent = sel.symbol;
}
function paperBuy() {
  const price = livePrice(state.selected.id);
  if (price == null) { $('ptNote').textContent = 'Live price not loaded yet, try again in a moment.'; return; }
  const usd = parseFloat($('ptAmount').value) || 0;
  if (usd <= 0) { $('ptNote').textContent = 'Enter an amount above $0.'; return; }
  if (usd > state.paper.cash) { $('ptNote').textContent = 'Not enough virtual cash (have ' + fmtUSD(state.paper.cash) + ').'; return; }
  const qty = usd / price;
  const h = state.paper.holdings[state.selected.id] || { qty: 0, avg: 0 };
  h.avg = (h.qty * h.avg + usd) / (h.qty + qty);
  h.qty += qty;
  state.paper.holdings[state.selected.id] = h;
  state.paper.cash -= usd;
  savePaper(); renderPaper();
  $('ptNote').textContent = 'Paper-bought ' + qty.toFixed(4) + ' ' + state.selected.symbol + ' at ' + fmtUSD(price) + ' (virtual).';
}
function paperSell() {
  const price = livePrice(state.selected.id);
  if (price == null) { $('ptNote').textContent = 'Live price not loaded yet, try again in a moment.'; return; }
  const h = state.paper.holdings[state.selected.id];
  if (!h || h.qty <= 0) { $('ptNote').textContent = 'You hold no ' + state.selected.symbol + ' to sell.'; return; }
  const usd = parseFloat($('ptAmount').value) || 0;
  const qty = Math.min(h.qty, usd > 0 ? usd / price : h.qty);
  if (qty <= 0) { $('ptNote').textContent = 'Enter an amount above $0.'; return; }
  h.qty -= qty;
  state.paper.cash += qty * price;
  if (h.qty < 1e-9) delete state.paper.holdings[state.selected.id];
  savePaper(); renderPaper();
  $('ptNote').textContent = 'Paper-sold ' + qty.toFixed(4) + ' ' + state.selected.symbol + ' at ' + fmtUSD(price) + ' (virtual).';
}

/* ---------- chart (hand-rolled canvas, no chart library) ---------- */
function drawChart(prices) {
  const cv = $('priceChart');
  const ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth || 600;
  const h = 220;
  cv.width = w * dpr; cv.height = h * dpr;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  if (!prices || prices.length < 2) {
    ctx.fillStyle = '#8b98a9'; ctx.font = '14px sans-serif';
    ctx.fillText('Chart data unavailable.', 10, 30);
    return;
  }
  const vals = prices.map(p => p[1]);
  let min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
  if (max === min) { max = min * 1.01 || 1; min = min * 0.99 || 0; }
  const padL = 8, padR = 8, padT = 14, padB = 22;
  const x = i => padL + (i / (prices.length - 1)) * (w - padL - padR);
  const y = v => padT + (1 - (v - min) / (max - min)) * (h - padT - padB);
  // grid + min/max labels
  ctx.strokeStyle = '#1e2a3a'; ctx.fillStyle = '#8b98a9'; ctx.font = '11px sans-serif';
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75].forEach(f => {
    const gy = padT + f * (h - padT - padB);
    ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
  });
  ctx.fillText(fmtUSD(max), padL, padT - 4);
  ctx.fillText(fmtUSD(min), padL, h - 6);
  // area fill
  const last = vals[vals.length - 1], first = vals[0];
  const up = last >= first;
  const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
  grad.addColorStop(0, up ? 'rgba(63,182,139,.35)' : 'rgba(244,112,103,.35)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.beginPath();
  prices.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p[1])) : ctx.lineTo(x(i), y(p[1])); });
  ctx.lineTo(x(prices.length - 1), h - padB); ctx.lineTo(x(0), h - padB); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  // line
  ctx.beginPath();
  prices.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p[1])) : ctx.lineTo(x(i), y(p[1])); });
  ctx.strokeStyle = up ? '#3fb68b' : '#f47067'; ctx.lineWidth = 2; ctx.stroke();
  // last point
  ctx.beginPath();
  ctx.arc(x(prices.length - 1), y(last), 4, 0, Math.PI * 2);
  ctx.fillStyle = up ? '#3fb68b' : '#f47067'; ctx.fill();
  ctx.fillStyle = '#e6edf3'; ctx.font = '12px sans-serif';
  ctx.fillText(fmtUSD(last), Math.min(x(prices.length - 1) - 70, w - 80), y(last) - 8);
}

/* ---------- data loading ---------- */
async function loadSol() {
  const d = await cachedJson('sol', CG + '/simple/price?ids=solana&vs_currencies=usd&include_market_cap=true&include_24hr_vol=true&include_24hr_change=true');
  const s = d.solana;
  $('solPrice').textContent = fmtUSD(s.usd);
  const ch = $('solChange');
  ch.textContent = fmtPct(s.usd_24h_change);
  ch.className = 'sol-change ' + pctClass(s.usd_24h_change);
  $('statMcap').textContent = fmtCompact(s.usd_market_cap);
  $('statVol').textContent = fmtCompact(s.usd_24h_vol);
}

async function loadMarkets() {
  const url = CG + '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=250&page=1&price_change_percentage=24h';
  const list = await cachedJson('markets', url);
  state.markets = list;
  $('statCount').textContent = String(list.length);
  const tail = list.filter(c => (c.market_cap_rank || 999) > 50 && c.market_cap > 0)
    .map(c => ({ c, score: tailScore(c) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 15);
  $('statMovers').textContent = String(tail.length);
  const maxScore = tail.length ? tail[0].score : 1;
  $('radarTable').querySelector('tbody').innerHTML = tail.map(({ c, score }, i) => {
    const ratio = c.total_volume / c.market_cap;
    const chg = c.price_change_percentage_24h;
    return '<tr data-id="' + esc(c.id) + '" data-symbol="' + esc(c.symbol.toUpperCase()) + '" data-name="' + esc(c.name) + '">' +
      '<td>' + (51 + i) + '</td>' +
      '<td><span class="token-cell"><img src="' + esc(c.image) + '" alt="" loading="lazy"><span>' + esc(c.name) + ' <span class="token-sym">' + esc(c.symbol.toUpperCase()) + '</span></span></span></td>' +
      '<td>' + fmtUSD(c.current_price) + '</td>' +
      '<td class="' + pctClass(chg) + '">' + fmtPct(chg) + '</td>' +
      '<td>' + fmtCompact(c.total_volume) + '</td>' +
      '<td>' + fmtCompact(c.market_cap) + '</td>' +
      '<td>' + ratio.toFixed(2) + 'x</td>' +
      '<td><span class="score-bar" style="width:' + Math.max(4, Math.round(score / maxScore * 90)) + 'px"></span>' + score.toFixed(2) + '</td>' +
      '</tr>';
  }).join('');
  $('radarTable').querySelectorAll('tbody tr').forEach(tr => {
    tr.addEventListener('click', () => {
      state.selected = { id: tr.dataset.id, symbol: tr.dataset.symbol, name: tr.dataset.name };
      loadChart(); renderPaper();
    });
  });
  // insight sentence from real data
  const up = tail.filter(t => (t.c.price_change_percentage_24h || 0) > 0).length;
  const top = tail[0];
  $('insightText').textContent = top
    ? 'Of the 15 hottest long-tail Solana tokens right now, ' + up + ' are up in the last 24h. ' +
      'The strongest signal is ' + top.c.name + ' (' + top.c.symbol.toUpperCase() + '): ' +
      fmtPct(top.c.price_change_percentage_24h) + ' in 24h with ' + fmtCompact(top.c.total_volume) +
      ' of volume on a ' + fmtCompact(top.c.market_cap) + ' market cap — volume is ' +
      (top.c.total_volume / top.c.market_cap).toFixed(1) + 'x its market cap. That is the long tail moving, not the head.'
    : 'No long-tail movers found in the live data right now.';
}

async function loadMainnet() {
  try {
    const [slot, epoch, samples] = await rpcBatch([
      ['getSlot'],
      ['getEpochInfo'],
      ['getRecentPerformanceSamples', [5]],
    ], RPC_MAINNET);
    $('mnSlot').textContent = Number(slot).toLocaleString('en-US');
    $('mnEpoch').textContent = String(epoch.epoch);
    const txs = samples.reduce((a, s) => a + (s.numTransactions || 0), 0);
    const secs = samples.reduce((a, s) => a + (s.samplePeriodSecs || 0), 0);
    $('mnTps').textContent = secs ? Math.round(txs / secs).toLocaleString('en-US') : '—';
    const coin = await cachedJson('sol-coin', CG + '/coins/solana?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false');
    const md = coin.market_data || {};
    const circ = md.circulating_supply;
    const total = md.total_supply;
    $('mnSupply').textContent = circ ? (circ / 1e6).toFixed(1) + 'M SOL' : '—';
    $('mnNote').textContent = (total ? 'Total supply ' + (total / 1e6).toFixed(1) + 'M SOL · ' : '') + 'slot ' +
      Number(slot).toLocaleString('en-US') + ' · epoch ' + epoch.epoch + ', slot ' +
      epoch.slotIndex + ' of ' + epoch.slotsInEpoch + '. Slot/epoch/TPS: Solana mainnet RPC (PublicNode). Supply: CoinGecko.';
  } catch (e) {
    $('mnSlot').textContent = 'unavailable';
  }
}

async function loadTrending() {
  const d = await cachedJson('trending', CG + '/search/trending');
  const coins = (d.coins || []).slice(0, 10);
  $('trendingChips').innerHTML = coins.map(c => {
    const it = c.item;
    return '<span class="chip"><b>#' + it.market_cap_rank + '</b> ' + esc(it.name) + ' (' + esc(it.symbol) + ')</span>';
  }).join('') || '<span class="muted">No trending data right now.</span>';
}

async function loadChart() {
  const sel = state.selected;
  $('chartTitle').textContent = sel.name + ' (' + sel.symbol + ') — 7 day price';
  try {
    const d = await cachedJson('chart-' + sel.id, CG + '/coins/' + encodeURIComponent(sel.id) + '/market_chart?vs_currency=usd&days=7');
    state.chartPrices = d.prices || [];
    drawChart(state.chartPrices);
    if (state.chartPrices.length >= 2) {
      const first = state.chartPrices[0][1], last = state.chartPrices[state.chartPrices.length - 1][1];
      const chg = (last - first) / first * 100;
      $('chartPrice').textContent = fmtUSD(last);
      const el = $('chartChange');
      el.textContent = fmtPct(chg) + ' / 7d';
      el.className = pctClass(chg);
    }
  } catch (e) {
    drawChart([]);
    $('chartPrice').textContent = '—';
  }
}

async function loadDevnet() {
  try {
    const [slot, epoch, samples, bal] = await rpcBatch([
      ['getSlot'],
      ['getEpochInfo'],
      ['getRecentPerformanceSamples', [5]],
      ['getBalance', [DEVNET_WALLET]],
    ]);
    $('dnSlot').textContent = Number(slot).toLocaleString('en-US');
    $('dnEpoch').textContent = String(epoch.epoch);
    $('dnSlotTime').textContent = epoch.slotIndex + ' / ' + epoch.slotsInEpoch + ' slots';
    const txs = samples.reduce((a, s) => a + (s.numTransactions || 0), 0);
    const secs = samples.reduce((a, s) => a + (s.samplePeriodSecs || 0), 0);
    $('dnTps').textContent = secs ? Math.round(txs / secs).toLocaleString('en-US') : '—';
    $('dnBalance').textContent = (bal.value / 1e9).toFixed(4) + ' SOL';
  } catch (e) {
    $('dnSlot').textContent = 'unavailable';
  }
}

async function refreshAll() {
  const jobs = [
    loadSol().catch(() => { $('solPrice').textContent = 'unavailable'; }),
    loadMarkets().catch(() => {}),
    loadMainnet().catch(() => {}),
    loadTrending().catch(() => {}),
    loadChart().catch(() => {}),
    loadDevnet().catch(() => {}),
  ];
  await Promise.allSettled(jobs);
  $('statUpdated').textContent = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  renderPaper();
}

$('ptBuy').addEventListener('click', paperBuy);
$('ptSell').addEventListener('click', paperSell);
$('ptReset').addEventListener('click', () => {
  state.paper = { cash: START_CASH, holdings: {} };
  savePaper(); renderPaper();
  $('ptNote').textContent = 'Paper portfolio reset to $1,000 virtual cash.';
});
window.addEventListener('resize', () => drawChart(state.chartPrices));

refreshAll();
setInterval(refreshAll, 60 * 1000);
