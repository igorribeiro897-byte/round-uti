/* Round UTI: formato dos dados e junção campo a campo.
 * Cada registro (configuração, internação ou um dia de uma internação) é um mapa plano:
 *   f = { 'caminho.do.campo': [valor, horaDaMudanca] }
 * Juntar dois aparelhos = para cada campo, vale a mudança mais recente. A ordem não importa e repetir não muda nada.
 * Funciona no navegador (window.Dados) e no Node (testes).
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.Dados = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const KEEP = 10; // dias de registro guardados
  const p2 = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const at = s => { const [a, b, c] = s.split('-'); return new Date(+a, b - 1, +c); };
  const shift = (s, n) => { const d = at(s); d.setDate(d.getDate() + n); return iso(d); };
  const dd = (a, b) => Math.round((at(b) - at(a)) / 864e5);

  /* ---------- campos ---------- */
  function set(f, path, v, now) {
    const old = f[path];
    if (old ? old[0] === v : v === '') return false;
    f[path] = [v, Math.max(now, old ? old[1] + 1 : 0)];
    return true;
  }
  // Empate de hora: decide pelo valor, para os dois aparelhos chegarem ao mesmo resultado.
  const wins = (a, b) => a[1] !== b[1] ? a[1] > b[1] : JSON.stringify(a[0]) >= JSON.stringify(b[0]);
  function merge(a, b) {
    const o = { ...a };
    for (const k in b) if (!Object.hasOwn(o, k) || !wins(o[k], b[k])) o[k] = b[k];
    return o;
  }
  const same = (a, b) => {
    const x = Object.keys(a);
    return x.length === Object.keys(b).length && x.every(k => Object.hasOwn(b, k) && a[k][1] === b[k][1] && a[k][0] === b[k][0]);
  };
  // Mapa plano → objeto aninhado, para as telas. Caminhos perigosos são ignorados.
  function view(f) {
    const o = {};
    for (const k in f) {
      const parts = k.split('.');
      if (parts.some(p => p === '__proto__' || p === 'constructor' || p === 'prototype')) continue;
      let x = o;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!x[parts[i]] || typeof x[parts[i]] !== 'object') x[parts[i]] = {};
        x = x[parts[i]];
      }
      x[parts[parts.length - 1]] = f[k][0];
    }
    return o;
  }
  // Itens de lista (pendências, metas, ATB, dispositivos, hospitais) que não foram removidos.
  const ents = m => Object.entries(m || {}).filter(e => e[1] && typeof e[1] === 'object' && !e[1].x);

  /* ---------- limpeza ---------- */
  const oldDay = (dia, today) => dia < shift(today, -KEEP);
  // Tira da internação o que foi concluído ou removido há mais de KEEP dias. Pendência aberta nunca sai.
  function clean(f, today) {
    const limit = at(shift(today, -KEEP)).getTime(), gone = [];
    const v = view(f);
    for (const list of ['pend', 'atb', 'dis']) for (const id in v[list] || {}) {
      const x = v[list][id], pre = list + '.' + id + '.';
      const done = list === 'pend' && x.done && oldDay(x.done, today);
      if (done || (x.x && (f[pre + 'x'] || [0, 0])[1] < limit)) gone.push(pre);
    }
    if (!gone.length) return f;
    const o = {};
    for (const k in f) if (!gone.some(p => k.startsWith(p))) o[k] = f[k];
    return o;
  }

  /* ---------- ids ---------- */
  function uid() {
    const u = globalThis.crypto.getRandomValues(new Uint8Array(10));
    return Array.from(u, b => (b % 36).toString(36)).join('');
  }
  const flat = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const norm = s => flat(s).replace(/[^A-Z0-9]+/g, ' ').trim();
  // Id fixo pelo texto: importar o mesmo item duas vezes (ou nos dois aparelhos) não duplica.
  function fixedId(s) {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (const c of norm(s)) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
    return 't' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }
  const dayId = (stay, dia) => stay + '_' + dia.replace(/-/g, '');

  return { KEEP, p2, iso, at, shift, dd, set, merge, same, view, ents, oldDay, clean, uid, flat, norm, fixedId, dayId };
});
