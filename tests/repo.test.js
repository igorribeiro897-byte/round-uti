// Conferências do repositório: versão, cache só deste app e nada secreto no código.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
test('versão igual em app.js e sw.js, e todos os arquivos do SHELL existem', () => {
  const sw = read('sw.js'); assert.equal(read('app.js').match(/APP_VERSION = '([^']+)'/)[1], sw.match(/VERSION = '([^']+)'/)[1]);
  for (const m of sw.match(/SHELL = \[([\s\S]*?)\]/)[1].matchAll(/'\.\/([^']+)'/g)) assert.ok(fs.existsSync(path.join(root, m[1])), m[1]);
  for (const m of read('index.html').matchAll(/<script src="([^"]+)"/g)) assert.ok(sw.includes("'./" + m[1] + "'"), m[1]);
  assert.match(sw, /PREFIX = 'round-uti-'/); assert.ok(!/caches\.match\(/.test(sw.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')));
});
test('só a chave pública no código', () => {
  for (const f of fs.readdirSync(root).filter(x => /\.(js|html|sql|json)$/.test(x))) assert.ok(!/sb_secret_|eyJ[\w-]{20,}/.test(read(f)), f);
  assert.match(read('app.js'), /sb_publishable_/); assert.ok(!/console\.(log|info|warn|error)/.test(read('app.js') + read('sync.js') + read('importa.js') + read('balanco.js')));
});
