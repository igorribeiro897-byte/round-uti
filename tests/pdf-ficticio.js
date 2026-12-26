// Monta um PDF com o mesmo desenho do relatório do MV, só com dados inventados.
const zlib = require('zlib');
const HS = Array.from({ length: 24 }, (_, i) => String((i + 7) % 24).padStart(2, '0'));
const W = t => [...t].reduce((w, c) => w + (/[0-9]/.test(c) ? 0.556 : /[.,:\s]/.test(c) ? 0.278 : c === '-' ? 0.333 : 0.6), 0);
const d1 = n => n.toFixed(1);
/* p = { nome, idade, data, hosp, g: [[item, {hora: valor}]], p: [...], v: [...], tg, tp, bh (totais trocados de propósito), fech, quebra } */
function page(p, part) {
  const o = [], put = (x, y, t, s = 7) => o.push(`BT\n1 0 0 1 ${x} ${y} Tm\n/F1 ${s} Tf\n(${t.replace(/[\\()]/g, '\\$&')})Tj\nET\n1 0 0 1 0 0 cm`), mid = (x, y, t) => put(+(x - W(t) * 3).toFixed(2), y, t, 6);
  put(711, 551, 'Emitido por: XX000000', 10); put(20, 565, p.hosp || 'HOSPITAL REGIONAL DO CIRCUITO DA FE E VH', 10); put(745, 565, 'Página 1 de', 10); put(815, 565, '2', 10);
  put(20, 522, 'Atendimento:', 8); put(74, 522, p.at || '0000001', 8); put(333, 522, 'Dt. de Nasc.:', 8); put(404, 522, '01/01/1950 ' + p.idade + ' Anos', 8); put(655, 522, 'Leito:', 8);
  put(20, 505, 'Paciente:', 8); put(56, 505, p.nome, 8); put(333, 489, 'Data de Realização do Balanço:', 8); put(475, 489, p.data, 8); put(20, 458, 'Conselho / Nr Cons.:', 8);
  let y = 425;
  const X = i => 154.5 + i * 23, head = t => { put(20, y, t); HS.forEach((h, i) => mid(X(i), y, h + ':00')); mid(X(24), y, 'Total'); y -= 14; };
  const row = (n, v, tot) => { if (n.length > 25) { const k = n.lastIndexOf(' ', 24); put(20, y + 4, n.slice(0, k), 6); put(20, y - 4, n.slice(k + 1), 6); } else put(20, y, n, 6); HS.forEach((h, i) => { if (h in v) mid(X(i), y, d1(v[h])); }); if (tot != null) mid(X(24), y, d1(tot)); y -= 14; };
  const sum = v => Object.values(v).reduce((a, b) => a + b, 0), all = l => { const r = {}; l.forEach(([, v]) => { for (const h in v) r[h] = (r[h] || 0) + v[h]; }); return r; }, neg = v => Object.fromEntries(Object.entries(v).map(([h, x]) => [h, -x]));
  const G = all(p.g), P = all(p.p), tg = p.tg ?? sum(G), tp = p.tp ?? sum(P);
  if (part !== 2) { head('GANHOS'); mid(134, y + 14, 'FA'); p.g.slice(0, p.quebra || 99).forEach(([n, v]) => { mid(134, y, 'IV'); row(n, v, sum(v)); }); }
  if (part === 1) return o.join('\n');
  if (part === 2) p.g.slice(p.quebra).forEach(([n, v]) => row(n, v, sum(v)));
  row('Total de Ganhos (mL)', G, tg); head('PERDAS'); p.p.forEach(([n, v]) => row(n, v, sum(v))); row('Total de Perdas (mL)', neg(P), -tp);
  row('EVOLUÇÃO (Ganhos-Perdas)', {}, p.bh ?? tg - tp);
  put(430, y, 'SINAIS VITAIS'); y -= 13; HS.forEach((h, i) => mid(155 + i * 27, y, h + ':00')); y -= 15;
  for (const [n, v] of p.v || []) { const c = n.length > 25; if (c) { const k = n.lastIndexOf(' ', 30); put(20, y + 4, n.slice(0, k), 7); put(20, y - 4, n.slice(k + 1), 7); } else put(20, y, n); HS.forEach((h, i) => { if (h in v) mid(155 + i * 27, y, d1(v[h])); }); y -= 15; }
  put(400, y, 'USUÁRIOS'); if (p.fech !== false) put(365, y - 20, 'FECHAMENTO TOTAL');
  return o.join('\n');
}
exports.pdf = (...ps) => {
  const pgs = ps.flatMap(p => p.quebra ? [page(p, 1), page(p, 2)] : [page(p)]), out = [Buffer.from('%PDF-1.7\r\n')];
  pgs.forEach((t, i) => { const z = zlib.deflateSync(Buffer.from('q\n' + t + '\nQ', 'latin1')); out.push(Buffer.from(`${i + 1} 0 obj\r\n<</Filter/FlateDecode/Length ${z.length}>>stream\r\n`), z, Buffer.from('\r\nendstream\r\nendobj\r\n')); });
  return Buffer.concat(out);
};
const every2 = v => Object.fromEntries(HS.filter((_, i) => i % 2).map(h => [h, v]));
exports.base = (o = {}) => ({ nome: 'FULANA DE TAL TESTE', idade: 77, data: '25/12/2026',
  g: [['MEDICACAO', { '08': 100, '14': 206, '06': 110 }], ['FENTANILA 50MCG/ML 10ML SOL INJ', every2(4)], ['APORTE CALÓRICO', every2(42)]],
  p: [['DIURESE (Volume/ml)', every2(150)], ['DRENO', { '18': 30 }]],
  v: [['PRESSAO ARTERIAL SISTOLICA - MMHG', { '08': 120, '20': 90, '22': 200 }], ['PRESSAO ARTERIAL DIASTOLICA - MMHG', { '08': 60, '20': 60 }], ['TEMPERATURA - ºC', { '08': 36.4, '20': 37.9 }], ['FREQUENCIA CARDIACA - BPM', { '08': 88, '20': 121 }], ['FREQUENCIA RESPIRATORIA - RPM', { '08': 18 }], ['SPO2 - %', { '08': 98, '20': 93 }], ['GLICEMIA - MG/DL', { '12': 180, '23': 163, '06': 187 }]], ...o });
