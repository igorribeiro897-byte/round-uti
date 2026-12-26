// Motor de sincronização com uma nuvem de mentira. Só dados fictícios.
const test = require('node:test');
const assert = require('node:assert');
const S = require('../sync.js');
const D = require('../dados.js');
const T = '2026-12-26';

function cloud() {
  const rows = new Map(), fk = () => Object.assign(new Error('fk'), { code: 'http', ecode: '23503' });
  const api = {
    before: null,
    async index() { return new Map([...rows].map(([k, v]) => [k, v.rev])); },
    async rows(ids) { return ids.filter(i => rows.has(i)).map(i => ({ ...rows.get(i) })); },
    async insert(list) { if (api.before) { const f = api.before; api.before = null; await f(); } if (list.some(r => r.pai && !rows.has(r.pai))) throw fk(); const s = new Set(); for (const r of list) if (!rows.has(r.id)) { rows.set(r.id, { ...r, rev: 1 }); s.add(r.id); } return s; },
    async update(id, rev, enc) { if (api.before) { const f = api.before; api.before = null; await f(); } const r = rows.get(id); if (!r || r.rev !== rev) return false; rows.set(id, { ...r, enc, rev: rev + 1 }); return true; },
    async del(id) { rows.delete(id); for (const [k, r] of rows) if (r.pai === id) rows.delete(k); }
  };
  return { rows, api };
}
function device(c) {
  const docs = new Map(), lost = [];
  const eng = S.createEngine({ api: c.api, docs, today: () => T, put: d => docs.set(d.id, d), drop: id => docs.delete(id), seal: async (id, f) => JSON.stringify(f), open: async (id, e) => JSON.parse(e), lost: (d, had) => lost.push([d.id, had]) });
  const dev = { docs, lost, sync: () => eng.run(),
    set(id, p, v, t, pai) { if (!docs.has(id)) docs.set(id, { id, pai: pai || null, dia: pai ? T : null, f: {}, rev: 0, dirty: false }); const d = docs.get(id); D.set(d.f, p, v, t); d.dirty = true; },
    get: (id, p) => (docs.get(id)?.f[p] || [])[0] };
  dev.set('config', 'd0', '1', 1); return dev;
}
async function pair() { const c = cloud(), a = device(c), b = device(c); a.set('e1', 'n', 3, 1); a.set('e1', 'ini', 'FT', 1); a.set('e1_d', 'ck.f', 'ok', 1, 'e1'); await a.sync(); await b.sync(); return { c, a, b }; }

