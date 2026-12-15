/* Patrimonio — análisis, alertas y resumen para Dinerín (sin DOM). Navegador: window.PA; Node: require. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'), require('./model.js'));
  else root.PA = factory(root.PL, root.PM);
})(typeof self !== 'undefined' ? self : this, function (PL, PM) {
  'use strict';
  const sum = PL.sum, r2 = PL.r2, D = s => PL.parseD(s);
  const rnd = (x, d) => x == null || !isFinite(x) ? null : Math.round(x * Math.pow(10, d)) / Math.pow(10, d);
  const fmtE = (x, d) => PL.fmtEur(x, d == null ? 0 : d), fmtP = (x, d, s) => PL.fmtPct(x, d == null ? 1 : d, s), fmtN = (x, d) => PL.fmtNum(x, d);
  const isoOf = ms => PL.isoD(ms);

  // ---------- Semana ISO ----------
  function isoWeek(iso) {
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d)); const dow = (dt.getUTCDay() + 6) % 7;
    const thu = new Date(dt.getTime() + (3 - dow) * 86400000); const wy = thu.getUTCFullYear(); const jan4 = new Date(Date.UTC(wy, 0, 4));
    const w = 1 + Math.round(((thu.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
    const mon = new Date(dt.getTime() - dow * 86400000), sun = new Date(mon.getTime() + 6 * 86400000);
    return { year: wy, week: w, key: wy + '-W' + String(w).padStart(2, '0'), monday: isoOf(mon.getTime()), sunday: isoOf(sun.getTime()) };
  }

  // ---------- 1 · Colchón de emergencia ----------
  const EM_RX = /trade\s*republic|bbva/i;
  function defaultEmergencyIds(assets) { return assets.filter(a => !a.archived && a.type === 'cuenta' && EM_RX.test((a.broker || '') + ' ' + (a.name || ''))).map(a => a.id); }
  // Migración idempotente: lista de cuentas del colchón (Trade Republic + BBVA por defecto; si no se reconocen, las del bucket antiguo «emergencia»).
  function migrateEmergency(st) {
    st.goals = st.goals || {}; const g = st.goals.emergency = st.goals.emergency || { min_months: 4 };
    if (Array.isArray(g.asset_ids)) return false;
    let ids = defaultEmergencyIds(st.assets || []);
    if (!ids.length) ids = (st.assets || []).filter(a => !a.archived && a.bucket === 'emergencia').map(a => a.id);
    g.asset_ids = ids;
    for (const a of st.assets || []) if (ids.includes(a.id) && a.bucket === 'otro') a.bucket = 'emergencia';
    return true;
  }
  // rows: filas de PM.current (con .value en euros)
  function emergency(state, rows) {
    const g = (state.goals && state.goals.emergency) || {}; const ids = Array.isArray(g.asset_ids) ? g.asset_ids : [];
    const sel = rows.filter(r => ids.includes(r.a.id) && !r.a.archived);
    const v = sum(sel.map(r => r.value)); const spend = state.settings.monthly_spend || 0; const min = g.min_months || 4;
    const months = spend > 0 && sel.length ? v / spend : null;
    return { ids: sel.map(r => r.a.id), accounts: sel.map(r => ({ id: r.a.id, name: r.a.name, broker: r.a.broker || '', value: r.value })), names: sel.map(r => r.a.name), v, spend, months, min, below: months != null && months < min, missing: months != null && months < min ? Math.max(0, min * spend - v) : 0 };
  }

  // ---------- 1b · Plan 2027 (líquido hacia un objetivo + mes normal + reglas) ----------
  // Todas las cifras viven en el estado cifrado (goals.plan2027); aquí no hay ningún importe.
  const PLAN_NUM = ['income', 'bonus', 'common', 'own_spend', 'liquid_goal', 'liquid_monthly', 'feb_extra', 'cap_games', 'saving_after', 'spend_drop', 'installments'];
  const PLAN_RX = /trade\s*republic/i, MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function planDefaults() { const o = {}; for (const k of PLAN_NUM) o[k] = null; o.first_month = ''; o.asset_ids = null; return o; }
  const pnum = v => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
  const monthLabel = (y, m) => MES[m - 1] + ' de ' + y;
  const ymAdd = (y, m, n) => { const t = y * 12 + (m - 1) + n; return [Math.floor(t / 12), (t % 12) + 1]; };
  const parseYM = s => { const m = /^(\d{4})-(\d{2})/.exec(String(s || '')); return m && +m[2] >= 1 && +m[2] <= 12 ? [+m[1], +m[2]] : null; };
  // Cuentas del plan: las elegidas; si aún no se ha elegido (asset_ids null), las de Trade Republic (sin BBVA).
  function planIds(state) {
    const g = (state.goals && state.goals.plan2027) || {}; const assets = state.assets || [];
    if (Array.isArray(g.asset_ids)) return g.asset_ids.filter(id => assets.some(a => a.id === id && !a.archived));
    return assets.filter(a => !a.archived && a.type === 'cuenta' && PLAN_RX.test((a.broker || '') + ' ' + (a.name || ''))).map(a => a.id);
  }
  function planLiquid(state, rows) {
    const ids = planIds(state); const sel = rows.filter(r => ids.includes(r.a.id) && !r.a.archived);
    return { ids: sel.map(r => r.a.id), accounts: sel.map(r => ({ id: r.a.id, name: r.a.name, broker: r.a.broker || '', value: r.value })), v: sum(sel.map(r => r.value)) };
  }
  // ¿Hay algo configurado aparte de nómina y bonus (que pueden venir de Ajustes)?
  function planConfigured(g) { g = g || {}; return PLAN_NUM.some(k => k !== 'income' && k !== 'bonus' && pnum(g[k]) != null) || !!parseYM(g.first_month) || Array.isArray(g.asset_ids); }
  // Proyección: las aportaciones empiezan el mes SIGUIENTE a today; en febrero se suma el extra. Se para al llegar al objetivo.
  function planProject(o) {
    const goal = pnum(o.goal), bal = isFinite(o.balance) ? o.balance : null, mon = pnum(o.monthly) || 0, extra = pnum(o.febExtra) || 0, cap = o.maxMonths || 240;
    if (goal == null || goal <= 0) return { status: 'sin-objetivo' };
    if (bal == null) return { status: 'sin-saldo' };
    if (bal >= goal) return { status: 'alcanzado', balance: bal };
    if (mon <= 0 && extra <= 0) return { status: 'sin-aportacion', missing: goal - bal };
    const t = parseYM(o.today); if (!t) return { status: 'sin-objetivo' };
    let b = bal, y = t[0], m = t[1];
    for (let i = 1; i <= cap; i++) {
      [y, m] = ymAdd(y, m, 1); b += mon + (m === 2 ? extra : 0);
      if (b >= goal - 1e-9) return { status: 'llega', year: y, month: m, months: i, balance: r2(b), label: monthLabel(y, m) };
    }
    return { status: 'lejos', missing: goal - bal, years: Math.round(cap / 12) };
  }
  const planCoverage = g => { const goal = pnum(g.liquid_goal), com = pnum(g.common); return goal > 0 && com > 0 ? goal / com : null; };
  // Mes normal: nómina − cuenta común − gasto propio (nómina cae a Ajustes si el plan no tiene la suya).
  function planMonth(g, settings) {
    g = g || {}; const inc = pnum(g.income) != null ? pnum(g.income) : (settings && settings.monthly_income > 0 ? settings.monthly_income : null);
    const com = pnum(g.common), own = pnum(g.own_spend), drop = pnum(g.spend_drop);
    if (inc == null || com == null || own == null) return { ok: false, income: inc, common: com, own };
    const net = inc - com - own; const out = { ok: true, income: inc, common: com, own, net, after: null, afterFrom: null };
    if (drop > 0) { out.after = net + drop; out.drop = drop; const f = parseYM(g.first_month), n = pnum(g.installments); if (f && n > 0) { const e = ymAdd(f[0], f[1], Math.round(n)); out.afterFrom = monthLabel(e[0], e[1]); } }
    return out;
  }
  // Tres reglas cortas con los valores editables; si falta algo, se suaviza o se oculta.
  function planRules(g) {
    g = g || {}; const rules = []; const E = x => fmtE(x, Number.isInteger(x) ? 0 : 2);
    const cap = pnum(g.cap_games); if (cap != null) rules.push('Tope de ' + E(cap) + '/mes en juegos y suscripciones propias.');
    const n = pnum(g.installments), f = parseYM(g.first_month), sv = pnum(g.saving_after);
    if (n > 0) { const k = Math.round(n); let t = k === 1 ? 'Queda 1 entrega de Warhammer con Salvat' : 'Quedan ' + k + ' entregas de Warhammer con Salvat';
      if (f) { const e = ymAdd(f[0], f[1], k - 1); t += k === 1 ? ' (' + monthLabel(f[0], f[1]) + ')' : ', de ' + (e[0] === f[0] ? MES[f[1] - 1] : monthLabel(f[0], f[1])) + ' a ' + monthLabel(e[0], e[1]); }
      t += sv != null ? '; después, ' + E(sv) + '/mes van al ahorro.' : '.'; rules.push(t); }
    const mon = pnum(g.liquid_monthly), ex = pnum(g.feb_extra), goal = pnum(g.liquid_goal);
    if (mon > 0) rules.push(E(mon) + '/mes al líquido' + (ex > 0 ? ' más ' + E(ex) + ' extra en febrero' : '') + (goal > 0 ? ', hasta llegar a ' + E(goal) : '') + '; a partir de ahí esos ' + E(mon) + ' pueden ir a la hucha del coche o a fondos.');
    return rules;
  }

  // ---------- 2 · Cierre por fondo ----------
  // funds [{id, value, target}], planAmt = aportación del mes (p. ej. 300), overrides {id: importe real}
  function fundPlan(funds, planAmt, overrides) {
    overrides = overrides || {};
    if (!funds.length) return { rows: [], plan: planAmt, total: 0, diff: -planAmt, suggestedTotal: 0 };
    const R = PL.rebalance(funds, planAmt);
    const rows = R.rows.map(r => ({ id: r.id, value: r.value, curPct: r.curPct, targetPct: r.targetPct, suggested: r2(Math.max(0, r.buy)) }));
    const diff = r2(planAmt - sum(rows.map(r => r.suggested))); // el redondeo no pierde céntimos
    if (rows.length && Math.abs(diff) >= 0.005 && planAmt > 0) { const big = rows.reduce((m, r) => r.suggested > m.suggested ? r : m, rows[0]); big.suggested = r2(big.suggested + diff); }
    for (const r of rows) { const has = overrides[r.id] != null && isFinite(overrides[r.id]); r.overridden = has; r.real = has ? Math.max(0, overrides[r.id]) : r.suggested; r.diff = r2(r.real - r.suggested); }
    const total = r2(sum(rows.map(r => r.real)));
    return { rows, plan: planAmt, total, diff: r2(total - planAmt), suggestedTotal: r2(sum(rows.map(r => r.suggested))) };
  }

  // ---------- 3a · Crecimiento: aportaciones frente a rentabilidad ----------
  function intervals(state, cur, pts, today) {
    const idx = PM.byId(state); const out = [];
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i], q = pts[i - 1]; const dFin = p.fin - q.fin, known = p.ret != null && p.flow != null;
      const contrib = known ? p.flow : 0, ret = known ? p.ret : 0;
      out.push({ from: q.date, to: p.date, known, contrib, ret, other: known ? dFin - contrib - ret : dFin, home: p.home - q.home, dFin });
    }
    const last = pts[pts.length - 1];
    if (cur && last && D(today) > D(last.date)) {
      const fl = state.flows.filter(f => D(f.date) > D(last.date) && D(f.date) <= D(today)); const flow = sum(fl.map(f => PM.perfAmount(f, idx)));
      const dPerf = cur.perfTotal - last.perf, dFin = cur.finTotal - last.fin;
      out.push({ from: last.date, to: today, known: true, contrib: flow, ret: dPerf - flow, other: dFin - dPerf, home: cur.homeNet - last.home, dFin, now: true });
    }
    return out;
  }
  function periodStart(kind, dates, today) {
    const y = Number(today.slice(0, 4)); let limit = null;
    if (kind === 'month') limit = today.slice(0, 8) + '01'; else if (kind === 'ytd') limit = (y - 1) + '-12-31'; else if (kind === 'y12') limit = (y - 1) + today.slice(4);
    if (!limit) return dates[0]; let st = null; for (const d of dates) if (d <= limit) st = d;
    st = st || dates[0]; if (st === dates[dates.length - 1] && dates.length > 1) st = dates[dates.length - 2]; return st;
  }
  const PERIODS = { month: 'Este mes', ytd: 'En el año', y12: 'Últimos 12 meses', all: 'Desde el inicio' };
  function growthSplit(state, cur, pts, today, includeHome) {
    includeHome = includeHome == null ? !!state.settings.include_home : includeHome;
    const ivs = intervals(state, cur, pts, today); const dates = pts.map(p => p.date); if (ivs.length && ivs[ivs.length - 1].now) dates.push(today);
    const netAt = {}; pts.forEach(p => netAt[p.date] = p.fin + (includeHome ? p.home : 0)); if (cur && dates[dates.length - 1] === today && !netAt[today]) netAt[today] = cur.finTotal + (includeHome ? cur.homeNet : 0);
    const periods = {};
    for (const k of Object.keys(PERIODS)) {
      if (!dates.length) { periods[k] = null; continue; }
      const from = periodStart(k, dates, today), to = dates[dates.length - 1]; const sel = ivs.filter(v => v.from >= from);
      const P = { key: k, label: PERIODS[k], from, to, start: netAt[from], end: netAt[to], contrib: sum(sel.map(v => v.contrib)), ret: sum(sel.map(v => v.ret)), other: sum(sel.map(v => v.other)), home: includeHome ? sum(sel.map(v => v.home)) : 0, unknown: sum(sel.filter(v => !v.known).map(v => v.dFin)), months: sel.length, includeHome };
      P.delta = P.contrib + P.ret + P.other + P.home; P.known = !sel.some(v => !v.known);
      P.shareContrib = (P.contrib + P.ret) !== 0 && P.contrib >= 0 && P.ret >= 0 ? P.contrib / (P.contrib + P.ret) : null;
      periods[k] = P;
    }
    let cc = 0, cr = 0, co = 0, ch = 0; const monthly = ivs.map(v => { cc += v.contrib; cr += v.ret; co += v.other; ch += includeHome ? v.home : 0; return Object.assign({}, v, { home: includeHome ? v.home : 0, label: v.to, cumContrib: cc, cumRet: cr, cumOther: co, cumHome: ch, total: v.contrib + v.ret + v.other + (includeHome ? v.home : 0) }); });
    return { periods, monthly, includeHome };
  }

  // ---------- 3b · Rentabilidad por activo ----------
  const lotCash = l => l.side === 'compra' ? l.units * l.price + (l.fees || 0) : l.units * l.price - (l.fees || 0);
  function assetReturns(state, rows, today) {
    const snaps = state.snapshots.slice().sort((a, b) => D(a.date) - D(b.date)); const total = sum(rows.filter(r => PM.isPerf(r.a)).map(r => r.value)); const out = [];
    for (const r of rows) {
      const a = r.a; if (!PM.isPerf(a) || a.type === 'cuenta') continue;
      const o = { id: a.id, name: a.name, type: a.type, category: PM.CAT[a.type], bucket: a.bucket || null, value: r2(r.value), share: total > 0 ? r.value / total : 0, contributed: null, proceeds: 0, gain: null, simple: null, xirr: null, ret: null, retKind: null, basis: null, days: 0, since: null };
      let cfs = null;
      if (a.lots && a.lots.length) {
        const buys = a.lots.filter(l => l.side === 'compra'), sells = a.lots.filter(l => l.side !== 'compra'); const F = PL.fifo(a.lots);
        o.contributed = r2(sum(buys.map(lotCash))); o.proceeds = r2(sum(sells.map(lotCash))); o.gain = r2(r.value + o.proceeds - o.contributed); o.basis = 'operaciones (FIFO)';
        o.realized = r2(sum(F.realized.map(x => x.gain))); o.openCost = r2(F.cost);
        cfs = a.lots.map(l => ({ date: l.date, amount: l.side === 'compra' ? -lotCash(l) : lotCash(l) }));
      } else {
        let first = null; for (const s of snaps) if (s.values && s.values[a.id] != null && s.values[a.id] > 0) { first = { date: s.date, v: s.values[a.id] }; break; }
        const fl = first ? state.flows.filter(f => (f.to === a.id || f.from === a.id) && D(f.date) > D(first.date) && D(f.date) <= D(today)) : [];
        const net = sum(fl.map(f => PM.assetFlow(f, a.id)));
        if (PM.isPriced(a) && a.avg_price > 0 && a.units > 0) { o.contributed = r2(a.units * a.avg_price); o.basis = 'precio medio de compra'; }
        else if (first) { o.contributed = r2(first.v + net); o.basis = 'primer cierre + aportaciones'; }
        if (o.contributed != null) o.gain = r2(r.value - o.contributed);
        if (first) cfs = [{ date: first.date, amount: -first.v }].concat(fl.map(f => ({ date: f.date, amount: -PM.assetFlow(f, a.id) })));
      }
      if (cfs && cfs.length) {
        const start = cfs.map(c => c.date).sort()[0]; o.since = start; o.days = PL.daysBetween(start, today);
        if (o.days >= 90 && r.value > 0) { const x = PL.xirr(cfs.concat([{ date: today, amount: r.value }])); if (x != null && isFinite(x) && Math.abs(x) < 10) o.xirr = x; }
      }
      if (o.contributed > 0 && o.gain != null) o.simple = o.gain / o.contributed;
      if (o.xirr != null) { o.ret = o.xirr; o.retKind = 'xirr'; } else if (o.simple != null) { o.ret = o.simple; o.retKind = 'simple'; }
      out.push(o);
    }
    return out;
  }

  // ---------- 3c · Alertas y resumen mensual ----------
  function fundDrift(rows) {
    const fs = rows.filter(r => r.a.target > 0 && !r.a.archived); const tot = sum(fs.map(r => r.value)), tt = sum(fs.map(r => r.a.target)) || 1;
    return fs.map(r => { const cur = tot > 0 ? r.value / tot : 0, tgt = r.a.target / tt; return { id: r.a.id, name: r.a.name, value: r.value, curPct: cur, targetPct: tgt, drift: cur - tgt }; });
  }
  function recurringStatus(state, today) {
    return state.recurring.filter(r => r.active !== false).map(r => { const ds = state.flows.filter(f => f.rec_id === r.id).map(f => f.date).sort(); return { id: r.id, name: r.name, lastDate: ds.length ? ds[ds.length - 1] : null, amount: PM.recurringAmount(r, today.slice(0, 7)) }; });
  }
  function bigMoves(state, rows, today, thr) {
    const ls = state.snapshots.slice().sort((a, b) => D(b.date) - D(a.date))[0]; if (!ls || !ls.values) return [];
    const out = [];
    for (const r of rows) {
      const a = r.a; if (!PM.isPerf(a) || a.type === 'cuenta') continue; const prev = ls.values[a.id]; if (!(prev > 0)) continue;
      const fl = sum(state.flows.filter(f => D(f.date) > D(ls.date) && D(f.date) <= D(today)).map(f => PM.assetFlow(f, a.id)));
      const eur = r.value - prev - fl, pct = eur / prev; if (Math.abs(pct) >= thr && Math.abs(eur) >= 100) out.push({ id: a.id, name: a.name, pct, eur, since: ls.date });
    }
    return out.sort((x, y) => Math.abs(y.eur) - Math.abs(x.eur));
  }
  const LV = { bad: 0, warn: 1, info: 2, ok: 3 };
  function buildAlerts(i) {
    const out = []; const add = (id, level, icon, text) => out.push({ id, level, icon, text });
    const em = i.emergency;
    if (em && em.months != null) {
      if (em.below) add('emergency', 'bad', '🛟', 'Colchón de emergencia bajo: cubre ' + fmtN(em.months, 1) + ' meses de gasto (mínimo ' + em.min + '). Te faltan ' + fmtE(em.missing, 0) + ' para llegar al mínimo.');
      else add('emergency', 'ok', '🛟', 'Colchón de emergencia en orden: ' + fmtN(em.months, 1) + ' meses de gasto (' + fmtE(em.v, 0) + ').');
    } else if (em && !em.accounts.length) add('emergency', 'warn', '🛟', 'No has elegido las cuentas del colchón de emergencia (Objetivos → Colchón → editar).');
    const drift = (i.funds || []).filter(f => Math.abs(f.drift) > i.driftThr).sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift));
    for (const f of drift.slice(0, 3)) add('drift:' + f.id, 'warn', '⚖️', 'Desvío de asignación: ' + f.name + ' está ' + fmtN(Math.abs(f.drift) * 100, 1) + ' puntos ' + (f.drift > 0 ? 'por encima' : 'por debajo') + ' de su objetivo (' + fmtP(f.curPct, 1) + ' frente a ' + fmtP(f.targetPct, 0) + ').');
    if (i.lastClose && PL.daysBetween(i.lastClose, i.today) >= 28) add('close_due', 'warn', '🗓️', 'Toca cerrar el mes: el último cierre es del ' + PL.fmtDate(i.lastClose) + '.');
    if (i.lastClose) for (const r of i.recurring || []) if (r.lastDate && PL.daysBetween(r.lastDate, i.today) > 45) add('missed:' + r.id, 'warn', '📭', 'No hay aportación registrada de «' + r.name + '» desde el ' + PL.fmtDate(r.lastDate) + ' (más de 45 días).');
    for (const m of (i.moves || []).slice(0, 3)) add('move:' + m.id, m.pct < 0 ? 'warn' : 'info', m.pct < 0 ? '📉' : '📈', 'Movimiento fuerte: ' + m.name + ' ' + fmtP(m.pct, 1, true) + ' (' + (m.eur >= 0 ? '+' : '−') + fmtE(Math.abs(m.eur), 0) + ') desde el cierre del ' + PL.fmtDate(m.since) + '.');
    const car = i.car;
    if (car && car.target > 0) {
      if (car.val >= car.target) add('car', 'ok', '🚗', 'Hucha del coche: objetivo de ' + fmtE(car.target, 0) + ' alcanzado.');
      else if (car.deadline && !(car.n > 0)) add('car', 'bad', '🚗', 'Hucha del coche: la fecha meta (' + car.deadline.split('-').reverse().join('/') + ') ya ha llegado y faltan ' + fmtE(car.target - car.val, 0) + '.');
      else if (car.deadline && car.needR != null) {
        if (car.mon + 0.005 < car.needR) add('car', car.mon < 0.8 * car.needR ? 'bad' : 'warn', '🚗', 'Hucha del coche por detrás del plan: aportas ' + fmtE(car.mon, 0) + '/mes y, con una rentabilidad del ' + fmtP(car.R, 1) + ', necesitas ' + fmtE(car.needR, 0) + '/mes para llegar a ' + fmtE(car.target, 0) + ' en ' + car.deadline.split('-').reverse().join('/') + ' (faltan ' + fmtE(car.target - car.val, 0) + ').');
        else add('car', 'ok', '🚗', 'Hucha del coche va según el plan: aportas ' + fmtE(car.mon, 0) + '/mes y necesitas ' + fmtE(car.needR, 0) + '/mes.');
      }
    }
    for (const r of i.rules || []) { if (r.hit) add('rule:' + r.id, 'bad', '🧨', 'Regla activada: ' + r.action); else if (r.near) add('rule:' + r.id, 'warn', '🧨', 'Cerca del umbral de la regla «' + r.action + '»: faltan ' + fmtP(-r.toGo, 1) + ' de caída.'); }
    return out.sort((a, b) => LV[a.level] - LV[b.level]);
  }
  function narrative(g, em) {
    const out = []; const m = g && g.periods && g.periods.month;
    if (m && m.months) {
      const s = 'Desde el ' + PL.fmtDate(m.from) + ' tu patrimonio' + (g.includeHome ? '' : ' (sin vivienda)') + ' ha pasado de ' + fmtE(m.start, 0) + ' a ' + fmtE(m.end, 0) + ' (' + (m.delta >= 0 ? '+' : '−') + fmtE(Math.abs(m.delta), 0) + ').';
      out.push(s);
      if (m.known) out.push('Has aportado ' + fmtE(m.contrib, 0) + ' y las inversiones han ' + (m.ret >= 0 ? 'ganado ' : 'perdido ') + fmtE(Math.abs(m.ret), 0) + '.' + (Math.abs(m.other) >= 1 ? ' El resto (' + (m.other >= 0 ? '+' : '−') + fmtE(Math.abs(m.other), 0) + ') viene de cuentas fuera de la rentabilidad.' : ''));
    }
    const y = g && g.periods && g.periods.ytd; if (y && y.months && y.known) out.push('En lo que va de año: aportaciones ' + fmtE(y.contrib, 0) + ' y rentabilidad ' + (y.ret >= 0 ? '+' : '−') + fmtE(Math.abs(y.ret), 0) + '.');
    if (em && em.months != null) out.push('El colchón de emergencia cubre ' + fmtN(em.months, 1) + ' meses de gasto.');
    return out;
  }
  function collect(state, c, M, today, ex) {
    ex = ex || {}; const st = state.settings;
    const growth = growthSplit(state, c, M.pts, today); const assets = assetReturns(state, c.rows, today); const em = emergency(state, c.rows);
    const funds = fundDrift(c.rows); const recurring = recurringStatus(state, today); const driftThr = st.drift_thr != null ? st.drift_thr : 0.05, bigThr = st.big_move_thr != null ? st.big_move_thr : 0.1;
    const moves = bigMoves(state, c.rows, today, bigThr); const ls = state.snapshots.slice().sort((a, b) => D(b.date) - D(a.date))[0];
    const alerts = buildAlerts({ today, emergency: em, funds, driftThr, recurring, moves, car: ex.car || null, rules: ex.rules || [], lastClose: ls ? ls.date : null });
    return { growth, assets, emergency: em, funds, recurring, moves, alerts, narrative: narrative(growth, em), driftThr, bigThr };
  }

  // ---------- 4 · Resumen semanal para Dinerín ----------
  function contributionsSince(state, today, from) { const idx = PM.byId(state); return r2(sum(state.flows.filter(f => f.date >= from && f.date <= today).map(f => PM.perfAmount(f, idx)))); }
  function buildSummary(state, c, M, today, nowIso, coll, meta) {
    meta = meta || {}; const wk = isoWeek(today); const fin = c.finTotal || 1;
    const catMap = {}; c.rows.forEach(r => { catMap[r.cat] = (catMap[r.cat] || 0) + r.value; });
    const byCat = PM.CATS.filter(k => catMap[k] != null).map(k => ({ category: k, value: r2(catMap[k]), share_of_financial: k === 'Vivienda' || k === 'Hipoteca' ? null : rnd(catMap[k] / fin, 4) }));
    const ret = {}; coll.assets.forEach(x => ret[x.id] = x);
    const assets = c.rows.map(r => { const x = ret[r.a.id]; return { id: r.a.id, name: r.a.name, type: r.a.type, category: r.cat, bucket: r.a.bucket || null, value: r2(r.value), share_of_financial: PM.isHome(r.a) ? null : rnd(r.value / fin, 4), contributed: x ? x.contributed : null, proceeds: x && x.proceeds ? x.proceeds : null, gain_eur: x ? x.gain : null, return_pct: x ? rnd(x.ret, 4) : null, return_kind: x ? x.retKind : null, xirr: x ? rnd(x.xirr, 4) : null, since: x ? x.since : null }; });
    const gp = {}; for (const k of Object.keys(coll.growth.periods)) { const p = coll.growth.periods[k]; gp[k] = p ? { label: p.label, from: p.from, to: p.to, start: r2(p.start), end: r2(p.end), contributions: r2(p.contrib), returns: r2(p.ret), other: r2(p.other), home: r2(p.home), delta: r2(p.delta), fully_split: p.known } : null; }
    const em = coll.emergency; const car = meta.car;
    const closes = M.pts.slice(-12).map(p => ({ date: p.date, net_worth_with_home: r2(p.fin + p.home), net_worth_without_home: r2(p.fin), financial: r2(p.fin), contributions: p.flow != null ? r2(p.flow) : null, return_eur: p.ret != null ? r2(p.ret) : null, return_pct: rnd(p.r, 4), by_category: Object.fromEntries(Object.entries(p.cats || {}).map(([k, v]) => [k, r2(v)])) }));
    return {
      schema_version: 1, app: 'patrimonio', app_version: meta.version || null, generated_at: nowIso, week: wk.key, as_of: today, trigger: meta.trigger || 'weekly', currency: 'EUR',
      net_worth: { with_home: r2(c.netWith), without_home: r2(c.netWithout), financial: r2(c.finTotal), home_net: r2(c.homeNet), includes_home_in_app: !!state.settings.include_home },
      by_category: byCat, assets,
      funds_allocation: coll.funds.map(f => ({ id: f.id, name: f.name, value: r2(f.value), current_pct: rnd(f.curPct, 4), target_pct: rnd(f.targetPct, 4), drift_pp: rnd(f.drift * 100, 2) })),
      contributions: { week: contributionsSince(state, today, wk.monday), month: contributionsSince(state, today, today.slice(0, 8) + '01'), ytd: contributionsSince(state, today, today.slice(0, 4) + '-01-01'), week_from: wk.monday, note: 'Aportaciones netas a la cartera con rentabilidad (retiradas restan); solo las registradas en cierres o movimientos.' },
      growth: gp,
      emergency_fund: { value: r2(em.v), months: rnd(em.months, 2), min_months: em.min, monthly_spend: r2(em.spend), below_min: !!em.below, missing_to_min: r2(em.missing), accounts: em.accounts.map(a => ({ name: a.name, value: r2(a.value) })) },
      goals: { car: car ? { name: 'Hucha del coche', value: r2(car.val), target: car.target, deadline: car.deadline || null, progress: car.target > 0 ? rnd(car.val / car.target, 4) : null, monthly_contribution: r2(car.mon), monthly_needed_at_expected_return: car.needR != null ? r2(car.needR) : null, expected_return: car.R, months_left: car.n } : null,
        pension: meta.pension ? { year: meta.pension.year, contributed: r2(meta.pension.done), limit: meta.pension.limit, left: r2(meta.pension.left) } : null },
      metrics: { twr_cumulative: rnd(M.tw.cum, 4), twr_annualised: rnd(M.tw.ann, 4), xirr: rnd(M.xirr, 4), volatility_annualised: rnd(M.vol, 4), max_drawdown: M.tw.n ? rnd(M.dd.max, 4) : null, sharpe: rnd(M.sharpe, 3), months_of_data: M.tw.n, contributed_total: M.contributed != null ? r2(M.contributed) : null, gain_total: M.gain != null ? r2(M.gain) : null },
      alerts: coll.alerts.map(a => ({ id: a.id, level: a.level, text: a.text })), narrative: coll.narrative,
      monthly_closes: closes
    };
  }
  const SUMMARY_LATEST = 'summary/latest.json', summaryPath = week => 'summary/' + week + '.json', COMMENT_LATEST = 'comments/latest.json', commentPath = week => 'comments/' + week + '.json';

  // ---------- Comentarios de Dinerín ----------
  const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
  function parseComment(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    if (o.schema_version !== 1 || typeof o.body_markdown !== 'string' || typeof o.title !== 'string' || !o.title.trim() || !o.body_markdown.trim()) return null;
    const created = typeof o.created_at === 'string' && !isNaN(Date.parse(o.created_at)) ? o.created_at : null; if (!created) return null;
    const arr = a => (Array.isArray(a) ? a : []).filter(x => typeof x === 'string').slice(0, 20).map(x => clip(x, 500));
    return { schema_version: 1, week: clip(typeof o.week === 'string' ? o.week : '', 12), created_at: created, author: clip(o.author || 'Dinerín', 60), title: clip(o.title, 200), body_markdown: clip(o.body_markdown, 20000), highlights: arr(o.highlights), actions: arr(o.actions) };
  }
  function mergeComments(list, c, max) { const key = x => x.week + '|' + x.created_at; const m = new Map((list || []).map(x => [key(x), x])); if (c) m.set(key(c), c); return Array.from(m.values()).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, max || 12); }
  // Markdown seguro: se escapa TODO el HTML y solo se generan unas pocas etiquetas propias.
  const escH = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function inline(t) {
    let s = escH(t);
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, '$1<em>$2</em>').replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/g, '$1<em>$2</em>');
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, txt, url) => '<a href="' + url + '" target="_blank" rel="noopener noreferrer nofollow">' + txt + '</a>');
    return s;
  }
  function mdToHtml(md) {
    const lines = String(md == null ? '' : md).replace(/\r\n?/g, '\n').split('\n'); const out = []; let list = null, para = [];
    const flushP = () => { if (para.length) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = []; } };
    const closeL = () => { if (list) { out.push('</' + list + '>'); list = null; } };
    for (const raw of lines) {
      const l = raw.replace(/\s+$/, ''); let m;
      if (!l.trim()) { flushP(); closeL(); continue; }
      if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) { flushP(); closeL(); out.push('<h4>' + inline(m[2]) + '</h4>'); continue; }
      if ((m = /^\s*[-*+]\s+(.*)$/.exec(l))) { flushP(); if (list !== 'ul') { closeL(); out.push('<ul>'); list = 'ul'; } out.push('<li>' + inline(m[1]) + '</li>'); continue; }
      if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { flushP(); if (list !== 'ol') { closeL(); out.push('<ol>'); list = 'ol'; } out.push('<li>' + inline(m[1]) + '</li>'); continue; }
      closeL(); para.push(l);
    }
    flushP(); closeL(); return out.join('');
  }
  return { planDefaults, planIds, planLiquid, planConfigured, planProject, planCoverage, planMonth, planRules, PLAN_NUM, isoWeek, EM_RX, defaultEmergencyIds, migrateEmergency, emergency, fundPlan, growthSplit, PERIODS, assetReturns, fundDrift, recurringStatus, bigMoves, buildAlerts, narrative, collect, buildSummary, contributionsSince, SUMMARY_LATEST, summaryPath, COMMENT_LATEST, commentPath, parseComment, mergeComments, mdToHtml, escH };
});
