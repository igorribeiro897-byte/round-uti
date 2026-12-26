// Doses das drogas em bomba. Valores esperados calculados à mão, com pesos fictícios.
const test = require('node:test');
const assert = require('node:assert');
const R = require('../regras.js');
const m = k => R.BIC.find(x => x.k === k), t = (k, r, p) => R.dose(m(k), r, p).txt;
test('concentrações', () => {
  assert.deepEqual(R.BIC.map(x => R.conc(x)), ['64 mcg/mL', '129 mcg/mL', '0,4 U/mL', '4 mg/mL', '50 mcg/mL', '1 mg/mL', '4 mcg/mL']);
});
test('doses', () => {
  assert.deepEqual(t('nor', '10', '80'), ['0,133 mcg/kg/min', '10,7 mcg/min']);   // 640 mcg/h
  assert.deepEqual(t('norc', '10', '80'), ['0,269 mcg/kg/min', '21,5 mcg/min']);  // 1290,3 mcg/h
  assert.deepEqual(t('vas', '6', ''), ['0,04 U/min', '2,4 U/h']);
  assert.deepEqual(t('dob', '10,5', '70'), ['10 mcg/kg/min']);                    // 42000 mcg/h
  assert.deepEqual(t('fen', '4', '80'), ['2,5 mcg/kg/h', '200 mcg/h']);
  assert.deepEqual(t('mid', '7', '70'), ['0,1 mg/kg/h', '7 mg/h']);
  assert.deepEqual(t('dex', '14', '70'), ['0,8 mcg/kg/h']);
});
test('sem peso não inventa dose por kg; valor absurdo avisa', () => {
  const o = R.dose(m('nor'), '10', ''); assert.deepEqual(o.txt, ['10,7 mcg/min']); assert.ok(o.needKg);
  assert.deepEqual(t('dob', '10', '0'), []); assert.deepEqual(t('nor', '', '80'), []);
  assert.ok(R.dose(m('vas'), '60', '').high); assert.ok(!R.dose(m('vas'), '6', '').high);
});
test('resumo', () => {
  const b = { n: 1, ini: 'XY', peso: '80', days: { '2026-12-26': { bic: { nor: { on: 1, r: '10' }, fen: { on: 1, r: '4', x: 1 }, dex: { on: 1, r: '' } } } } };
  assert.match(R.text(b, '2026-12-26'), /\nDrogas: Noradrenalina 10mL\/h \(0,133 mcg\/kg\/min\); peso 80kg\nExames/);
});
