/* Round UTI: leitura do PDF de balanço hídrico (relatório do MV / SoulMV). Tudo acontece no aparelho.
 * O PDF não é guardado nem enviado. O nome vira iniciais aqui; atendimento, nascimento e equipe são descartados.
 * Regra: só entra o que tem rótulo e coluna certos, e as somas são refeitas. Diferença vira aviso.
 * Funciona no navegador (window.Balanco) e no Node (testes).
 */
(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const m = factory(node ? require('./dados.js') : root.Dados, node ? require('./importa.js') : root.Importa);
  if (node) module.exports = m; else root.Balanco = m;
})(typeof self !== 'undefined' ? self : this, function (Dados, Importa) {
  'use strict';
  const { p2, flat, norm, shift, oldDay } = Dados;
  const fail = m => Object.assign(new Error(m), { name: 'Pdf' });

  /* ---------- PDF → textos com posição ---------- */
  const latin = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return s; };
  const cp1252 = s => new TextDecoder('windows-1252').decode(Uint8Array.from(s, c => c.charCodeAt(0) & 255));
  async function inflate(u) {
    const r = new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(), parts = [];
    let n = 0;
    for (;;) {
      const { done, value } = await r.read(); if (done) break;
      n += value.length; if (n > 3e7) throw fail('PDF grande demais.');
      parts.push(value);
    }
    const o = new Uint8Array(n); n = 0;
    for (const p of parts) { o.set(p, n); n += p.length; }
    return o;
  }
  // Largura aproximada (Helvetica), só para achar o centro do texto na coluna.
  const width = (t, size) => { let w = 0; for (const c of t) w += /[0-9]/.test(c) ? 0.556 : /[.,:\s]/.test(c) ? 0.278 : c === '-' ? 0.333 : /[a-z]/.test(c) ? 0.5 : 0.667; return w * size; };
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  const ESC = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
  function texts(s) {
    const out = [], id = [1, 0, 0, 1, 0, 0], stack = [];
    let i = 0, args = [], arr = null, ctm = id, tm = id, tl = id, size = 10, lead = 0;
    const show = t => {
      const u = cp1252(t), m = mul(tm, ctm), k = Math.hypot(m[0], m[1]) || 1, w = width(u, size);
      if (u.trim()) out.push({ t: u.trim(), x: m[4], y: m[5], c: m[4] + w * k / 2 });
      tm = mul([1, 0, 0, 1, w, 0], tm);
    };
    const line = (x, y) => { tl = mul([1, 0, 0, 1, x, y], tl); tm = tl; };
    const push = v => { (arr || args).push(v); };
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c) || c === '\0') { i++; continue; }
      if (c === '%') { while (i < s.length && !/[\r\n]/.test(s[i])) i++; continue; }
      if (c === '(') {
        let d = 1, t = ''; i++;
        while (i < s.length) {
          const h = s[i++];
          if (h === '\\') {
            const o = s.slice(i, i + 3).match(/^[0-7]{1,3}/);
            if (o) { t += String.fromCharCode(parseInt(o[0], 8) & 255); i += o[0].length; }
            else { const e = s[i++]; if (e === '\r') { if (s[i] === '\n') i++; } else if (e !== '\n') t += ESC[e] || e; }
          } else if (h === '(') { d++; t += h; } else if (h === ')') { if (!--d) break; t += h; } else t += h;
        }
        push({ s: t }); continue;
      }
      if (c === '<' && s[i + 1] !== '<') {
        const e = s.indexOf('>', i), h = s.slice(i + 1, e < 0 ? s.length : e).replace(/\s/g, ''); i = e < 0 ? s.length : e + 1;
        push({ s: (h.match(/../g) || []).map(x => String.fromCharCode(parseInt(x, 16))).join('') }); continue;
      }
      if (c === '[') { arr = []; i++; continue; }
      if (c === ']') { args.push(arr || []); arr = null; i++; continue; }
      if (/[<>{})]/.test(c)) { i++; continue; }
      let j = i + 1; while (j < s.length && !/[\s\0()<>[\]{}/%]/.test(s[j])) j++;
      const k = s.slice(i, j); i = j;
      if (k[0] === '/') { push(k); continue; }
      if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(k)) { push(+k); continue; }
      if (arr) continue;
      const a = args; args = [];
      if (k === 'q') stack.push([ctm, size, lead]);
      else if (k === 'Q') { if (stack.length) [ctm, size, lead] = stack.pop(); }
      else if (k === 'cm') ctm = mul(a.slice(-6), ctm);
      else if (k === 'BT') tm = tl = id;
      else if (k === 'Tm') tm = tl = a.slice(-6);
      else if (k === 'Tf') size = a[a.length - 1];
      else if (k === 'TL') lead = a[0];
      else if (k === 'Td') line(a[0], a[1]);
      else if (k === 'TD') { lead = -a[1]; line(a[0], a[1]); }
      else if (k === 'T*') line(0, -lead);
      else if (k === 'Tj' && a[0]) show(a[0].s || '');
      else if ((k === "'" || k === '"') && a.length) { line(0, -lead); show(a[a.length - 1].s || ''); }
      else if (k === 'TJ' && Array.isArray(a[0])) show(a[0].map(v => typeof v === 'number' ? (v < -200 ? ' ' : '') : v.s || '').join(''));
    }
    return out;
  }
  // Cada página deste relatório é um bloco de conteúdo, na ordem do arquivo.
  async function pages(buf) {
    const u = new Uint8Array(buf), s = latin(u), out = [];
    if (!s.slice(0, 1024).includes('%PDF-')) throw fail('Este arquivo não é um PDF.');
    if (/\/Encrypt\s+\d+\s+\d+\s+R/.test(s)) throw fail('PDF protegido por senha.');
    if (typeof DecompressionStream === 'undefined') throw fail('Este aparelho precisa do iOS 16.4 ou mais novo para ler PDF.');
    const re = /stream\r?\n/g; let m;
    while ((m = re.exec(s))) {
      if (s.slice(m.index - 3, m.index) === 'end') continue;
      const a = m.index + m[0].length, head = s.slice(Math.max(s.lastIndexOf(' obj', m.index), m.index - 2000, 0), m.index);
      let len = head.match(/\/Length\s+(\d+)(\s+\d+\s+R)?/), end = -1;
      if (len && len[2]) len = s.match(new RegExp('(?:^|[\\r\\n])' + len[1] + '\\s+\\d+\\s+obj\\s+(\\d+)'));
      if (len && /^\s*endstream/.test(s.slice(a + +len[1], a + +len[1] + 20))) end = a + +len[1];
      if (end < 0) { end = s.indexOf('endstream', a); if (end < 0) break; if (s[end - 1] === '\n') end--; if (s[end - 1] === '\r') end--; }
      re.lastIndex = end;
      if (/\/Subtype\s*\/Image|\/FontFile|\/Type\s*\/(XRef|ObjStm|Metadata)/.test(head)) continue;
      let d;
      if (/\/FlateDecode/.test(head)) { try { d = latin(await inflate(u.subarray(a, end))); } catch (e) { if (e.name === 'Pdf') throw e; continue; } }
      else if (/\/Filter/.test(head)) continue; else d = s.slice(a, end);
      if (/\bBT\b/.test(d) && /T[jJ]/.test(d)) { const t = texts(d); if (t.length) out.push(t); }
    }
    return out;
  }

  /* ---------- textos → balanços ---------- */
  const val = t => /^-?\d+([.,]\d+)?$/.test(t) ? parseFloat(t.replace(',', '.')) : null;
  const near = (a, b) => Math.abs(a - b) < 0.6;
  const fmt = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const STOP = /^(DE|DA|DO|DAS|DOS|E)$/;
  // "HOSPITAL REGIONAL DO CIRCUITO DA FE E VH" → "HRCFVH": palavra sem vogal já é sigla e fica inteira.
  const sigla = t => norm(t).split(' ').filter(w => w && !STOP.test(w)).map(w => /[AEIOU]/.test(w) ? w[0] : w).join('');

  // Valor à direita de um rótulo, na mesma linha.
  function field(items, re) {
    const l = items.find(i => re.test(flat(i.t))); if (!l) return '';
    const own = l.t.slice(l.t.indexOf(':') + 1).trim(); if (l.t.includes(':') && own) return own;
    const r = items.filter(i => i !== l && i.x > l.x && Math.abs(i.y - l.y) < 4).sort((a, b) => a.x - b.x)[0];
    return r && !/:$/.test(r.t) ? r.t : '';
  }
  function head(items) {
    const nome = field(items, /^PACIENTE\s*:/), dt = field(items, /^DATA DE REALIZACAO DO BALANCO/).match(/(\d\d)\/(\d\d)\/(\d{4})/);
    if (!nome || !dt) return null;
    const age = items.map(i => flat(i.t).match(/(\d{1,3})\s*ANOS?\b/)).find(Boolean), top = items.filter(i => /HOSPITAL|SANTA CASA|UPA\b|INSTITUTO|CLINICA/.test(flat(i.t))).sort((a, b) => b.y - a.y)[0];
    return { key: [field(items, /^ATENDIMENTO\s*:/), norm(nome), dt[0]].join('|'), nome, data: dt[3] + '-' + dt[2] + '-' + dt[1], idade: age ? age[1] : '', hosp: top ? top.t : '', leito: field(items, /^LEITO\s*:/) };
  }
  function table(items, rec, carry) {
    const hours = items.filter(i => /^\d\d:00$/.test(i.t)), heads = [];
    for (const h of hours) { const r = heads.find(z => Math.abs(z.y - h.y) < 3); if (r) r.it.push(h); else heads.push({ y: h.y, it: [h] }); }
    const cols = heads.filter(h => h.it.length === 24).sort((a, b) => b.y - a.y).map(h => {
      const line = items.filter(i => Math.abs(i.y - h.y) < 14), first = Math.min(...h.it.map(i => i.x));
      const lab = line.filter(i => i.x < first && Math.abs(i.y - h.y) < 3).map(i => norm(i.t));
      return { y: h.y, sec: lab.includes('GANHOS') ? 'g' : lab.includes('PERDAS') ? 'p' : line.some(i => /SINAIS VITAIS/.test(flat(i.t))) ? 'v' : '',
        cols: [...h.it.map(i => [i.t.slice(0, 2), i.c]), ...items.filter(i => i.t === 'Total' && Math.abs(i.y - h.y) < 3).map(i => ['T', i.c])].sort((a, b) => a[1] - b[1]) };
    });
    if (heads.some(h => h.it.length !== 24 && h.it.length > 3) || cols.some(c => !c.sec)) rec.bad.push('Há uma tabela com colunas diferentes do esperado.');
    if (carry) { const c = items.find(i => /^CONSELHO\s*\/.*:/.test(flat(i.t))); if (c) cols.unshift({ ...carry, y: c.y }); };
    cols.forEach((h, k) => {
      const low = k + 1 < cols.length ? cols[k + 1].y : -Infinity, stop = items.filter(i => i.y < h.y && /^(USUARIOS|RESPONSAVEL)$/.test(norm(i.t))).reduce((m, i) => Math.max(m, i.y), low);
      const first = h.cols[0][1], pitch = h.cols[1][1] - first, zone = items.filter(i => i.y < h.y - 3 && i.y > stop + 3), rows = [];
      for (const i of zone) {
        const v = val(i.t); if (v == null || i.c < first - pitch / 2) continue;
        const c = h.cols.reduce((a, b) => Math.abs(b[1] - i.c) < Math.abs(a[1] - i.c) ? b : a);
        if (Math.abs(c[1] - i.c) > pitch * 0.45) { rec.bad.push('O valor ' + i.t + ' está fora das colunas.'); continue; }
        let r = rows.find(z => Math.abs(z.y - i.y) < 3); if (!r) rows.push(r = { y: i.y, v: {}, l: [] });
        if (c[0] in r.v) rec.bad.push('Há dois valores na mesma coluna.');
        r.v[c[0]] = v;
      }
      // Nome do item pode vir em duas linhas, uma acima e outra abaixo da linha dos valores.
      for (const i of zone) if (i.x < first - pitch / 2 && val(i.t) == null) {
        const r = rows.filter(z => Math.abs(z.y - i.y) < 7).sort((a, b) => Math.abs(a.y - i.y) - Math.abs(b.y - i.y))[0];
        if (r) r.l.push(i);
        else if (h.sec === 'p' && /DIURESE/.test(flat(i.t)) && /ESPONT/.test(flat(i.t))) rec.esp = true;
      }
      const via = /^(IV|VO|SC|IM|SNE|SNG|EV|ML|UN)$/;
      for (const r of rows.sort((a, b) => b.y - a.y)) {
        const n = r.l.filter(i => !via.test(norm(i.t))).sort((a, b) => Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y).map(i => i.t).join(' ').replace(/\s+/g, ' ');
        if (!n) { rec.bad.push('Há uma linha de valores sem nome.'); continue; }
        rec.rows.push({ sec: h.sec, n, f: flat(n), v: r.v });
      }
    });
    const last = cols[cols.length - 1];
    // A tabela só continua na página seguinte se não chegou ao rodapé dos usuários.
    return last && !items.some(i => norm(i.t) === 'USUARIOS') ? { sec: last.sec, cols: last.cols } : null;
  }

  const ORD = Array.from({ length: 24 }, (_, i) => p2((i + 7) % 24)); // das 07h às 06h
  const vals = r => ORD.filter(h => h in r.v).map(h => r.v[h]);
  const sum = a => a.reduce((x, y) => x + y, 0);
  // Faixas bem largas, só para pegar erro de digitação.
  const RG = { pam: [30, 180, 'PAM'], fc: [20, 250, 'FC'], sp: [50, 100, 'SpO2'], fr: [4, 70, 'FR'], tp: [30, 43, 'Temp'] };
  function build(rec) {
    const w = [...new Set(rec.bad)], bad = [...w], ct = {}, R = s => rec.rows.filter(r => r.sec === s);
    const tot = re => rec.rows.find(r => r.sec !== 'v' && re.test(r.f)), T = r => r ? ('T' in r.v ? r.v.T : null) : null;
    const it = s => R(s).filter(r => !/^(TOTAL|EVOLUCAO)\b/.test(r.f));
    const G = tot(/^TOTAL DE GANHOS/), P = tot(/^TOTAL DE PERDAS/), E = tot(/^EVOLUCAO/) || tot(/^TOTAL POR HORA/);
    const err = m => { w.push(m); bad.push(m); };
    for (const r of [...it('g'), ...it('p')]) if (T(r) == null || !near(sum(vals(r)), T(r))) err('A soma das horas não bate com o total em: ' + r.n + '.');
    const g = T(G) ?? (it('g').length ? null : 0), p = P ? Math.abs(T(P)) : it('p').length ? null : 0, bh = T(E);
    if (g != null && !near(sum(it('g').map(r => T(r) || 0)), g)) err('A soma dos ganhos não bate com o total do PDF.');
    if (p != null && !near(sum(it('p').map(r => Math.abs(T(r) || 0))), p)) err('A soma das perdas não bate com o total do PDF.');
    if (bh == null || g == null || p == null) err('Não achei os totais do balanço.');
    else if (!near(g - p, bh)) err('Ganhos menos perdas não bate com o balanço do PDF.');
    else ct.bh = String(Math.round(bh));
    const di = it('p').filter(r => /\bDIURESE\b/.test(r.f));
    if (rec.esp || di.some(r => /ESPONT/.test(r.f))) { ct.dt = 'Espontânea'; w.push('Diurese espontânea: o BH fica como impreciso.'); }
    else if (di.length) { ct.dt = 'mL'; ct.diu = String(Math.round(sum(di.map(r => Math.abs(T(r) || 0))))); }
    else w.push('O PDF não tem diurese registrada.');

    const by = re => R('v').filter(r => re.test(r.f)), S = by(/PRESSAO ARTERIAL SISTOLICA|^PAS\b/), D = by(/PRESSAO ARTERIAL DIASTOLICA|^PAD\b/), M = by(/PRESSAO ARTERIAL MEDIA|^PAM\b/);
    let pam = M.flatMap(vals), calc = false;
    if (!pam.length) S.forEach((s, k) => { for (const h of ORD) if (D[k] && h in s.v && h in D[k].v) { if (s.v[h] <= D[k].v[h]) w.push('PA das ' + h + 'h com sistólica menor que a diastólica: não usei.'); else { pam.push(Math.round((s.v[h] + 2 * D[k].v[h]) / 3)); calc = true; } } });
    const vit = { pam, fc: by(/FREQUENCIA CARDIACA|^FC\b/).flatMap(vals), sp: by(/SPO2|SATURACAO/).flatMap(vals), fr: by(/FREQUENCIA RESPIRATORIA|^FR\b/).flatMap(vals), tp: by(/^TEMPERATURA/).flatMap(vals) };
    for (const k in vit) if (vit[k].length) {
      const a = Math.max(...vit[k]), b = Math.min(...vit[k]); ct[k + 'x'] = fmt(a); ct[k + 'n'] = fmt(b);
      if (a > RG[k][1] || b < RG[k][0]) w.push('Valor fora do comum, confira: ' + RG[k][2] + ' ' + fmt(a) + '-' + fmt(b) + '.');
    }
    const gl = by(/GLICEMIA|\bHGT\b|DEXTRO/).flatMap(r => ORD.filter(h => h in r.v).map(h => [h, String(Math.round(r.v[h]))]));
    for (const [h, v] of gl) if (/^(06|12|18|00)$/.test(h)) ct['h' + h] = v;

    const used = [...it('g'), ...it('p')].flatMap(r => ORD.map((h, i) => h in r.v ? i : -1).filter(i => i >= 0)), a = Math.min(...used), z = Math.max(...used);
    // Os registros costumam ser de 2 em 2 horas: começar até 09h e terminar a partir das 04h conta como dia inteiro.
    const per = used.length && (a > 2 || z < 21) ? ORD[a] + 'h às ' + ORD[z] + 'h' : '';
    if (per) w.push('Só há registros das ' + per + ': o balanço não cobre as 24 h.');
    if (!rec.fech) w.push('O PDF não diz "fechamento total": pode ser um balanço parcial.');
    const dia = shift(rec.data, 1), out = { ini: Importa.initials(rec.nome).slice(0, 6), idade: rec.idade, hosp: rec.hosp, sigla: sigla(rec.hosp), leito: rec.leito, data: rec.data, dia, ct, w, calc, bad: bad.length > 0 };
    out.bal = { g: g == null ? '' : fmt(g), p: p == null ? '' : fmt(p), bh: ct.bh || '', per, hgt: gl.map(([h, v]) => h + 'h: ' + v).join(' - '), it: [...it('g').map(r => ['+', r]), ...it('p').map(r => ['-', r])].map(([s, r]) => [s, r.n, fmt(Math.abs(T(r) || 0))].join('\t')).join('\n') };
    return out;
  }
  /* Lê um arquivo (ArrayBuffer). Um PDF pode ter vários pacientes. O nome completo não sai daqui. */
  async function read(buf) {
    const recs = new Map(); let carry = null, prev = '', skipped = 0;
    for (const items of await pages(buf)) {
      const h = head(items); if (!h) { skipped++; carry = null; continue; }
      let r = recs.get(h.key); if (!r) recs.set(h.key, r = { ...h, rows: [], bad: [], esp: false, fech: false });
      carry = table(items, r, prev === h.key ? carry : null); prev = h.key;
      if (items.some(i => /FECHAMENTO TOTAL/.test(flat(i.t)))) r.fech = true;
    }
    const out = [...recs.values()].filter(r => r.rows.length).map(build);
    if (!out.length) throw fail('Não reconheci um balanço hídrico neste PDF.');
    if (skipped) out.forEach(x => x.w.push('Uma página do PDF não foi reconhecida.'));
    return out;
  }

  /* De qual leito é? beds = [[id, leito]]. Só escolhe sozinho com iniciais e idade batendo em um único leito
   * (aceita 1 ano de diferença, por causa do aniversário). */
  function match(x, beds) {
    const eq = beds.filter(([, b]) => x.ini && b.ini === x.ini && b.idade && x.idade && Math.abs(b.idade - x.idade) <= 1);
    return eq.length === 1 ? eq[0][0] : '';
  }
  // Motivo para não salvar neste dia, ou ''.
  const blocked = (x, T) => x.dia > T ? 'Este balanço só fecha amanhã às 06h. Envie o PDF depois disso.' : oldDay(x.dia, T) ? 'Balanço com mais de ' + Dados.KEEP + ' dias: não é guardado.' : '';
  const changes = x => [...Object.entries(x.ct).map(([k, v]) => ['ct.' + k, v]), ...Object.entries(x.bal).map(([k, v]) => ['bal.' + k, v])];

  return { read, match, blocked, changes, sigla };
});
