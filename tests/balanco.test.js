// Leitura do PDF de balanço. O PDF é montado aqui, com dados inventados.
const test = require('node:test');
const assert = require('node:assert');
const B = require('../balanco.js'), { pdf, base } = require('./pdf-ficticio.js');
const read = (...p) => B.read(new Uint8Array(pdf(...p)));
test('lê os valores certos e joga fora a identificação', async () => {
  const [x] = await read(base());
  assert.deepEqual(x.ct, { bh: '-862', dt: 'mL', diu: '1800', pamx: '80', pamn: '70', fcx: '121', fcn: '88', spx: '98', spn: '93', frx: '18', frn: '18', tpx: '37,9', tpn: '36,4', h12: '180', h06: '187' });
  // 416 + 48 + 504 = 968 de ganhos; 1800 + 30 de perdas.
  assert.equal(x.bal.g, '968'); assert.equal(x.bal.p, '1830'); assert.equal(x.bal.per, ''); assert.equal(x.bal.hgt, '12h: 180 - 23h: 163 - 06h: 187');
  assert.match(x.bal.it, /^\+\tFENTANILA 50MCG\/ML 10ML SOL INJ\t48$/m); assert.match(x.bal.it, /^-\tDRENO\t30$/m);
  assert.deepEqual([x.ini, x.idade, x.sigla, x.dia, x.bad, x.w.length], ['FTT', '77', 'HRCFVH', '2026-12-26', false, 0]);
  assert.ok(!/FULANA|TESTE|0000001|1950|XX0/.test(JSON.stringify(x)));
});
test('totais que não fecham: avisa e não grava o BH', async () => {
  for (const o of [{ tg: 900 }, { tp: 10 }, { bh: 50 }]) { const [x] = await read(base(o)); assert.ok(x.bad && x.w.length, JSON.stringify(o)); }
  assert.ok(!('bh' in (await read(base({ bh: 50 })))[0].ct));
});
test('balanço parcial, sem fechamento, sem diurese e diurese espontânea', async () => {
  const p = (await read(base({ g: [['MEDICACAO', { '00': 50, '06': 45 }]], p: [['EVACUACAO', { '02': 10 }]], fech: false })))[0];
  assert.equal(p.bal.per, '00h às 06h'); assert.ok(!('diu' in p.ct)); assert.ok(p.w.some(w => /fechamento/.test(w)) && p.w.some(w => /diurese/.test(w)));
  assert.equal((await read(base({ p: [['DIURESE ESPONTANEA', { '08': 1 }]] })))[0].ct.dt, 'Espontânea');
});
test('vários pacientes no mesmo PDF e tabela que continua na outra página', async () => {
  const r = await read(base({ quebra: 2 }), base({ nome: 'BELTRANO EXEMPLO SILVA', at: '0000002', idade: 60, bh: null, p: [['DIURESE (Volume/ml)', { '08': 100 }]] }));
  assert.deepEqual(r.map(x => [x.ini, x.ct.bh, x.bad]), [['FTT', '-862', false], ['BES', '868', false]]);
});
test('arquivo que não serve', async () => {
  await assert.rejects(B.read(new Uint8Array(Buffer.from('oi'))), /não é um PDF/); await assert.rejects(B.read(new Uint8Array(Buffer.from('%PDF-1.4 nada'))), /Não reconheci/);
});
test('escolha do leito e dia', () => {
  const x = { ini: 'FTT', idade: '77', dia: '2026-12-26' }, m = (...b) => B.match(x, b.map((y, i) => ['e' + i, { ini: y[0], idade: y[1] }]));
  assert.equal(m(['BES', '60'], ['FTT', '77']), 'e1'); assert.equal(m(['FTT', '76']), 'e0'); assert.equal(m(['FTT', '77'], ['FTT', '77']), ''); assert.equal(m(['FTT', '']), ''); assert.equal(m(['FTT', '50']), '');
  assert.equal(B.blocked(x, '2026-12-26'), ''); assert.match(B.blocked(x, '2026-12-25'), /amanhã/); assert.match(B.blocked(x, '2027-01-10'), /10 dias/);
});
