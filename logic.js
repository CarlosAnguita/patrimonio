/* Patrimonio — lógica pura (sin DOM). Se usa en el navegador (window.PL) y en Node (tests). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PL = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 86400000;
  const r2 = x => Math.round(x * 100) / 100;
  const sum = a => a.reduce((s, x) => s + x, 0);
  const parseD = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d || 1); };
  const isoD = t => new Date(t).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((parseD(b) - parseD(a)) / DAY);
  const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1..12
  const uid = (p) => (p || 'x') + '_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);

  // ---------- Formato es-ES ----------
  const nf = {};
  function fmtNum(x, dec) { dec = dec == null ? 2 : dec; const k = dec; if (!nf[k]) nf[k] = new Intl.NumberFormat('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: 'always' }); return x == null || !isFinite(x) ? '—' : nf[k].format(x); }
  function fmtEur(x, dec) { return x == null || !isFinite(x) ? '—' : fmtNum(x, dec == null ? 2 : dec) + ' €'; }
  function fmtPct(x, dec, sign) { if (x == null || !isFinite(x)) return '—'; const s = fmtNum(x * 100, dec == null ? 1 : dec) + ' %'; return sign && x > 0 ? '+' + s : s; }
  function parseNum(s) { if (typeof s === 'number') return s; if (s == null) return NaN; s = String(s).trim().replace(/\s|€|%/g, ''); if (!s) return NaN; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); return Number(s); }
  function fmtDate(s) { if (!s) return '—'; const [y, m, d] = String(s).slice(0, 10).split('-'); return d + '/' + m + '/' + y; }

  // ---------- Rentabilidad: Dietz modificado ----------
  // flows: [{amount, day}] con day = día del mes (1..dim) o null (=> w = 0,5)
  function dietz(Vprev, V, flows, dim) {
    if (!(Vprev > 0)) return null;
    let C = 0, wC = 0;
    for (const f of flows || []) {
      const w = (f.day == null || dim == null) ? 0.5 : (dim - f.day) / dim;
      C += f.amount; wC += w * f.amount;
    }
    const den = Vprev + wC;
    if (!(den > 0)) return null;
    return (V - Vprev - C) / den;
  }
  // Periodo entre dos fechas (fin de periodo anterior -> fin de este): equivale a la fórmula mensual
  function dietzPeriod(Vprev, V, flows, startISO, endISO) {
    const dim = daysBetween(startISO, endISO);
    return dietz(Vprev, V, (flows || []).map(f => ({ amount: f.amount, day: f.date ? Math.min(dim, Math.max(0, daysBetween(startISO, f.date))) : null })), dim > 0 ? dim : null);
  }

  // ---------- Índice TWR ----------
  function twrIndex(returns) { // returns: array de r (o null = sin dato -> no se encadena)
    const I = [100]; for (const r of returns) I.push(r == null ? I[I.length - 1] : I[I.length - 1] * (1 + r)); return I;
  }
  function twrStats(returns) {
    const valid = returns.filter(r => r != null); const n = valid.length;
    const In = valid.reduce((p, r) => p * (1 + r), 100);
    const cum = In / 100 - 1;
    return { n, cum, ann: n >= 12 ? Math.pow(In / 100, 12 / n) - 1 : null };
  }

  // ---------- XIRR ----------
  // cfs: [{date:'YYYY-MM-DD', amount}] (convención: negativo = dinero que entra en la cartera)
  function xnpv(r, cfs) { const d0 = parseD(cfs[0].date); return sum(cfs.map(c => c.amount / Math.pow(1 + r, (parseD(c.date) - d0) / DAY / 365))); }
  function xirr(cfs, tol) {
    tol = tol || 1e-7; if (!cfs || cfs.length < 2) return null;
    cfs = cfs.slice().sort((a, b) => parseD(a.date) - parseD(b.date));
    if (!cfs.some(c => c.amount > 0) || !cfs.some(c => c.amount < 0)) return null;
    const d0 = parseD(cfs[0].date); const t = cfs.map(c => (parseD(c.date) - d0) / DAY / 365);
    const f = r => sum(cfs.map((c, i) => c.amount / Math.pow(1 + r, t[i])));
    const df = r => sum(cfs.map((c, i) => -t[i] * c.amount / Math.pow(1 + r, t[i] + 1)));
    let r = 0.05;
    for (let i = 0; i < 100; i++) {
      const fv = f(r), d = df(r); if (!isFinite(fv) || !isFinite(d) || d === 0) break;
      const nr = r - fv / d; if (!isFinite(nr) || nr <= -0.99 || nr > 10) break;
      if (Math.abs(nr - r) < tol) { if (Math.abs(f(nr)) < 1e-4 * Math.max(1, sum(cfs.map(c => Math.abs(c.amount))))) return nr; break; }
      r = nr;
    }
    let lo = -0.99, hi = 10, flo = f(lo), fhi = f(hi);
    if (!isFinite(flo) || !isFinite(fhi) || flo * fhi > 0) return null;
    for (let i = 0; i < 300; i++) { const m = (lo + hi) / 2, fm = f(m); if (Math.abs(hi - lo) < tol || fm === 0) return m; if (flo * fm < 0) { hi = m; fhi = fm; } else { lo = m; flo = fm; } }
    return (lo + hi) / 2;
  }

  // ---------- Estadística ----------
  const mean = a => a.length ? sum(a) / a.length : null;
  function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(sum(a.map(x => (x - m) ** 2)) / (a.length - 1)); }
  function median(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; }
  function skew(a) { const n = a.length; if (n < 3) return null; const m = mean(a), s = sd(a); if (!s) return null; return n / ((n - 1) * (n - 2)) * sum(a.map(x => ((x - m) / s) ** 3)); }
  function kurt(a) { // exceso de curtosis (muestral)
    const n = a.length; if (n < 4) return null; const m = mean(a), s = sd(a); if (!s) return null;
    return n * (n + 1) / ((n - 1) * (n - 2) * (n - 3)) * sum(a.map(x => ((x - m) / s) ** 4)) - 3 * (n - 1) ** 2 / ((n - 2) * (n - 3));
  }
  function volAnn(returns) { const v = returns.filter(r => r != null); return v.length >= 12 ? sd(v) * Math.sqrt(12) : null; }
  function drawdown(I, dates) { // DD_t = I_t / max_{s<=t} I_s − 1 sobre el índice TWR
    const dd = []; let peak = -Infinity;
    for (const x of I) { peak = Math.max(peak, x); dd.push(x / peak - 1); }
    let trough = 0; for (let t = 1; t < dd.length; t++) if (dd[t] < dd[trough]) trough = t;
    if (!dd.length || dd[trough] === 0) return { dd, max: 0, peak: null, trough: null, recovery: null };
    let pk = 0; for (let t = 0; t <= trough; t++) if (I[t] >= I[pk]) pk = t;
    let rec = null; for (let t = trough + 1; t < I.length; t++) if (I[t] >= I[pk]) { rec = t; break; }
    const lab = i => i == null ? null : (dates ? dates[i] : i);
    return { dd, max: dd[trough], peak: lab(pk), trough: lab(trough), recovery: lab(rec) };
  }
  function sharpe(twrAnn, vol, rf) { return twrAnn == null || !vol ? null : (twrAnn - rf) / vol; }
  function sortino(returns, twrAnn, rf) {
    const v = returns.filter(r => r != null); if (v.length < 12 || twrAnn == null) return null;
    const rfm = Math.pow(1 + rf, 1 / 12) - 1;
    const dd = Math.sqrt(sum(v.map(r => Math.min(0, r - rfm) ** 2)) / v.length) * Math.sqrt(12);
    return dd > 0 ? (twrAnn - rf) / dd : null;
  }
  function rolling12(returns) { // devuelve por posición t (>=11) {ret, vol} si la ventana está completa
    const out = returns.map(() => null);
    for (let t = 11; t < returns.length; t++) {
      const w = returns.slice(t - 11, t + 1); if (w.some(r => r == null)) continue;
      out[t] = { ret: w.reduce((p, r) => p * (1 + r), 1) - 1, vol: sd(w) * Math.sqrt(12) };
    }
    return out;
  }
  function pearson(a, b) {
    const p = a.map((x, i) => [x, b[i]]).filter(([x, y]) => x != null && y != null); if (p.length < 3) return null;
    const mx = mean(p.map(q => q[0])), my = mean(p.map(q => q[1]));
    let sxy = 0, sxx = 0, syy = 0; for (const [x, y] of p) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
    return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
  }
  function hhi(weights) { const h = sum(weights.map(w => w * w)); return { hhi: h, eff: h > 0 ? 1 / h : null }; }
  function normPdf(x, m, s) { return Math.exp(-0.5 * ((x - m) / s) ** 2) / (s * Math.sqrt(2 * Math.PI)); }

  // ---------- FIFO (IRPF) ----------
  // lots: [{date, side:'compra'|'venta', units, price, fees}] -> posición y ganancias realizadas
  function fifo(lots) {
    const ls = lots.slice().sort((a, b) => parseD(a.date) - parseD(b.date) || (a.side === 'compra' ? -1 : 1));
    const open = []; const realized = []; let warn = null;
    for (const l of ls) {
      const fees = l.fees || 0;
      if (l.side === 'compra') open.push({ date: l.date, units: l.units, cost: l.units * l.price + fees });
      else {
        let left = l.units; const proceeds = l.units * l.price - fees; let costSold = 0;
        while (left > 1e-12 && open.length) {
          const o = open[0]; const take = Math.min(left, o.units); const unitCost = o.cost / o.units;
          costSold += take * unitCost; o.units -= take; o.cost -= take * unitCost; left -= take;
          if (o.units <= 1e-12) open.shift();
        }
        if (left > 1e-9) warn = 'Venta de más participaciones de las que había (' + fmtNum(left, 4) + ')';
        const soldUnits = l.units - Math.max(0, left);
        const pr = soldUnits / l.units * proceeds;
        realized.push({ date: l.date, units: soldUnits, proceeds: pr, cost: costSold, gain: pr - costSold, year: Number(String(l.date).slice(0, 4)) });
      }
    }
    const units = sum(open.map(o => o.units)), cost = sum(open.map(o => o.cost));
    return { units, cost, avg: units > 0 ? cost / units : 0, open, realized, warn };
  }

  // ---------- Rebalanceo de la aportación ----------
  // funds: [{id, value, target(0..1)}]; contrib: € a repartir. Igual que la hoja: compra proporcional al déficit.
  function rebalance(funds, contrib) {
    const cur = sum(funds.map(f => f.value)); const tot = cur + contrib;
    const tsum = sum(funds.map(f => f.target)) || 1;
    const rows = funds.map(f => { const tgt = tot * f.target / tsum; return { id: f.id, value: f.value, targetPct: f.target / tsum, targetEur: tgt, deficit: Math.max(0, tgt - f.value), curPct: cur > 0 ? f.value / cur : 0 }; });
    const D = sum(rows.map(r => r.deficit));
    for (const r of rows) r.buy = D > 0 ? contrib * r.deficit / D : contrib * r.targetPct;
    for (const r of rows) { r.postPct = tot > 0 ? (r.value + r.buy) / tot : 0; r.devPost = r.postPct - r.targetPct; }
    return { rows, total: tot, deficitTotal: D };
  }

  // ---------- Proyección ----------
  function fvScenario(V0, C, R, n, infl) {
    const rm = Math.pow(1 + R, 1 / 12) - 1;
    const fv = rm === 0 ? V0 + C * n : V0 * Math.pow(1 + rm, n) + C * (Math.pow(1 + rm, n) - 1) / rm;
    return { nominal: fv, real: infl != null ? fv / Math.pow(1 + infl, n / 12) : null, rm };
  }
  // Aportación mensual (al final de cada mes) necesaria para pasar de V0 a target en n meses con rentabilidad anual R.
  function pmtNeeded(V0, target, n, R) {
    if (!(n > 0)) return null; const rm = Math.pow(1 + (R || 0), 1 / 12) - 1; const g = Math.pow(1 + rm, n);
    const c = Math.abs(rm) < 1e-12 ? (target - V0) / n : (target - V0 * g) * rm / (g - 1);
    return Math.max(0, c);
  }
  function fvPath(V0, C, R, n) { const out = []; for (let k = 0; k <= n; k++) out.push(fvScenario(V0, C, R, k).nominal); return out; }
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function gaussian(rng) { let spare = null; return function () { if (spare != null) { const s = spare; spare = null; return s; } let u = 0, v = 0; while (u === 0) u = rng(); v = rng(); const m = Math.sqrt(-2 * Math.log(u)); spare = m * Math.sin(2 * Math.PI * v); return m * Math.cos(2 * Math.PI * v); }; }
  // Cartera: R_p = Σ w R, σ_p = sqrt(wᵀ Σ w) con Σ de las 3 clases (rv, rf, liq). Solo hay correlación RV–RF.
  function portfolioParams(w, A) {
    const cls = ['rv', 'rf', 'liq']; const R = { rv: A.eq.R, rf: A.bond.R, liq: A.cash.R }, s = { rv: A.eq.s, rf: A.bond.s, liq: A.cash.s };
    const ws = sum(cls.map(c => w[c] || 0)) || 1; const W = {}; cls.forEach(c => W[c] = (w[c] || 0) / ws);
    const rho = (a, b) => a === b ? 1 : ((a === 'rv' && b === 'rf') || (a === 'rf' && b === 'rv')) ? A.corr_eb : 0;
    let v = 0; for (const a of cls) for (const b of cls) v += W[a] * W[b] * s[a] * s[b] * rho(a, b);
    return { R: sum(cls.map(c => W[c] * R[c])), sigma: Math.sqrt(v), w: W };
  }
  function lognormalMonthly(R, sigma) { return { mu: (Math.log(1 + R) - sigma * sigma / 2) / 12, s: sigma / Math.sqrt(12) }; }
  // opts: {V0, C, months, R, sigma, sims, seed, growC (inflación anual o 0), goal, pcts}
  function monteCarlo(o) {
    const { mu, s } = lognormalMonthly(o.R, o.sigma); const n = o.months, S = o.sims || 5000;
    const rng = mulberry32(o.seed == null ? 12345 : o.seed); const g = gaussian(rng);
    const cols = []; for (let k = 0; k <= n; k++) cols.push(new Float64Array(S));
    for (let i = 0; i < S; i++) {
      let V = o.V0; cols[0][i] = V;
      for (let k = 1; k <= n; k++) { const C = o.C * Math.pow(1 + (o.growC || 0), Math.floor((k - 1) / 12)); V = V * Math.exp(mu + s * g()) + C; cols[k][i] = V; }
    }
    const P = o.pcts || [5, 25, 50, 75, 95]; const q = (arr, p) => { const i = (arr.length - 1) * p / 100, lo = Math.floor(i), hi = Math.ceil(i); return arr[lo] + (arr[hi] - arr[lo]) * (i - lo); };
    const fan = cols.map(c => { const sorted = Float64Array.from(c).sort(); const row = {}; P.forEach(p => row['p' + p] = q(sorted, p)); return row; });
    const goalMonth = o.goalMonth == null ? n : Math.min(n, o.goalMonth);
    const prob = o.goal != null ? cols[goalMonth].reduce((c, v) => c + (v >= o.goal ? 1 : 0), 0) / S : null;
    return { fan, prob, mu, s };
  }

  // ---------- WebCrypto (PIN) ----------
  const b64 = { enc: u8 => { let s = ''; u8 = new Uint8Array(u8); for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }, dec: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)) };
  const ITER = 250000;
  async function deriveKey(subtle, pin, salt, iter) {
    const base = await subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter || ITER }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encryptJSON(crypto, key, salt, obj, iter) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
    return { v: 1, alg: 'AES-GCM', kdf: 'PBKDF2-SHA256', iter: iter || ITER, salt: b64.enc(salt), iv: b64.enc(iv), ct: b64.enc(new Uint8Array(ct)) };
  }
  async function decryptJSON(crypto, key, box) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.dec(box.iv) }, key, b64.dec(box.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  // ---------- Días hábiles / precios caducados ----------
  function businessDaysBetween(fromISO, toISO) { let a = parseD(fromISO), b = parseD(toISO), n = 0; if (b <= a) return 0; for (let t = a + DAY; t <= b; t += DAY) { const wd = new Date(t).getUTCDay(); if (wd !== 0 && wd !== 6) n++; } return n; }

  // ---------- Ética ----------
  const ETHICS = ['petrol', 'oil', 'gas natural', 'energy', 'exxon', 'chevron', 'shell', 'bp ', 'totalenergies', 'repsol', 'cepsa', 'moeve', 'eni ', 'equinor', 'conocophillips', 'occidental', 'saudi aramco', 'aramco', 'petrobras', 'coal', 'carbón', 'carbon', 'lockheed', 'raytheon', 'rtx', 'northrop', 'general dynamics', 'bae systems', 'rheinmetall', 'leonardo', 'thales', 'indra', 'saab', 'hensoldt', 'kongsberg', 'elbit', 'l3harris', 'huntington ingalls', 'armas', 'defensa', 'defense', 'defence', 'weapons', 'philip morris', 'altria', 'british american tobacco', 'imperial brands', 'japan tobacco', 'tabaco', 'tobacco', 'logista', 'swedish match'];
  function ethicsHit(name, ticker) { const s = (' ' + (name || '') + ' ' + (ticker || '') + ' ').toLowerCase(); return ETHICS.find(k => s.includes(k.toLowerCase())) || null; }

  return { DAY, r2, sum, parseD, isoD, daysBetween, daysInMonth, uid, fmtNum, fmtEur, fmtPct, parseNum, fmtDate,
    dietz, dietzPeriod, twrIndex, twrStats, xnpv, xirr, mean, sd, median, skew, kurt, volAnn, drawdown, sharpe, sortino, rolling12, pearson, hhi, normPdf,
    fifo, rebalance, fvScenario, fvPath, pmtNeeded, mulberry32, gaussian, portfolioParams, lognormalMonthly, monteCarlo,
    b64, ITER, deriveKey, encryptJSON, decryptJSON, businessDaysBetween, ETHICS, ethicsHit };
});
