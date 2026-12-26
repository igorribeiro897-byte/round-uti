// Importador do Notas. Todos os pacientes, nomes e valores são fictícios.
const test = require('node:test');
const assert = require('node:assert');
const I = require('../importa.js');
const D = require('../dados.js');
const R = require('../regras.js');
const T = '2026-12-26';
const one = (cols, head = 'LEITO 03 - FULANA DE TESTE, 77 ANOS') => I.parse(head + '\n' + cols.join('\t'), T).beds[0];
const lab = s => one(['', '', '', '', s, '']);
const ct = s => one(['', '', '', s, '', '']);
const warn = (b, re) => assert.ok(b.w.some(w => re.test(w)), 'faltou aviso ' + re + ' em ' + JSON.stringify(b.w));

test('CA 1 K 2,3 NA 150: o K não some', () => {
  const b = lab('CA 1 K 2,3 NA 150');
  assert.deepEqual(b.lab, { ca: '1', k: '2,3', na: '150' });
  assert.deepEqual(b.w, []);
});
test('PLAQ 155MIL, 300K, 155 MIL, 155.000 e K logo depois', () => {
  assert.equal(lab('PLAQ 155MIL').lab.pl, '155');
  assert.equal(lab('PLAQ 300K').lab.pl, '300');
  assert.equal(lab('PLAQ 155.000').lab.pl, '155');
  assert.deepEqual(lab('PLAQ 155 MIL K 4,5').lab, { pl: '155', k: '4,5' });
  assert.deepEqual(lab('PLAQ 300 K 4,5').lab, { pl: '300', k: '4,5' });
  assert.deepEqual(lab('PLAQ 300K K 4,5').lab, { pl: '300', k: '4,5' });
});
test('leucócitos em mil e separadores variados', () => {
  assert.equal(lab('LEUCO 12.500').lab.le, '12500');
  assert.equal(lab('LEUCO 12,5MIL').lab.le, '12500');
  assert.deepEqual(lab('HB 7,5, HT 22; NA: 140').lab, { hb: '7,5', ht: '22', na: '140' });
});
test('valor sem rótulo ou rótulo desconhecido vira aviso, nunca palpite', () => {
  const b = lab('HB 7,5 8,2 XYZ 3');
  assert.equal(b.lab.hb, '7,5'); assert.equal(b.lab.ot, '8,2 XYZ 3'); warn(b, /Não reconheci no exame: 8,2 XYZ 3/);
  const c = lab('7,32 45 80'); assert.deepEqual(Object.keys(c.lab), ['ot']); warn(c, /Não reconheci/);
  warn(lab('K 23'), /fora do comum.*K 23/);
});
test('rótulo repetido não sobrescreve o primeiro valor', () => {
  const b = lab('K 4,0 K 5,0'); assert.equal(b.lab.k, '4,0'); warn(b, /K 5,0/);
});
test('gasometrias', () => {
  const b = lab('GASO ARTERIAL PH 7,32 PCO2 45 PO2 80 HCO3 22 SAT 95 GASO VENOSA PH 7,30 PCO2 50');
  assert.equal(b.lab.g1t, 'Arterial'); assert.equal(b.lab.g1co, '45'); assert.equal(b.lab.g2t, 'Venosa'); assert.equal(b.lab.g2co, '50');
  assert.deepEqual(b.w, []);
  warn(lab('PH 7,32 PCO2 45'), /arterial ou venosa/);
});
test('controles', () => {
  const b = ct('DIETA ENTERAL, EVACUAÇÃO AUSENTE, DIURESE 1.500ML, BH -1.200, PAM 65-90, FC 110-80, SPO2 98-92%, TEMP 37,5-36, HGT 180-120');
  assert.deepEqual(b.ct, { die: 'Enteral', ev: 'Ausente', dt: 'mL', diu: '1500', bh: '-1200', pamx: '90', pamn: '65', fcx: '110', fcn: '80', spx: '98', spn: '92', tpx: '37,5', tpn: '36', hgr: '180-120' });
  assert.deepEqual(b.w, []);
  assert.equal(ct('BH +300').ct.bh, '300');
  assert.equal(ct('DIURESE ESPONTÂNEA').ct.dt, 'Espontânea');
  const c = ct('PAM 80-60, NORA 0,1, 1500'); assert.equal(c.ct.diu, undefined); warn(c, /Não reconheci nos controles: NORA 0,1, 1500/);
  const d = ct('HGT 06h: 120 - 12h: 150'); assert.equal(d.ct.h06, '120'); assert.equal(d.ct.h12, '150');
});
test('nome vira iniciais e não aparece em lugar nenhum do resultado', () => {
  const b = one(['PCTE FULANA DE TESTE COM CHOQUE', '', '', '', '', ''], 'LEITO 03 - FULANA DE TESTE, 77 ANOS');
  assert.equal(b.d.ini, 'FT'); assert.equal(b.d.idade, '77');
  assert.ok(!/FULANA/i.test(JSON.stringify(b)));
  warn(one(['LIGAR PARA FULANA', '', '', '', '', '']), /Pode haver nome/);
});
test('título sem idade rotulada, vago e vazio', () => {
  const b = one(['IAM', '', '', '', '', ''], 'LEITO 5 – BELTRANO TESTE, 60'); assert.equal(b.d.idade, ''); warn(b, /Idade não reconhecida/);
  assert.equal(I.parse('LEITO 01 - VAGO\nLEITO 02\nLEITO 03 -', T).beds.length, 0);
});
test('ATB: datas próprias, data de grupo com aviso, sem data, virada do ano', () => {
  let b = one(['', '', 'MERO 20/12 + VANCO 22/12', '', '', '']);
  assert.deepEqual(b.atb, [{ n: 'MERO', d: '2026-12-20' }, { n: 'VANCO', d: '2026-12-22' }]);
  b = one(['', '', 'MERO + VANCO 22/12', '', '', '']); assert.equal(b.atb[0].d, '2026-12-22'); warn(b, /Usei 22\/12 para MERO e VANCO/);
  b = one(['', '', 'MERO', '', '', '']); assert.equal(b.atb[0].d, ''); warn(b, /sem data: MERO/);
  b = one(['', '', 'MERO 31/02', '', '', '']); assert.equal(b.atb[0].d, ''); warn(b, /Data inválida/);
  assert.equal(I.parse('LEITO 1 - F T, 50 ANOS\n\t\tMERO 30/12\t\t\t', '2027-01-02').beds[0].atb[0].d, '2026-12-30');
  assert.equal(one(['', '', 'USOU ROCEFIN 10/12', '', '', '']).d.atbp, 'USOU ROCEFIN 10/12');
});
test('linha sem tab e leito repetido avisam', () => {
  warn(I.parse('LEITO 1 - F T, 50 ANOS\nMEROPENEM', T).beds[0], /sem separação de colunas/);
  const r = I.parse('LEITO 1 - F T, 50 ANOS\nLEITO 01 - G H, 60 ANOS', T).beds; assert.ok(r.every(x => x.dup));
});
test('hospital do título', () => {
  const hs = [{ id: 'a', nome: 'HRCFVH' }, { id: 'b', nome: 'HR' }, { id: 'c', nome: 'HR Norte' }];
  const of = (t, cur) => I.hospitalOf(I.parse(t + '\nLEITO 1 - F T, 50 ANOS\n\t\t\t\t\t', T).loose, hs, cur);
  assert.deepEqual(of('UTI HRCFVH 26/12', 'a'), { other: [], mine: true });
  assert.deepEqual(of('UTI hr norte', 'a'), { other: ['c'], mine: false });
  assert.deepEqual(of('PLANTÃO', 'a'), { other: [], mine: false });
});
test('reimportar atualiza sem duplicar e sem apagar o que o bloco não traz', () => {
  const src = 'LEITO 03 - FULANA TESTE, 77 ANOS\nCHOQUE\tHAS\tMERO 20/12\tPAM 90-65\tK 3,0\tREPOR K\n\t\t\t\t\tTC DE TÓRAX', f = {}, days = {};
  const run = (s, now) => {
    const b = { ...D.view(f), days: { [T]: D.view(days) } }, c = I.changes(I.parse(s, T).beds[0], b, T);
    let n = 0; c.stay.forEach(([p, v]) => { n += D.set(f, p, v, now); }); c.day.forEach(([p, v]) => { n += D.set(days, p, v, now); }); return n;
  };
  assert.ok(run(src, 1) > 0);
  assert.equal(run(src, 2), 0, 'o mesmo bloco não muda nada');
  D.set(f, 'pri', '1', 3); D.set(f, 'pend.' + D.fixedId('REPOR K') + '.done', T, 3);
  run(src.replace('K 3,0', 'K 4,0').replace('REPOR K', 'Repor  k.').replace('\tHAS\t', '\t\t').replace('MERO 20/12', 'TAZO 25/12'), 4);
  const v = D.view(f);
  assert.equal(D.ents(v.pend).length, 2); assert.equal(v.pend[D.fixedId('REPOR K')].done, T);
  assert.equal(v.pri, '1'); assert.equal(v.com, 'HAS'); assert.equal(D.view(days).lab.k, '4,0');
  assert.deepEqual(D.ents(v.atb).map(e => e[1].n), ['TAZO']);
});
test('importar o mesmo bloco nos dois aparelhos não duplica', () => {
  const x = () => { const f = {}; I.changes(I.parse('LEITO 1 - F T, 50 ANOS\n\t\tMERO 20/12\t\t\tREPOR K', T).beds[0], null, T).stay.forEach(([p, v]) => D.set(f, p, v, 5)); return f; };
  const v = D.view(D.merge(x(), x())); assert.equal(D.ents(v.pend).length, 1); assert.equal(D.ents(v.atb).length, 1);
});
