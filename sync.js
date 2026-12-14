/* Patrimonio — sincronización entre equipos (sin DOM). Navegador: window.PS; Node: require.
   Los datos salen del equipo SOLO cifrados (AES-GCM, clave PBKDF2-SHA256 derivada del PIN, sal e IV aleatorios en cada escritura). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.PS = factory(root.PL);
})(typeof self !== 'undefined' ? self : this, function (PL) {
  'use strict';
  const SEP = '/', EPOCH = '2000-01-01T00:00:00.000Z', FORMAT = 'patrimonio-sync', FORMAT_V = 1;
  const DEVICE_SETTINGS = ['autolock_min', 'browser_fullscreen', 'last_export'];
  const COLLS = [['assets', 'asset'], ['snapshots', 'snapshot'], ['flows', 'flow'], ['recurring', 'recurring'], ['rules', 'rule']];
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const clone = o => JSON.parse(JSON.stringify(o));
  function stable(v) { if (v === undefined) return 'u'; if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']'; if (isObj(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'; return JSON.stringify(v); }
  const eqv = (a, b) => stable(a) === stable(b);

  class SyncError extends Error { constructor(code, msg, extra) { super(msg || code); this.code = code; Object.assign(this, extra || {}); } }
  const MSG = {
    red: 'No hay conexión con GitHub. Los cambios quedan pendientes y se enviarán cuando vuelva la conexión.',
    token: 'El token no es válido o ha caducado. Crea uno nuevo (o edítalo) en GitHub y pégalo de nuevo.',
    acceso: 'El token no tiene acceso al repositorio patrimonio-data. Edítalo en GitHub: añade ese repositorio con permiso «Contents: Read and write».',
    limite: 'GitHub ha limitado temporalmente las peticiones. Se reintentará en unos minutos.',
    servidor: 'GitHub no responde bien ahora mismo. Se reintentará en unos minutos.',
    pin: 'No se pueden abrir los datos de GitHub con el PIN de este equipo. Usa el mismo PIN en todos tus equipos (si lo has cambiado en uno, cámbialo también en el otro). No se ha modificado nada.',
    formato: 'El archivo de GitHub no tiene el formato esperado. No se ha modificado nada.',
    version: 'El archivo de GitHub es de una versión más nueva de la app. Actualiza la app y vuelve a intentarlo.',
    ocupado: 'Otro equipo está guardando a la vez. Inténtalo de nuevo en unos segundos.',
    http: 'GitHub ha devuelto un error inesperado.'
  };
  const explain = e => (e && e.code && MSG[e.code]) || (e && e.message) || 'Error desconocido';

  // ---------- Registros ----------
  function flatten(obj, skipTop, out, prefix) {
    out = out || {}; prefix = prefix || '';
    for (const k of Object.keys(obj)) {
      if (!prefix && skipTop && skipTop.includes(k)) continue;
      const v = obj[k], p = prefix + k;
      if (isObj(v) && Object.keys(v).length) flatten(v, null, out, p + SEP); else out[p] = v;
    }
    return out;
  }
  function unflatten(fields) {
    const o = {};
    for (const p of Object.keys(fields)) {
      const parts = p.split(SEP); let x = o;
      for (let i = 0; i < parts.length - 1; i++) { if (!isObj(x[parts[i]])) x[parts[i]] = {}; x = x[parts[i]]; }
      const last = parts[parts.length - 1], v = fields[p];
      if (isObj(x[last]) && Object.keys(x[last]).length && !isObj(v)) continue; // un hijo con valor gana a una hoja vacía
      x[last] = v;
    }
    return o;
  }
  const skipFor = kind => ['updated_at'].concat(kind === 'asset' ? ['lots'] : [], kind === 'settings' ? DEVICE_SETTINGS : []);
  function eachRecord(state, cb) {
    for (const [coll, kind] of COLLS) for (const o of state[coll] || []) {
      cb(kind + ':' + o.id, o, kind);
      if (coll === 'assets') for (const l of o.lots || []) cb('lot:' + o.id + ':' + l.id, l, 'lot');
    }
    if (state.settings) cb('settings', state.settings, 'settings');
    for (const k of Object.keys(state.goals || {})) cb('goal:' + k, state.goals[k], 'goal');
  }
  function toRecords(state) { const out = {}; eachRecord(state, (key, o, kind) => { out[key] = { kind, f: flatten(o, skipFor(kind)), t: o.updated_at || EPOCH }; }); return out; }
  const sameFields = (a, b) => { const ka = Object.keys(a), kb = Object.keys(b); if (ka.length !== kb.length) return false; for (const k of ka) if (!(k in b) || !eqv(a[k], b[k])) return false; return true; };
  function sameRecords(A, B) { const ka = Object.keys(A), kb = Object.keys(B); if (ka.length !== kb.length) return false; for (const k of ka) if (!B[k] || !sameFields(A[k].f, B[k].f)) return false; return true; }
  const sameKeys = (a, b) => { const ka = Object.keys(a || {}).sort(), kb = Object.keys(b || {}).sort(); return ka.length === kb.length && ka.every((k, i) => k === kb[i]); };

  function emptyState() { return { schema_version: 1, app: 'patrimonio', settings: {}, goals: {}, assets: [], snapshots: [], flows: [], recurring: [], rules: [], tombstones: {} }; }
  function isEmptyState(s) { return !s || COLLS.every(([c]) => !(s[c] && s[c].length)); }
  function migrate(st) {
    for (const [c, kind] of COLLS) { if (!Array.isArray(st[c])) st[c] = []; for (const o of st[c]) { if (!o.id) o.id = PL.uid(kind[0]); if (!o.updated_at) o.updated_at = EPOCH; if (c === 'assets') for (const l of o.lots || []) { if (!l.id) l.id = PL.uid('l'); if (!l.updated_at) l.updated_at = EPOCH; } } }
    st.settings = st.settings || {}; st.goals = st.goals || {}; st.tombstones = isObj(st.tombstones) ? st.tombstones : {};
    if (!st.settings.updated_at) st.settings.updated_at = EPOCH;
    for (const k of Object.keys(st.goals)) if (isObj(st.goals[k]) && !st.goals[k].updated_at) st.goals[k].updated_at = EPOCH;
    return st;
  }
  // Estado que viaja a GitHub: sin ajustes propios de cada equipo.
  function forSync(state) { const s = clone(state); delete s.exported_at; if (s.settings) for (const k of DEVICE_SETTINGS) delete s.settings[k]; return s; }

  // Marca updated_at en lo que ha cambiado respecto a prevRecs y deja lápidas de lo borrado. Devuelve {recs, changed}.
  function stamp(prevRecs, cur, nowIso) {
    cur.tombstones = isObj(cur.tombstones) ? cur.tombstones : {};
    if (!prevRecs) { migrate(cur); return { recs: toRecords(cur), changed: false }; }
    let changed = false; const seen = {}, recs = {};
    eachRecord(cur, (key, o, kind) => {
      seen[key] = 1; const f = flatten(o, skipFor(kind)); const p = prevRecs[key];
      if (!p || !sameFields(p.f, f)) { o.updated_at = nowIso; changed = true; } else if (!o.updated_at) o.updated_at = p.t;
      if (cur.tombstones[key]) { delete cur.tombstones[key]; changed = true; }
      recs[key] = { kind, f, t: o.updated_at };
    });
    for (const key of Object.keys(prevRecs)) if (!seen[key] && !cur.tombstones[key]) { cur.tombstones[key] = nowIso; changed = true; }
    return { recs, changed };
  }

  function build(out, order, local, remote) {
    const st = {}; for (const k of Object.keys(local)) if (!COLLS.some(([c]) => c === k) && k !== 'settings' && k !== 'goals' && k !== 'tombstones') st[k] = clone(local[k]);
    for (const [c] of COLLS) st[c] = [];
    const lots = {};
    for (const key of order) {
      const r = out[key]; if (!r) continue; const o = unflatten(r.f); o.updated_at = r.t;
      if (r.kind === 'lot') { const [, pid] = key.split(':'); (lots[pid] = lots[pid] || []).push(o); continue; }
      const coll = COLLS.find(([, k]) => k === r.kind); if (coll) { if (r.kind === 'asset') o.lots = o.lots || []; st[coll[0]].push(o); }
    }
    for (const a of st.assets) { if (lots[a.id]) a.lots = lots[a.id]; else if (!a.lots || !a.lots.length) delete a.lots; }
    st.settings = out.settings ? Object.assign(unflatten(out.settings.f), { updated_at: out.settings.t }) : clone(local.settings || {});
    for (const k of DEVICE_SETTINGS) if (local.settings && local.settings[k] !== undefined) st.settings[k] = local.settings[k];
    st.goals = {}; for (const key of order) if (key.startsWith('goal:') && out[key]) st.goals[key.slice(5)] = Object.assign(unflatten(out[key].f), { updated_at: out[key].t });
    return st;
  }
  const maxT = (a, b) => (a || EPOCH) > (b || EPOCH) ? a : b;

  // Fusión a tres bandas por registro y campo. choices: {idConflicto: 'local'|'remote'} (por defecto gana «este equipo»).
  function merge3(base, local, remote, choices, nowIso) {
    choices = choices || {}; nowIso = nowIso || new Date().toISOString();
    const B = base ? toRecords(base) : {}, L = toRecords(local), R = toRecords(remote);
    const tL = local.tombstones || {}, tR = remote.tombstones || {};
    const order = []; const seenK = {}; for (const M of [L, R, B]) for (const k of Object.keys(M)) if (!seenK[k]) { seenK[k] = 1; order.push(k); }
    const out = {}, tomb = {}, conflicts = [];
    const choose = (id, c) => { c.id = id; c.chosen = choices[id] || null; conflicts.push(c); return choices[id] || 'local'; };
    for (const key of order) {
      const b = B[key], l = L[key], r = R[key];
      if (l && r) {
        const names = []; const sn = {}; for (const M of [l.f, r.f, b ? b.f : {}]) for (const k of Object.keys(M)) if (!sn[k]) { sn[k] = 1; names.push(k); }
        const f = {};
        for (const k of names) {
          const lv = l.f[k], rv = r.f[k], bv = b ? b.f[k] : undefined; let v;
          if (eqv(lv, rv)) v = lv; else if (eqv(lv, bv)) v = rv; else if (eqv(rv, bv)) v = lv;
          else v = choose(key + '|' + k, { key, kind: 'field', field: k, local: lv, remote: rv, base: bv }) === 'remote' ? rv : lv;
          if (v !== undefined) f[k] = v;
        }
        out[key] = { kind: l.kind, f, t: maxT(l.t, r.t) };
      } else if (l || r) {
        const rec = l || r, side = l ? 'local' : 'remote', otherTomb = l ? tR : tL;
        const deletedOther = !!b || !!otherTomb[key];
        if (!deletedOther) { out[key] = rec; continue; } // alta en un solo equipo
        if (!b && otherTomb[key] && rec.t > otherTomb[key]) { out[key] = rec; continue; } // vuelto a crear después de borrarlo (p. ej. al restaurar una copia)
        const edited = b ? !sameFields(rec.f, b.f) : true;
        if (!edited) { tomb[key] = otherTomb[key] || nowIso; continue; }
        const ch = choose(key + '|#eliminado', { key, kind: 'deleted', recordSide: side, local: l ? 'conservado' : 'eliminado', remote: r ? 'conservado' : 'eliminado' });
        if (ch === side) out[key] = rec; else tomb[key] = otherTomb[key] || nowIso;
      } else if (b || tL[key] || tR[key]) tomb[key] = tL[key] || tR[key] || nowIso;
    }
    // las operaciones de un activo desaparecido se descartan al construir (sin padre)
    const state = build(out, order, local, remote);
    const tombs = {}; const cutoff = Date.parse(nowIso) - 400 * 86400000;
    for (const src of [tL, tR, tomb]) for (const k of Object.keys(src)) if (!out[k] && (Date.parse(src[k]) || 0) > cutoff) tombs[k] = !tombs[k] || src[k] > tombs[k] ? src[k] : tombs[k];
    state.tombstones = tombs;
    const M = toRecords(state);
    const changedLocal = !sameRecords(M, L) || !sameKeys(tombs, tL), changedRemote = !sameRecords(M, R) || !sameKeys(tombs, tR);
    return { state, conflicts, unresolved: conflicts.filter(c => !c.chosen), changedLocal, changedRemote };
  }

  // ---------- Cifrado del archivo remoto ----------
  const rand = n => crypto.getRandomValues(new Uint8Array(n));
  async function seal(pin, state, cache, device) {
    const salt = rand(16); const key = await PL.deriveKey(crypto.subtle, pin, salt, PL.ITER);
    const box = await PL.encryptJSON(crypto, key, salt, { sync_v: FORMAT_V, state: forSync(state) }, PL.ITER);
    if (cache) cache[box.salt] = key;
    return Object.assign({ format: FORMAT }, box, { v: FORMAT_V, written_at: new Date().toISOString(), device: device || null });
  }
  async function open(pin, env, cache) {
    if (!env || env.format !== FORMAT || !env.ct || !env.salt || !env.iv) throw new SyncError('formato');
    if (env.v > FORMAT_V) throw new SyncError('version');
    if (!(env.iter >= 100000 && env.iter <= 2000000)) throw new SyncError('formato');
    let key = cache && cache[env.salt];
    if (!key) key = await PL.deriveKey(crypto.subtle, pin, PL.b64.dec(env.salt), env.iter);
    let payload; try { payload = await PL.decryptJSON(crypto, key, env); } catch (e) { throw new SyncError('pin'); }
    if (!payload || !payload.state || payload.state.app !== 'patrimonio') throw new SyncError('formato');
    if (cache) cache[env.salt] = key;
    return migrate(payload.state);
  }

  // ---------- Cliente de la API de contenidos de GitHub ----------
  function createRemote(o) {
    const owner = o.owner || 'CarlosAnguita', repo = o.repo || 'patrimonio-data', path = o.path || 'data/patrimonio.enc.json', f = o.fetch || ((u, i) => fetch(u, i));
    const api = (o.apiBase || 'https://api.github.com') + '/repos/' + owner + '/' + repo, urlFor = pth => api + '/contents/' + (pth || path);
    const hdr = accept => ({ Authorization: 'Bearer ' + o.token, Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
    async function req(method, u, accept, body) {
      try { return await f(u, { method, cache: 'no-store', headers: Object.assign(hdr(accept), body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }); }
      catch (e) { throw new SyncError('red'); }
    }
    function httpErr(res) {
      if (res.status === 401) return new SyncError('token');
      if (res.status === 403) { const rem = res.headers && res.headers.get && res.headers.get('x-ratelimit-remaining'); return new SyncError(rem === '0' ? 'limite' : 'acceso'); }
      if (res.status === 404) return new SyncError('acceso');
      if (res.status === 429) return new SyncError('limite');
      if (res.status >= 500) return new SyncError('servidor');
      return new SyncError('http', MSG.http + ' (' + res.status + ')');
    }
    const dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(String(b64).replace(/\s/g, '')), c => c.charCodeAt(0)));
    return {
      async get(pth) {
        const url = urlFor(pth); const res = await req('GET', url);
        if (res.status === 404) { const r2 = await req('GET', api); if (r2.ok) return { exists: false }; throw r2.status === 401 ? new SyncError('token') : new SyncError('acceso'); }
        if (!res.ok) throw httpErr(res);
        const j = await res.json(); if (Array.isArray(j) || j.type !== 'file') throw new SyncError('formato');
        let text;
        if (j.encoding === 'base64' && j.content) text = dec(j.content);
        else { const r3 = await req('GET', url, 'application/vnd.github.raw+json'); if (!r3.ok) throw httpErr(r3); text = await r3.text(); } // más de 1 MB: la API no incluye el contenido
        return { exists: true, sha: j.sha, text };
      },
      async put(text, sha, message, pth) {
        const url = urlFor(pth);
        const body = { message: message || 'sync', content: PL.b64.enc(new TextEncoder().encode(text)) }; if (sha) body.sha = sha;
        const res = await req('PUT', url, null, body);
        if (res.status === 409 || res.status === 422) throw new SyncError('sha');
        if (!res.ok) throw httpErr(res);
        const j = await res.json(); return { sha: j.content && j.content.sha };
      },
      async list(dir) { // lista una carpeta del repo: [{name, path, sha, type}] ([] si no existe)
        const res = await req('GET', urlFor(dir));
        if (res.status === 404) { const r2 = await req('GET', api); if (r2.ok) return []; throw r2.status === 401 ? new SyncError('token') : new SyncError('acceso'); }
        if (!res.ok) throw httpErr(res); const j = await res.json(); return Array.isArray(j) ? j.map(x => ({ name: x.name, path: x.path, sha: x.sha, type: x.type })) : [];
      },
      async del(sha, message, pth) { const url = urlFor(pth); const res = await req('DELETE', url, null, { message: message || 'borrar prueba', sha }); if (!res.ok) throw httpErr(res); return true; }
    };
  }

  // ---------- Archivos en claro (resumen para Dinerín / comentarios) ----------
  // Escribe un archivo de texto (crea o actualiza). Reintenta una vez si otro proceso lo cambió a la vez.
  async function putPlain(remote, pth, text, message) {
    for (let k = 0; k < 3; k++) {
      const cur = await remote.get(pth);
      if (cur.exists && cur.text === text) return { sha: cur.sha, unchanged: true };
      try { return await remote.put(text, cur.exists ? cur.sha : null, message, pth); } catch (e) { if (e.code !== 'sha' || k === 2) throw e; }
    }
  }
  // Publica el resumen semanal. force=false: no repite si latest.json ya es de esa semana (p. ej. lo envió el otro equipo).
  async function publishSummary(remote, summary, force) {
    const latestPath = 'summary/latest.json';
    if (!force) { const cur = await remote.get(latestPath); if (cur.exists) { let j = null; try { j = JSON.parse(cur.text); } catch (e) { } if (j && j.week === summary.week) return { status: 'ya-enviado', week: summary.week }; } }
    const text = JSON.stringify(summary, null, 2) + '\n'; const msg = 'resumen ' + summary.week;
    await putPlain(remote, 'summary/' + summary.week + '.json', text, msg);
    await putPlain(remote, latestPath, text, msg);
    return { status: 'enviado', week: summary.week, bytes: text.length };
  }

  // ---------- Una sincronización completa ----------
  // o: {remote, pin, cache, local, base, baseSha, dirty, choices, device, now}
  async function syncOnce(o) {
    const choices = o.choices || {}; const now = (o.now ? o.now() : new Date().toISOString());
    const local = o.local;
    for (let attempt = 0; attempt < 5; attempt++) {
      const rem = await o.remote.get();
      if (!rem.exists) {
        if (isEmptyState(local)) return { status: 'sin-datos-remotos' };
        const env = await seal(o.pin, local, o.cache, o.device);
        try { const r = await o.remote.put(JSON.stringify(env), null, 'sync'); return { status: 'subido', state: local, sha: r.sha }; } catch (e) { if (e.code === 'sha') continue; throw e; }
      }
      if (o.baseSha && rem.sha === o.baseSha && !o.dirty) return { status: 'sin-cambios', sha: rem.sha };
      let env; try { env = JSON.parse(rem.text); } catch (e) { throw new SyncError('formato'); }
      let remoteState, force = false;
      try { remoteState = await open(o.pin, env, o.cache); }
      catch (e) { if (e.code === 'pin' && o.oldPin && o.oldPin !== o.pin) { remoteState = await open(o.oldPin, env, o.cache); force = true; } else throw e; } // PIN cambiado en este equipo: se vuelve a cifrar con el nuevo
      if (isEmptyState(local)) return { status: 'descargado', state: remoteState, sha: rem.sha, changedLocal: true, pushed: false };
      const m = merge3(o.base || null, local, remoteState, choices, now);
      if (m.unresolved.length) return { status: 'conflicto', conflicts: m.conflicts, local, remoteState, sha: rem.sha };
      if (!m.changedRemote && !force) return { status: 'fusionado', state: m.state, sha: rem.sha, pushed: false, changedLocal: m.changedLocal, conflicts: m.conflicts };
      const env2 = await seal(o.pin, m.state, o.cache, o.device);
      try { const r = await o.remote.put(JSON.stringify(env2), rem.sha, 'sync'); return { status: 'fusionado', state: m.state, sha: r.sha, pushed: true, changedLocal: m.changedLocal, conflicts: m.conflicts }; }
      catch (e) { if (e.code === 'sha') continue; throw e; }
    }
    throw new SyncError('ocupado');
  }

  return { SEP, EPOCH, FORMAT, FORMAT_V, DEVICE_SETTINGS, SyncError, MSG, explain, flatten, unflatten, toRecords, eachRecord, sameRecords, emptyState, isEmptyState, migrate, forSync, stamp, merge3, seal, open, createRemote, syncOnce, putPlain, publishSummary, clone, stable, eqv };
});
