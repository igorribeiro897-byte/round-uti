/* Round UTI: listas de toque, tendência dos exames e texto do resumo.
 * Funciona no navegador (window.Regras) e no Node (testes).
 */
(function (root, factory) {
  const m = factory(typeof module === 'object' && module.exports ? require('./dados.js') : root.Dados);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.Regras = m;
})(typeof self !== 'undefined' ? self : this, function (Dados) {
  'use strict';
  const { ents, dd, p2 } = Dados;
  const CK = [['f', 'Dieta e aporte'], ['a', 'Analgesia'], ['s', 'Sedação e despertar'], ['t', 'Profilaxia de TEV'], ['h', 'Cabeceira 30–45°'], ['u', 'Úlcera de estresse'], ['g', 'Controle glicêmico'], ['r', 'TRE / desmame da VM'], ['b', 'Evacuação'], ['i', 'Dispositivos: tirar algum?'], ['d', 'ATB: descalonar?']];
  const PP = ['Repor K', 'Repor Mg', 'Repor P', 'Solicitar rotina', 'URC + HMC + ST', 'POCUS', 'RX de tórax', 'TC de tórax', 'TC de crânio', 'Trocar central', 'PAI', 'Retirar SVD', 'Alta da UTI'];
  const MM = ['PAM ≥ 65', 'BH negativo', 'BH zerado', 'Desmamar nora', 'Reduzir sedação', 'Extubar', 'Progredir dieta', 'Sentar fora do leito'];
  const AB = ['Rocefin', 'Clindamicina', 'Claritromicina', 'Tazocin', 'Meropenem', 'Vancomicina', 'Linezolida'];
  const DV = ['TOT', 'TQT', 'CVC', 'PAI', 'SVD', 'SNE', 'Cateter de HD', 'Dreno'];
  const VT = [['pam', 'PAM', '--pam'], ['fc', 'FC', '--fc'], ['sp', 'SpO2', '--spo'], ['fr', 'FR', '--fr'], ['tp', 'Temp', '--tp']];
  const L1 = [['hb', 'Hb'], ['ht', 'Ht'], ['le', 'Leuco'], ['pl', 'Plaq (mil)'], ['u', 'U'], ['c', 'C'], ['na', 'Na'], ['k', 'K'], ['ca', 'Ca'], ['mg', 'Mg'], ['p', 'P'], ['pcr', 'PCR'], ['la', 'Lact']];
  const L2 = [['tgo', 'TGO'], ['tgp', 'TGP'], ['bt', 'BT'], ['bd', 'BD'], ['bi', 'BI'], ['ggt', 'GGT'], ['fa', 'FA']];
  const GS = [['ph', 'pH'], ['co', 'pCO2'], ['o2', 'pO2'], ['bic', 'HCO3'], ['sat', 'Sat']];
  const HG = ['06', '12', '18', '00'];

  /* Drogas em bomba. Concentração = quantidade ÷ volume final (ampolas + diluente).
   * q: quantidade total na solução, na unidade u; ml: volume final.
   * doses: [unidade, casas, por kg?, por minuto?, limite para o aviso "confira"]. A primeira é a principal. */
  const BIC = [
    // Ampola 4 mL com 4 mg de noradrenalina base (8 mg de hemitartarato).
    { k: 'nor', n: 'Noradrenalina', dil: '4 amp + 234 mL SG5%', q: 16000, ml: 250, u: 'mcg', doses: [['mcg/kg/min', 3, 1, 1, 3], ['mcg/min', 1, 0, 1]] },
    { k: 'norc', n: 'Noradrenalina concentrada', dil: '8 amp + 218 mL SG5%', q: 32000, ml: 250, u: 'mcg', doses: [['mcg/kg/min', 3, 1, 1, 3], ['mcg/min', 1, 0, 1]] },
    // Ampola 1 mL com 20 U.
    { k: 'vas', n: 'Vasopressina', dil: '2 amp + 98 mL SF 0,9%', q: 40, ml: 100, u: 'U', doses: [['U/min', 3, 0, 1, 0.1], ['U/h', 1, 0, 0]] },
    // Ampola 20 mL com 250 mg.
    { k: 'dob', n: 'Dobutamina', dil: '4 amp + 170 mL SG5%', q: 1000000, ml: 250, u: 'mcg', doses: [['mcg/kg/min', 1, 1, 1, 40]] },
    // Puro: 50 mcg/mL, seja qual for o tamanho da ampola.
    { k: 'fen', n: 'Fentanil', dil: '5 amp puro', q: 2500, ml: 50, u: 'mcg', doses: [['mcg/kg/h', 2, 1, 0, 10], ['mcg/h', 0, 0, 0]] },
    // Ampola 10 mL com 50 mg.
    { k: 'mid', n: 'Midazolam', dil: '2 amp + 80 mL', q: 100, ml: 100, u: 'mg', doses: [['mg/kg/h', 3, 1, 0, 1], ['mg/h', 1, 0, 0]] },
    // Ampola 2 mL com 200 mcg.
    { k: 'dex', n: 'Precedex', dil: '2 amp + 96 mL SF 0,9%', q: 400, ml: 100, u: 'mcg', doses: [['mcg/kg/h', 2, 1, 0, 2]] }
  ];
  const dec = (v, c) => String(+v.toFixed(c)).replace('.', ',');
  const conc = d => d.u === 'mcg' && d.q / d.ml >= 1000 ? dec(d.q / d.ml / 1000, 2) + ' mg/mL' : dec(d.q / d.ml, 1) + ' ' + d.u + '/mL';
  const kg = p => { const v = num(p); return v > 0 ? v : null; };
  // mL/h → doses. Sem peso, só saem as unidades que não dependem dele.
  function dose(d, rate, peso) {
    const r = num(rate), w = kg(peso), out = { txt: [], needKg: false, high: false };
    if (r == null) return out;
    for (const [u, c, perKg, perMin, max] of d.doses) {
      if (perKg && !w) { out.needKg = true; continue; }
      const v = r * d.q / d.ml / (perMin ? 60 : 1) / (perKg ? w : 1);
      out.txt.push(dec(v, c) + ' ' + u);
      if (max && v > max) out.high = true;
    }
    return out;
  }
  const bics = (b, d) => { const x = (dayOf(b, d) || {}).bic || {}; return BIC.filter(m => x[m.k] && x[m.k].on && !x[m.k].x).map(m => [m, x[m.k]]); };

  const num = s => { const v = parseFloat(String(s ?? '').replace(',', '.')); return isNaN(v) ? null : v; };
  const br = s => s ? s.slice(8) + '/' + s.slice(5, 7) : '';

  // Texto digitado → valor guardado. BH, diurese, dreno e HGT são inteiros: "1.500" é mil e quinhentos.
  function fix(path, raw) {
    let v = String(raw);
    if (/^ct\.(bh|diu|drv|h\d\d)$/.test(path)) { v = v.replace(path === 'ct.bh' ? /[^\d-]/g : /\D/g, ''); return path === 'ct.bh' ? v.replace(/(?!^)-/g, '') : v; }
    v = v.replace(/\./g, ',').replace(/[^\d,]/g, '').replace(/,(?=.*,)/g, '');
    if (path === 'lab.le' && /^\d{1,3},\d{3}$/.test(v)) v = v.replace(',', '');
    return v;
  }

  /* ---------- leito: b = internação com b.days = { 'AAAA-MM-DD': dia } ---------- */
  const dayOf = (b, d) => (b.days || {})[d] || {};
  const prevDays = (b, d) => Object.keys(b.days || {}).filter(k => k < d).sort().reverse();
  const nCk = (b, d) => CK.filter(c => (dayOf(b, d).ck || {})[c[0]]).length;
  const byDay = (a, b) => (a[1].day || '') < (b[1].day || '') ? -1 : (a[1].day || '') > (b[1].day || '') ? 1 : (a[1].o || 0) - (b[1].o || 0);
  const pends = b => ents(b.pend).sort(byDay);
  const metas = (b, d) => ents(dayOf(b, d).metas).sort(byDay);
  const openItems = (b, d) => [...pends(b).filter(([, x]) => !x.done).map(([i, x]) => [i, x, 'p']), ...metas(b, d).filter(([, x]) => !x.done).map(([i, x]) => [i, x, 'm'])];
  // Dia de uso: o dia do início é D1 (ou D0, em Ajustes).
  function useDay(ini, d, d0) { if (!ini) return null; const n = dd(ini, d); return n < 0 ? null : n + (d0 ? 0 : 1); }
  function atbD(a, d, d0) { const n = useDay(a.d, d, d0); return n != null ? 'D' + n : a.d ? 'inicia ' + br(a.d) : 'sem data'; }

  /* ---------- tendência ---------- */
  const TH = { ph: 0.03, na: 2 };
  function arrow(k, a, b) {
    a = num(a); b = num(b);
    if (a == null || b == null) return '';
    const t = TH[k] ?? Math.abs(b) * 0.05, d = a - b;
    return d === 0 || Math.abs(d) < t - 1e-9 ? '≈' : d > 0 ? '↑' : '↓';
  }
  function prevLab(b, d, k) { for (const x of prevDays(b, d)) { const v = (dayOf(b, x).lab || {})[k]; if (v) return v; } return null; }
  // Gasometria: só compara com outra do mesmo tipo (arterial ou venosa). Sem o tipo marcado, não compara.
  function prevGas(b, d, g, k) {
    const ty = (dayOf(b, d).lab || {})[g + 't'];
    if (!ty) return null;
    for (const x of prevDays(b, d)) { const l = dayOf(b, x).lab || {}; for (const y of ['g1', 'g2']) if (l[y + 't'] === ty && l[y + k]) return l[y + k]; }
    return null;
  }
  function trend(b, d, k) {
    const m = k.match(/^(g[12])(.+)$/), pv = m ? prevGas(b, d, m[1], m[2]) : prevLab(b, d, k), c = (dayOf(b, d).lab || {})[k];
    return pv ? (c ? arrow(m ? m[2] : k, c, pv) + ' ' : '') + 'vs ' + pv : '';
  }

  /* ---------- resumo para o Notas ---------- */
  function text(b, day, d0) {
    const D = dayOf(b, day), c = D.ct || {}, l = D.lab || {}, pr = [];
    if (c.die) pr.push('Dieta ' + c.die.toLowerCase());
    if (c.ev) pr.push('evacuação ' + c.ev.toLowerCase());
    if (c.dt === 'Espontânea') pr.push('diurese espontânea, BH impreciso');
    else {
      if (c.dt === 'Sem registro') pr.push('diurese sem registro'); else if (c.diu) pr.push('diurese ' + c.diu + 'mL');
      if (num(c.bh) != null) pr.push('BH ' + (num(c.bh) > 0 ? '+' : '') + c.bh + 'mL' + (D.bal && D.bal.per && D.bal.bh === c.bh ? ' (só das ' + D.bal.per + ')' : ''));
    }
    if (c.dr && c.dr !== 'Não tem') pr.push('dreno ' + (c.drl ? c.drl + ' ' : '') + (c.dr === 'Sem perdas' ? 'sem perdas' : (c.drv || '?') + 'mL'));
    for (const [k, t] of VT) if (c[k + 'x'] || c[k + 'n']) pr.push(t + ' ' + (c[k + 'x'] || '?') + '-' + (c[k + 'n'] || '?'));
    const hs = HG.filter(h => c['h' + h]).map(h => h + 'h: ' + c['h' + h]).join(' - ') || c.hgr;
    if (hs) pr.push('HGT ' + hs);
    if (c.ot) pr.push(c.ot.replace(/\n/g, ', '));
    const inf = bics(b, day).filter(([, x]) => num(x.r) != null).map(([m, x]) => { const y = dose(m, x.r, b.peso).txt; return m.n + ' ' + x.r + 'mL/h' + (y.length ? ' (' + y[0] + ')' : ''); });
    const lab = (k, t) => { if (!l[k]) return ''; const r = trend(b, day, k); return t.replace(' (mil)', '') + ' ' + l[k] + (k === 'pl' ? 'mil' : '') + (r ? ' ' + r.replace(/vs (.+)/, '(vs $1)') : ''); };
    const ex = [...L1, ...L2].map(x => lab(...x)).filter(Boolean);
    for (const g of ['g1', 'g2']) { const v = GS.map(([q, t]) => lab(g + q, t)).filter(Boolean); if (v.length) ex.push('Gaso' + (l[g + 't'] ? ' ' + l[g + 't'].toLowerCase() : '') + ': ' + v.join(' ')); }
    if (l.ot) ex.push(l.ot.replace(/\n/g, ', '));
    const one = s => (s || '').split('\n').filter(Boolean).join('; ');
    const me = metas(b, day).filter(([, x]) => !x.done).map(e => e[1].t), pe = pends(b).filter(([, x]) => !x.done).map(e => e[1].t);
    return `[Leito ${p2(b.n)} - ${b.ini || '?'}${b.idade ? ', ' + b.idade + ' anos' : ''}]\nHD: ${one(b.hd)}\nComorb: ${one(b.com)}${b.alg ? '\nAlergia: ' + b.alg : ''}\nATB: ${ents(b.atb).map(([, x]) => x.n + (x.d ? ' ' + br(x.d) + ' (' + atbD(x, day, d0) + ')' : '')).join(' + ') || 'sem ATB vigente'}${b.atbp ? '; ' + b.atbp : ''}\nControles 24h: ${pr.join(', ')}${inf.length ? '\nDrogas: ' + inf.join(', ') + (kg(b.peso) ? '; peso ' + b.peso + 'kg' : '') : ''}\nExames: ${ex.join(', ')}\nPendências: ${pe.join('; ')}${me.length ? '\nMetas: ' + me.join('; ') : ''}`;
  }

  return { CK, PP, MM, AB, DV, VT, L1, L2, GS, HG, BIC, conc, dose, bics, kg, num, br, fix, dayOf, prevDays, nCk, pends, metas, openItems, useDay, atbD, arrow, trend, text };
});
