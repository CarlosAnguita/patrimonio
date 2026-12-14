/* Patrimonio — modelo de datos y series (sin DOM). Navegador: window.PM; Node: require. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.PM = factory(root.PL);
})(typeof self !== 'undefined' ? self : this, function (PL) {
  'use strict';
  const TYPES = { accion: 'Acción', etf: 'ETF', etc: 'ETC', fondo: 'Fondo', plan: 'Plan de pensiones', p2p: 'P2P', cuenta: 'Cuenta', cripto: 'Cripto', inmueble: 'Inmueble', deuda: 'Deuda' };
  const CAT = { accion: 'Acciones', etf: 'ETF', etc: 'ETF', fondo: 'Fondos', plan: 'Plan Pensiones', p2p: 'Préstamos', cuenta: 'Líquido', cripto: 'Cripto', inmueble: 'Vivienda', deuda: 'Hipoteca' };
  const CATS = ['Líquido', 'Acciones', 'ETF', 'Fondos', 'Préstamos', 'Plan Pensiones', 'Cripto', 'Vivienda', 'Hipoteca'];
  const BUCKETS = { jubilacion: 'Jubilación', coche: 'Coche', emergencia: 'Emergencia', polvora: 'Pólvora seca', especulativo: 'Especulativo', vivienda: 'Vivienda', otro: 'Otro' };
  const CLASSES = { rv: 'Renta variable', rf: 'Renta fija', liq: 'Liquidez' };
  const REGIONS = ['EEUU', 'Europa', 'Emergentes', 'Japón', 'Otros'];
  const PRICED = new Set(['accion', 'etf', 'etc', 'fondo', 'plan', 'cripto']);
  const LOTS = new Set(['accion', 'etf', 'etc']);
  const isPriced = a => PRICED.has(a.type);
  const isHome = a => a.type === 'inmueble' || a.type === 'deuda';
  const isPerf = a => !!a && !isHome(a) && a.perf !== false;
  const own = a => a.own == null ? 1 : a.own;

  function priceOf(a, ctx) { // ctx: {prices (prices.json), live: {crypto:{id:{eur,date}}, fx}, today}
    const today = ctx.today;
    if (a.manual_price && a.manual_price.price > 0) return { price: a.manual_price.price, date: a.manual_price.date || today, source: 'manual', manual: true };
    if (a.type === 'cripto' && a.crypto_id && ctx.live && ctx.live.crypto && ctx.live.crypto[a.crypto_id]) { const c = ctx.live.crypto[a.crypto_id]; return { price: c.eur, date: c.date || today, source: c.source || 'CoinGecko' }; }
    const p = a.price_id && ctx.prices && ctx.prices.prices && ctx.prices.prices[a.price_id];
    if (p && p.price > 0) return { price: p.price, date: p.date, source: p.source };
    if (a.last_price && a.last_price.price > 0) return { price: a.last_price.price, date: a.last_price.date, source: 'último cierre', fallback: true };
    if (a.avg_price > 0) return { price: a.avg_price, date: null, source: 'precio medio (sin cotización)', fallback: true };
    return { price: 0, date: null, source: 'sin precio', fallback: true };
  }
  function staleness(a, pr, today, cfg) {
    if (!isPriced(a) || pr.manual) return false; if (!pr.date) return true;
    const lim = (a.type === 'fondo' || a.type === 'plan') ? (cfg.stale_fund || 5) : a.type === 'cripto' ? 1 : (cfg.stale_stock || 2);
    return PL.businessDaysBetween(pr.date, today) > lim;
  }
  function valueOf(a, ctx) {
    if (isPriced(a)) { const pr = priceOf(a, ctx); const v = (a.units || 0) * pr.price; return { value: v, gross: v, pr, stale: staleness(a, pr, ctx.today, ctx.cfg || {}) }; }
    const g = a.balance || 0; const v = (a.type === 'deuda' ? -1 : 1) * g * own(a);
    return { value: v, gross: g, pr: null, stale: false };
  }
  function current(state, ctx) {
    const rows = state.assets.filter(a => !a.archived).map(a => { const v = valueOf(a, ctx); return Object.assign({ a, cat: CAT[a.type] }, v, { cost: isPriced(a) ? (a.units || 0) * (a.avg_price || 0) : null }); });
    const fin = rows.filter(r => !isHome(r.a)), home = rows.filter(r => isHome(r.a));
    const finTotal = PL.sum(fin.map(r => r.value)), perfTotal = PL.sum(rows.filter(r => isPerf(r.a)).map(r => r.value));
    const homeNet = PL.sum(home.map(r => r.value));
    return { rows, fin, finTotal, perfTotal, homeNet, netWith: finTotal + homeNet, netWithout: finTotal };
  }

  // ----- Flujos -----
  const byId = (state) => { const m = {}; state.assets.forEach(a => m[a.id] = a); return m; };
  function perfAmount(f, idx) { // flujo externo para la cartera de rentabilidad (+ entra, − sale)
    const to = f.to ? idx[f.to] : null, from = f.from ? idx[f.from] : null;
    return f.amount * ((isPerf(to) ? 1 : 0) - (isPerf(from) ? 1 : 0));
  }
  function assetFlow(f, id) { return (f.to === id ? f.amount : 0) - (f.from === id ? f.amount : 0); }
  const flowKind = f => f.type || (!f.from ? 'aportacion' : !f.to ? 'retirada' : 'traspaso');

  // ----- Fotos (snapshots) -----
  function snapTotals(s, idx) {
    if (s.kind === 'categorias') { const cats = Object.assign({}, s.cats); const fin = PL.sum(Object.entries(cats).filter(([k]) => k !== 'Vivienda' && k !== 'Hipoteca').map(([, v]) => v || 0)); const home = (cats.Vivienda || 0) + (cats.Hipoteca || 0); return { cats, fin, perf: fin, home, byAsset: null }; }
    const cats = {}; let fin = 0, perf = 0, home = 0;
    for (const [id, v] of Object.entries(s.values || {})) {
      const a = idx[id]; const t = a ? a.type : 'cuenta'; const c = CAT[t]; cats[c] = (cats[c] || 0) + v;
      if (a && isHome(a)) home += v; else { fin += v; if (!a || isPerf(a)) perf += v; }
    }
    return { cats, fin, perf, home, byAsset: s.values };
  }
  // Serie mensual: devuelve puntos con r_t (Dietz) sobre la cartera de rentabilidad
  function series(state) {
    const idx = byId(state);
    const snaps = state.snapshots.slice().sort((a, b) => PL.parseD(a.date) - PL.parseD(b.date));
    const pts = snaps.map(s => Object.assign({ s, date: s.date }, snapTotals(s, idx)));
    for (let t = 0; t < pts.length; t++) {
      const p = pts[t]; p.r = null; p.flow = null; p.why = null;
      if (t === 0) { p.why = 'primer punto'; continue; }
      const q = pts[t - 1];
      const fl = state.flows.filter(f => PL.parseD(f.date) > PL.parseD(q.date) && PL.parseD(f.date) <= PL.parseD(p.date));
      const ext = fl.map(f => ({ amount: perfAmount(f, idx), date: f.date })).filter(f => f.amount !== 0);
      p.flow = PL.sum(ext.map(f => f.amount));
      if (!p.s.flows_complete) { p.why = 'sin flujos registrados'; p.flow = null; continue; }
      const r = PL.dietzPeriod(q.perf, p.perf, ext, q.date, p.date);
      if (r == null) { p.why = 'denominador ≤ 0'; continue; }
      p.r = r; p.ret = p.perf - q.perf - p.flow;
      // rentabilidad por activo (solo fotos por activo a ambos lados)
      if (p.byAsset && q.byAsset) {
        p.ra = {}; p.wPrev = {};
        for (const id of new Set(Object.keys(p.byAsset).concat(Object.keys(q.byAsset)))) {
          const a = idx[id]; if (!a || !isPerf(a)) continue;
          const af = fl.map(f => ({ amount: assetFlow(f, id), date: f.date })).filter(f => f.amount !== 0);
          p.ra[id] = PL.dietzPeriod(q.byAsset[id] || 0, p.byAsset[id] || 0, af, q.date, p.date);
          p.wPrev[id] = q.perf > 0 ? (q.byAsset[id] || 0) / q.perf : 0;
        }
      }
    }
    return pts;
  }
  function metrics(state, cur, today) {
    const pts = series(state); const idx = byId(state);
    const rs = pts.slice(1).map(p => p.r);
    const I = PL.twrIndex(rs); const tw = PL.twrStats(rs); const vol = PL.volAnn(rs);
    const rf = state.settings.rf != null ? state.settings.rf : 0.02;
    const dd = PL.drawdown(I, pts.map(p => p.date));
    // inicio de la cadena: foto previa al primer mes con dato
    const firstR = pts.findIndex(p => p.r != null);
    let openI = -1; // primer punto desde el que todos los periodos siguientes tienen flujos
    for (let i = pts.length - 1; i >= 0; i--) { if (i === pts.length - 1 || pts[i + 1].s.flows_complete) openI = i; else break; }
    const open = openI >= 0 ? pts[openI] : null;
    let xirr = null, contributed = null, gain = null, xirrDays = 0;
    if (open && cur) {
      const fl = state.flows.filter(f => PL.parseD(f.date) > PL.parseD(open.date) && PL.parseD(f.date) <= PL.parseD(today));
      const ext = fl.map(f => ({ amount: perfAmount(f, idx), date: f.date })).filter(f => f.amount !== 0);
      const base = state.settings.contrib_before != null && state.settings.contrib_before_date === open.date ? state.settings.contrib_before : open.perf;
      contributed = base + PL.sum(ext.map(f => f.amount)); gain = cur.perfTotal - contributed;
      const cfs = [{ date: open.date, amount: -open.perf }].concat(ext.map(f => ({ date: f.date, amount: -f.amount }))).concat([{ date: today, amount: cur.perfTotal }]);
      xirrDays = PL.daysBetween(open.date, today);
      xirr = xirrDays >= 28 ? PL.xirr(cfs) : null;
    }
    return { pts, rs, I, tw, vol, dd, sharpe: PL.sharpe(tw.ann, vol, rf), sortino: PL.sortino(rs, tw.ann, rf), rolling: PL.rolling12(rs), open, contributed, gain, xirr, xirrDays, rf };
  }
  function recurringAmount(rec, ym) { // ym 'YYYY-MM'
    const y = Number(ym.slice(0, 4)); const n = Math.max(0, y - (rec.base_year || y));
    return PL.r2((rec.amount || 0) * Math.pow(1 + (rec.growth || 0), n));
  }
  return { TYPES, CAT, CATS, BUCKETS, CLASSES, REGIONS, PRICED, LOTS, isPriced, isHome, isPerf, own, priceOf, staleness, valueOf, current, byId, perfAmount, assetFlow, flowKind, snapTotals, series, metrics, recurringAmount };
});