test('os dois editam o mesmo leito: junta campo a campo', async () => {
  const { a, b } = await pair();
  a.set('e1', 'hd', 'Choque', 10); a.set('e1_d', 'lab.k', '3,0', 10, 'e1');
  b.set('e1', 'com', 'HAS', 11); b.set('e1_d', 'lab.na', '140', 11, 'e1'); b.set('e1', 'pend.p1.t', 'Repor K', 11);
  await a.sync(); await b.sync(); await a.sync();
  for (const d of [a, b]) { assert.equal(d.get('e1', 'hd'), 'Choque'); assert.equal(d.get('e1', 'com'), 'HAS'); assert.equal(d.get('e1_d', 'lab.k'), '3,0'); assert.equal(d.get('e1_d', 'lab.na'), '140'); assert.equal(d.get('e1', 'pend.p1.t'), 'Repor K'); }
  assert.ok([...a.docs.values(), ...b.docs.values()].every(d => !d.dirty));
});
test('mesmo campo nos dois: vale a mudança mais recente, não a que chegou por último', async () => {
  const { a, b } = await pair();
  a.set('e1', 'pri', '1', 20); b.set('e1', 'pri', '4', 10);
  await a.sync(); await b.sync(); await a.sync();
  assert.equal(a.get('e1', 'pri'), '1'); assert.equal(b.get('e1', 'pri'), '1');
});
test('o outro aparelho grava bem no meio do envio: nada se perde', async () => {
  const { c, a, b } = await pair();
  a.set('e1', 'hd', 'Choque', 10); b.set('e1', 'com', 'HAS', 11);
  c.api.before = () => b.sync(); await a.sync(); await b.sync();
  assert.equal(a.get('e1', 'com'), 'HAS'); assert.equal(b.get('e1', 'hd'), 'Choque');
});
test('mudança feita durante o envio continua marcada para enviar', async () => {
  const { c, a, b } = await pair();
  a.set('e1', 'hd', 'X', 10); c.api.before = async () => a.set('e1', 'hd', 'XY', 11);
  await a.sync(); await b.sync(); assert.equal(b.get('e1', 'hd'), 'XY');
});
test('os dois criam o mesmo dia sem internet: junta', async () => {
  const { a, b } = await pair();
  a.set('e1_x', 'ck.a', 'ok', 5, 'e1'); b.set('e1_x', 'ck.s', 'rev', 6, 'e1');
  await a.sync(); await b.sync(); await a.sync();
  assert.equal(a.get('e1_x', 'ck.s'), 'rev'); assert.equal(b.get('e1_x', 'ck.a'), 'ok');
});
test('alta em um aparelho apaga no outro e avisa se havia mudança', async () => {
  const { c, a, b } = await pair();
  b.set('e1_y', 'lab.k', '3,0', 9, 'e1');
  a.docs.delete('e1_d'); a.docs.set('e1', { id: 'e1', pai: null, f: {}, rev: a.docs.get('e1').rev, del: true });
  await a.sync(); assert.deepEqual([...c.rows.keys()], ['config']);
  await b.sync(); assert.deepEqual([...b.docs.keys()], ['config']); assert.deepEqual(b.lost, [['e1', true]]); assert.deepEqual([...c.rows.keys()], ['config']);
});
test('alta no exato momento em que o outro grava um dia novo: não ressuscita o paciente', async () => {
  const { c, a, b } = await pair();
  b.set('e1_y', 'lab.k', '3,0', 9, 'e1'); c.api.before = () => c.api.del('e1');
  await b.sync(); assert.deepEqual([...c.rows.keys()], ['config']); assert.deepEqual([...b.docs.keys()], ['config']);
});
test('sem internet as mudanças ficam no aparelho', async () => {
  const { c, a } = await pair(); a.set('e1', 'hd', 'Choque', 10);
  const idx = c.api.index; c.api.index = async () => { throw Object.assign(new Error(), { code: 'offline' }); };
  await assert.rejects(a.sync()); assert.equal(a.docs.get('e1').dirty, true);
  c.api.index = idx; await a.sync(); assert.equal(a.docs.get('e1').dirty, false);
});
test('nuvem esvaziada no painel não apaga o aparelho', async () => {
  const { c, a } = await pair(); c.rows.clear(); await a.sync();
  assert.equal(a.get('e1', 'ini'), 'FT'); assert.equal(c.rows.size, 3);
});
test('uma linha ilegível não derruba o resto nem conta como frase-senha errada', async () => {
  const { c, a, b } = await pair(); const orig = JSON.parse;
  a.set('e2', 'ini', 'GH', 5); await a.sync(); c.rows.set('e3', { id: 'e3', pai: null, enc: 'ilegivel', rev: 1 });
  JSON.parse = (x, ...r) => { if (x === 'ilegivel') throw Object.assign(new Error(), { code: 'bad-phrase' }); return orig(x, ...r); };
  try { await b.sync(); } finally { JSON.parse = orig; }
  assert.equal(b.get('e2', 'ini'), 'GH'); assert.ok(!b.docs.has('e3'));
});
test('junção não depende da ordem', () => {
  const a = { x: ['1', 5], y: ['a', 1] }, b = { x: ['2', 5], z: ['b', 2] };
  assert.deepEqual(D.view(D.merge(a, b)), D.view(D.merge(b, a)));
});
test('criptografia: não vaza texto, frase errada não abre, linha trocada não abre', async () => {
  const kdf = S.newKdf(1000), k = await S.deriveKey('frase de teste longa', kdf), e = await S.seal(k, kdf, { hd: ['Choque', 1] }, 'u1', 'e1');
  assert.ok(!JSON.stringify(e).includes('Choque')); assert.deepEqual(await S.open(k, e, 'u1', 'e1'), { hd: ['Choque', 1] });
  await assert.rejects(S.open(await S.deriveKey('outra frase qualquer', kdf), e, 'u1', 'e1'), { code: 'bad-phrase' });
  await assert.rejects(S.open(k, e, 'u1', 'e2'), { code: 'bad-phrase' }); await assert.rejects(S.open(k, e, 'u2', 'e1'), { code: 'bad-phrase' });
});
