/* Round UTI: leitura do bloco colado do Notas. Tudo acontece no aparelho.
 * O nome vira iniciais aqui, antes de qualquer gravação ou envio.
 * Regra: valor sem rótulo nunca é adivinhado; vira aviso na prévia.
 * Funciona no navegador (window.Importa) e no Node (testes).
 */
(function (root, factory) {
  const m = factory(typeof module === 'object' && module.exports ? require('./dados.js') : root.Dados);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.Importa = m;
})(typeof self !== 'undefined' ? self : this, function (Dados) {
  'use strict';
  const { p2, flat, norm, fixedId, ents, dd } = Dados;
  const num = s => parseFloat(String(s).replace(',', '.'));
  const LK = { U: 'u', UR: 'u', UREIA: 'u', C: 'c', CR: 'c', CREAT: 'c', CREATININA: 'c', P: 'p', FOSFORO: 'p', MG: 'mg', MAGNESIO: 'mg', CA: 'ca', CALCIO: 'ca', K: 'k', POTASSIO: 'k', NA: 'na', SODIO: 'na',
    HB: 'hb', HT: 'ht', LEUCO: 'le', LEUCOCITOS: 'le', PLAQ: 'pl', PLAQUETAS: 'pl', PCR: 'pcr', LACT: 'la', LACTATO: 'la', LAC: 'la', BT: 'bt', BD: 'bd', BI: 'bi', TGO: 'tgo', TGP: 'tgp', GGT: 'ggt', FA: 'fa',
    PH: 'ph', PCO2: 'co', PO2: 'o2', HCO3: 'bic', BIC: 'bic', SAT: 'sat' };
  // Faixas bem largas, só para pegar erro de digitação ou rótulo trocado.
  const RG = { hb: [2, 25], ht: [6, 75], le: [50, 400000], pl: [1, 2000], u: [3, 500], c: [0.1, 30], na: [90, 200], k: [1, 11], ca: [0.4, 20], mg: [0.3, 10], p: [0.3, 20], pcr: [0, 700], la: [0.1, 300], ph: [6.5, 8], co: [8, 200], o2: [15, 600], bic: [2, 70], sat: [20, 100] };
  const NM = { hb: 'Hb', ht: 'Ht', le: 'Leuco', pl: 'Plaq', u: 'U', c: 'C', na: 'Na', k: 'K', ca: 'Ca', mg: 'Mg', p: 'P', pcr: 'PCR', la: 'Lact', ph: 'pH', co: 'pCO2', o2: 'pO2', bic: 'HCO3', sat: 'Sat' };
  const EMPTY = /^(VAGO|VAGA|LIVRE|VAZIO|DESOCUPADO|BLOQUEADO|INTERDITADO|SEM PACIENTE)?$/;

  function initials(name) {
    return name.replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter(x => x && !/^(de|da|do|das|dos|e|di|del)$/i.test(x)).map(x => x[0].toUpperCase()).join('').slice(0, 6);
  }

  function header(raw, w) {
    let s = raw.replace(/\([^)]*\)/g, x => { w.push('Ignorei no título: ' + x); return ' '; }).trim();
    const m = s.match(/(\d{1,3})\s*(?:anos?|a)(?![\p{L}])/iu);
    let idade = '', name = s;
    if (m) {
      idade = m[1]; name = s.slice(0, m.index);
      const rest = s.slice(m.index + m[0].length).replace(/^[\s,;.–—-]+|[\s,;.–—-]+$/g, '');
      if (rest) w.push('Há texto depois da idade que não foi usado. Confira o título deste leito.');
    } else if (/\d/.test(s)) w.push('Idade não reconhecida: o número está sem "anos"');
    else w.push('Sem idade');
    const ini = initials(name);
    if (!ini) w.push('Sem nome no título: preencha as iniciais');
    return { ini, idade, name: name.replace(/[^\p{L}\s]/gu, ' ').replace(/\s+/g, ' ').trim() };
  }
  // Tira o nome do paciente se ele aparecer em outra coluna.
  function scrub(text, name, ini) {
    const parts = name.split(' ').filter(Boolean);
    if (parts.length < 2) return text;
    const e = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), out = text.replace(new RegExp(parts.map(e).join('\\s+'), 'giu'), ini);
    return out.replace(new RegExp('(?<!\\p{L})' + e(parts[0]) + '\\s+' + e(parts[parts.length - 1]) + '(?!\\p{L})', 'giu'), ini);
  }

  function date(d, m, y, T) {
    const cy = +T.slice(0, 4); d = +d; m = +m;
    let yy = y ? (y.length === 2 ? 2000 + +y : +y) : cy;
    const ok = () => { const x = new Date(yy, m - 1, d); return x.getMonth() === m - 1 && x.getDate() === d; };
    const s = () => yy + '-' + p2(m) + '-' + p2(d);
    if (!ok() && y) return '';
    if (!y && s() > T) yy--;
    return ok() ? s() : '';
  }
  function antibiotics(cells, T, w) {
    const atb = [], used = [];
    let seen = false;
    for (const x of cells) {
      const f = flat(x); seen = true;
      if (/^SEM\b/.test(f)) continue;
      if (/^USOU\b/.test(f)) { used.push(x); continue; }
      const items = x.split('+').map(s => s.trim()).filter(Boolean).map(s => {
        const q = s.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?/);
        const n = (q ? s.replace(q[0], ' ') : s).replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '').trim();
        const d = q ? date(q[1], q[2], q[3], T) : '';
        if (q && !d) w.push('Data inválida no ATB: ' + q[0]);
        return { n, d, q: !!q };
      }).filter(i => i.n);
      const last = items[items.length - 1];
      if (items.length > 1 && last.d && items.filter(i => i.q).length === 1) {
        // "A + B 20/12": a data única no fim vale para o grupo, com aviso.
        w.push('Usei ' + last.d.slice(8) + '/' + last.d.slice(5, 7) + ' para ' + items.map(i => i.n).join(' e ') + '. Confira.');
        items.forEach(i => { i.d = last.d; i.q = true; });
      }
      for (const i of items) {
        if (atb.some(a => norm(a.n) === norm(i.n))) continue;
        if (!i.q) w.push('ATB sem data: ' + i.n);
        if (i.d && dd(i.d, T) > 60) w.push('ATB com data antiga, confira: ' + i.n);
        atb.push({ n: i.n, d: i.d });
      }
    }
    return { atb, atbp: used.join('; '), seen };
  }

  function controls(cells, w) {
    const c = {};
    let s = flat(cells.join(' , '));
    const take = (re, fn) => { const m = s.match(re); if (m && fn(m) !== false) s = s.slice(0, m.index) + ' , ' + s.slice(m.index + m[0].length); };
    const int = v => v.replace(/[\s.+]/g, '');
    take(/\bDIETA\s*:?\s+([^,]*?)(?=\s*,|\s*EVACU|\s*DIURESE|\s*\bBH\b|$)/, ([, z]) => {
      c.die = /ZERO/.test(z) ? (/APORT/.test(z) ? 'Zero + aporte' : 'Zero') : /PARENT|\bNPT?\b/.test(z) ? 'Parenteral' : /ENTER|\bSNE\b/.test(z) ? 'Enteral' : /ORAL|\bVO\b/.test(z) ? 'Oral' : /SEM REG/.test(z) ? 'Sem registro' : '';
      if (!c.die) { delete c.die; return false; }
    });
    take(/\bEVACUACAO\s*:?\s+(AUSENTE|PRESENTE|SEM REGISTRO|SEM\b)/, ([, z]) => { c.ev = z === 'AUSENTE' ? 'Ausente' : z === 'PRESENTE' ? 'Presente' : 'Sem registro'; });
    take(/\bDIURESE\s*:?\s+(SEM REGISTRO|SEM\b|ESPONTANEA|\d[\d.]*(?:\s*ML)?(?![.\d]|,\d))/, ([, z]) => {
      if (z[0] === 'S') c.dt = 'Sem registro'; else if (z[0] === 'E') c.dt = 'Espontânea'; else { c.dt = 'mL'; c.diu = z.replace(/\D/g, ''); }
    });
    take(/\bBH\s+IMPRECISO\b/, () => { if (!c.dt) c.dt = 'Espontânea'; });
    take(/\bBH\s*:?\s*([+-]?\s*\d[\d.]*)(?:\s*ML)?(?![.\d]|,\d)/, ([, z]) => { c.bh = int(z); });
    take(/\bDRENO(?:\s+(D|E|DIREITO|ESQUERDO))?\s*:?\s+(SEM PERDAS|\d[\d.]*\s*ML)/, ([, l, z]) => {
      if (z[0] === 'S') c.dr = 'Sem perdas'; else { c.dr = 'Com perdas'; c.drv = z.replace(/\D/g, ''); }
      if (l) c.drl = l[0];
    });
    for (const [k, r] of [['pam', 'PAM'], ['fc', 'FC'], ['sp', 'SPO2'], ['fr', 'FR'], ['tp', 'TEMP|TAX|TEMPERATURA']])
      take(new RegExp('\\b(?:' + r + ')\\s*:?\\s+(\\d+(?:[.,]\\d+)?)\\s*[-–]\\s*(\\d+(?:[.,]\\d+)?)(?:\\s*(?:%|°C|°|IRPM|BPM|MMHG))?'), ([, a, b]) => {
        const v = [a, b].map(x => x.replace('.', ','));
        if (num(v[0]) < num(v[1])) v.reverse();
        c[k + 'x'] = v[0]; c[k + 'n'] = v[1];
      });
    take(/\bHGT\s*:?((?:\s*-?\s*(?:06|12|18|00)\s*H\s*:?\s*\d{2,3}\b)+)/, ([, z]) => { for (const m of z.matchAll(/(06|12|18|00)\s*H\s*:?\s*(\d{2,3})/g)) c['h' + m[1]] = m[2]; });
    take(/\bHGT\s*:?\s+(\d{2,3})\s*[-–]\s*(\d{2,3})\b/, ([, a, b]) => { c.hgr = [a, b].sort((x, y) => y - x).join('-'); });
    const rest = s.replace(/\bCONTROLES?\b|\b24\s*H\b/g, ' ').split(/\s*;\s*|\s*,(?!\d)\s*/).map(x => x.replace(/^[\s:.\-–]+|[\s:.\-–]+$/g, '')).filter(Boolean);
    if (rest.length) { c.ot = rest.join(', '); w.push('Não reconheci nos controles: ' + c.ot); }
    return c;
  }

  function labs(cells, w) {
    const l = {}, ot = [];
    let gi = 0, type = '';
    for (const x of cells) {
      const f = flat(x);
      const re = /(^|[\s,;(])(?:(ARTERIAL|VENOSA)\b|([A-Z]+[23]?)\s*[:=]?\s+(\d[\d.,]*)(\s*MIL\b|K\b)?(?=[\s;)%]|$))/g;
      const rest = f.replace(re, (all, s, ty, k, v, mil) => {
        if (ty) { type = ty === 'ARTERIAL' ? 'Arterial' : 'Venosa'; return s + ' '; }
        let kk = Object.hasOwn(LK, k) ? LK[k] : null;
        if (!kk) return all;
        v = v.replace(/[.,]+$/, '');
        if (!/^\d+([.,]\d+)?$/.test(v)) return all;
        const base = kk;
        if (/^\d{1,3}\.\d{3}$/.test(v) && (kk === 'le' || kk === 'pl')) { v = v.replace('.', ''); if (kk === 'pl') v = String(+v / 1000); }
        else if (mil && kk === 'le') v = String(Math.round(num(v) * 1000));
        else if (mil && kk !== 'pl') return all;
        else if (kk === 'pl' && num(v) >= 10000) v = String(num(v) / 1000);
        v = v.replace('.', ',');
        if (/^(ph|co|o2|bic|sat)$/.test(kk)) {
          if (kk === 'ph') { gi++; if (gi <= 2 && type) l['g' + gi + 't'] = type; type = ''; }
          if (!gi || gi > 2) return all;
          kk = 'g' + gi + kk;
        }
        if (l[kk]) return all;
        l[kk] = v;
        const r = RG[base];
        if (r && (num(v) < r[0] || num(v) > r[1])) w.push('Valor fora do comum, confira: ' + NM[base] + ' ' + v);
        return s + ' ';
      }).replace(/\bGASO(METRIA)?\b\s*:?/g, ' ').replace(/\s+/g, ' ').replace(/(^|\s)[,;:.\-–()]+(?=\s|$)/g, ' ').replace(/^[\s,;:]+|[\s,;:]+$/g, '').replace(/\s+/g, ' ');
      if (rest) {
        ot.push(rest === f.trim() ? x : rest);
        if (/\d/.test(rest)) w.push('Não reconheci no exame: ' + rest);
      }
    }
    if (ot.length) l.ot = ot.join('\n');
    for (const g of ['g1', 'g2']) if (l[g + 'ph'] && !l[g + 't']) w.push('Marque se a gasometria ' + g[1] + ' é arterial ou venosa');
    return l;
  }

  /* src: texto colado; T: hoje (AAAA-MM-DD). Devolve { beds, title } */
  function parse(src, T) {
    const beds = [], loose = [];
    let b = null;
    for (const ln of String(src).replace(/\r/g, '').replace(/\u00a0/g, ' ').split('\n')) {
      const m = ln.match(/^\s*LEITO\s*0*(\d{1,3})(?!\d)\s*[-–—:]?\s*(.*)$/i);
      if (m) {
        const cells = m[2].split('\t').map(x => x.trim());
        b = { n: +m[1], head: cells[0], rows: [], raw: [] }; beds.push(b);
        if (cells.slice(1).some(Boolean)) b.rows.push(['', ...cells.slice(1)]);
        continue;
      }
      if (!ln.trim()) continue;
      if (/^\s*HIPOTESES?\b[^\t]*\t/.test(flat(ln))) continue; // cabeçalho das colunas
      if (!ln.includes('\t')) loose.push(ln.trim());
      if (!b) continue;
      if (!ln.includes('\t')) b.raw.push(ln.trim());
      b.rows.push(ln.split('\t').map(x => x.trim()));
    }
    const out = [];
    for (const x of beds) {
      const has = x.rows.some(r => r.some(Boolean));
      if (EMPTY.test(norm(x.head)) && (norm(x.head) || !has)) continue;
      const w = [], h = header(x.head, w), clean = s => scrub(s, h.name, h.ini);
      const col = i => x.rows.map(r => r[i] || '').filter(Boolean).map(clean);
      if (x.raw.length) w.push('Linha sem separação de colunas, foi para hipóteses: ' + clean(x.raw.join(' / ')));
      if (x.rows.some(r => r.slice(6).some(Boolean))) w.push('Há mais de 6 colunas. O excedente não foi lido.');
      const cm = col(1), al = /^ALERGI/;
      const a = antibiotics(col(2), T, w);
      const d = { ini: h.ini, idade: h.idade, hd: col(0).join('\n'), com: cm.filter(y => !al.test(flat(y))).join('\n'),
        alg: cm.filter(y => al.test(flat(y))).map(y => y.replace(/^alergi\S*\s*(?:(?:a|à|ao|as|às|aos)\s+)?:?\s*/i, '')).filter(Boolean).join(', '), atbp: a.atbp };
      const o = { n: x.n, d, atb: a.atb, atbSeen: a.seen, ct: controls(col(3), w), lab: labs(col(4), w), pend: [...new Map(col(5).map(p => [norm(p), p])).values()].filter(p => norm(p)), w };
      // Pedaço do nome solto em outra coluna: não dá para saber se é o nome, então avisa.
      const all = ' ' + norm([d.hd, d.com, d.alg, d.atbp, o.ct.ot, o.lab.ot, ...o.atb.map(y => y.n), ...o.pend].join(' ')) + ' ';
      const hit = norm(h.name).split(' ').filter(t => t.length > 3 && all.includes(' ' + t + ' '));
      if (hit.length) w.push('Pode haver nome no texto deste leito: "' + hit.join(' ') + '". Apague depois de salvar, se for.');
      out.push(o);
    }
    for (const x of out) if (out.filter(y => y.n === x.n).length > 1) { x.dup = true; x.w.unshift('O leito ' + p2(x.n) + ' aparece mais de uma vez no bloco. Escolha só um.'); }
    return { beds: out, loose };
  }

  /* O bloco é do hospital certo? hosps = [{id, nome}]. Procura os nomes cadastrados nas linhas soltas (título). */
  function hospitalOf(loose, hosps, curId) {
    const hits = new Set();
    for (const ln of loose) {
      const t = ' ' + norm(ln) + ' ';
      const m = hosps.filter(h => norm(h.nome) && t.includes(' ' + norm(h.nome) + ' '));
      // "HR" dentro de "HR NORTE": vale só o nome mais comprido.
      m.filter(h => !m.some(o => o !== h && norm(o.nome).length > norm(h.nome).length && (' ' + norm(o.nome) + ' ').includes(' ' + norm(h.nome) + ' '))).forEach(h => hits.add(h.id));
    }
    return { other: [...hits].filter(id => id !== curId), mine: hits.has(curId) };
  }

  /* Mudanças a gravar. old = leito atual do mesmo paciente (ou null).
   * Devolve { stay: [[caminho, valor]], day: [[caminho, valor]] }. Campo vazio no bloco nunca apaga o que já existe. */
  function changes(x, old, T) {
    const stay = [], day = [];
    for (const k in x.d) if (x.d[k]) stay.push([k, x.d[k]]);
    const cur = m => ents(old && old[m]);
    if (x.atbSeen) for (const [id, a] of cur('atb')) if (!x.atb.some(z => norm(z.n) === norm(a.n))) stay.push(['atb.' + id + '.x', 1]);
    for (const a of x.atb) {
      const e = cur('atb').find(([, y]) => norm(y.n) === norm(a.n)), id = e ? e[0] : fixedId(a.n);
      if (!e) stay.push(['atb.' + id + '.n', a.n], ['atb.' + id + '.x', '']);
      if (a.d || !e) stay.push(['atb.' + id + '.d', a.d]);
    }
    x.pend.forEach((t, i) => {
      if (cur('pend').some(([, y]) => norm(y.t) === norm(t))) return;
      const p = 'pend.' + fixedId(t) + '.';
      stay.push([p + 't', t], [p + 'day', T], [p + 'o', i + 1], [p + 'done', ''], [p + 'x', '']);
    });
    for (const k in x.ct) day.push(['ct.' + k, x.ct[k]]);
    for (const k in x.lab) day.push(['lab.' + k, x.lab[k]]);
    return { stay, day };
  }

  return { parse, hospitalOf, changes, initials };
});
