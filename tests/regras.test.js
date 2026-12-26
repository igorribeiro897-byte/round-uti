// Regras clínicas de exibição. Só dados fictícios.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../regras.js');
const D = require('../dados.js');
const day = '2026-12-26', y = '2026-12-25', y2 = '2026-12-24';

test('setas', () => {
  assert.equal(R.arrow('k', '4,0', '3,0'), '↑'); assert.equal(R.arrow('k', '3,0', '4,0'), '↓'); assert.equal(R.arrow('k', '4,1', '4,0'), '≈');
  assert.equal(R.arrow('na', '141', '140'), '≈'); assert.equal(R.arrow('na', '142', '140'), '↑');
  assert.equal(R.arrow('ph', '7,33', '7,30'), '↑'); assert.equal(R.arrow('ph', '7,32', '7,30'), '≈');
});
test('exame compara com o último valor anterior, mesmo pulando dias', () => {
  const b = { days: { [y2]: { lab: { k: '3,0' } }, [y]: { lab: { na: '140' } }, [day]: { lab: { k: '4,0' } } } };
  assert.equal(R.trend(b, day, 'k'), '↑ vs 3,0'); assert.equal(R.trend(b, day, 'na'), 'vs 140'); assert.equal(R.trend(b, day, 'mg'), '');
});
test('gasometria só compara arterial com arterial e venosa com venosa', () => {
  const b = { days: { [y2]: { lab: { g1t: 'Arterial', g1ph: '7,20' } }, [y]: { lab: { g1t: 'Venosa', g1ph: '7,40' } }, [day]: { lab: { g1t: 'Arterial', g1ph: '7,35', g2t: 'Venosa', g2ph: '7,30' } } } };
  assert.equal(R.trend(b, day, 'g1ph'), '↑ vs 7,20'); assert.equal(R.trend(b, day, 'g2ph'), '↓ vs 7,40');
  delete b.days[day].lab.g1t; assert.equal(R.trend(b, day, 'g1ph'), '');
});
test('dia de uso D0/D1, atravessando mês e horário de verão', () => {
  assert.equal(R.atbD({ d: y }, day, false), 'D2'); assert.equal(R.atbD({ d: y }, day, true), 'D1'); assert.equal(R.atbD({ d: day }, day, true), 'D0');
  assert.equal(R.atbD({ d: '2026-11-28' }, '2026-12-01', false), 'D4'); assert.equal(R.atbD({ d: '' }, day), 'sem data');
  assert.equal(R.atbD({ d: '2026-12-28' }, day), 'inicia 28/12');
});
test('números digitados: milhar em BH, diurese e leucócitos', () => {
  assert.equal(R.fix('ct.diu', '1.500'), '1500'); assert.equal(R.fix('ct.bh', '-1.200'), '-1200'); assert.equal(R.fix('lab.le', '12.500'), '12500');
  assert.equal(R.fix('lab.k', '3.5'), '3,5'); assert.equal(R.fix('ct.tpx', '37,8'), '37,8');
});
test('resumo no formato da referência', () => {
  const b = { n: 3, ini: 'FT', idade: '77', hd: 'Choque\nPNM', com: 'HAS', alg: 'Dipirona', atb: { a: { n: 'Mero', d: y } }, pend: { p: { t: 'Repor K', day, done: '' }, q: { t: 'Feita', day, done: day }, r: { t: 'Tirada', day, x: 1 } },
    days: { [y]: { lab: { k: '3,0' }, metas: { m: { t: 'Meta velha' } } }, [day]: { ct: { die: 'Enteral', dt: 'mL', diu: '1500', bh: '500', pamx: '90', pamn: '65', dr: 'Com perdas', drl: 'D', drv: '200', h06: '120' }, lab: { k: '4,0', pl: '155', g1t: 'Arterial', g1ph: '7,32' }, metas: { m: { t: 'Extubar' } } } } };
  assert.equal(R.text(b, day, false), '[Leito 03 - FT, 77 anos]\nHD: Choque; PNM\nComorb: HAS\nAlergia: Dipirona\nATB: Mero 25/12 (D2)\nControles 24h: Dieta enteral, diurese 1500mL, BH +500mL, dreno D 200mL, PAM 90-65, HGT 06h: 120\nExames: Plaq 155mil, K 4,0 ↑ (vs 3,0), Gaso arterial: pH 7,32\nPendências: Repor K\nMetas: Extubar');
  b.days[day].ct = { dt: 'Espontânea', bh: '300' };
  assert.match(R.text(b, day, false), /Controles 24h: diurese espontânea, BH impreciso\n/);
});
test('checklist zera a cada dia; pendência continua; meta vale só no dia', () => {
  const b = { pend: { p: { t: 'A', day: y, done: '' } }, days: { [y]: { ck: { f: 'ok' }, metas: { m: { t: 'M', done: '' } } } } };
  assert.equal(R.nCk(b, y), 1); assert.equal(R.nCk(b, day), 0);
  assert.deepEqual(R.openItems(b, day).map(x => x[1].t), ['A']); assert.equal(R.openItems(b, y).length, 2);
});
test('limpeza: guarda 10 dias e nunca tira pendência aberta', () => {
  assert.equal(D.oldDay('2026-12-16', day), false); assert.equal(D.oldDay('2026-12-15', day), true);
  const old = D.at('2026-12-01').getTime(), f = { 'pend.a.t': ['aberta', old], 'pend.a.done': ['', old], 'pend.b.t': ['feita', old], 'pend.b.done': ['2026-12-02', old], 'atb.c.n': ['x', old], 'atb.c.x': [1, old], 'atb.d.n': ['y', old] };
  assert.deepEqual(Object.keys(D.clean(f, day)), ['pend.a.t', 'pend.a.done', 'atb.d.n']);
});
