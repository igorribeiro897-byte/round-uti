/* Round UTI: sincronização entre aparelhos.
 * Adaptado dos apps minhas-financas e diario-de-treinos (mesmo projeto Supabase e mesma conta; tabela própria "round_uti").
 * - Cliente REST do Supabase (só login com e-mail e senha), sem bibliotecas externas. Não há cadastro por aqui.
 * - Criptografia no aparelho (Web Crypto): AES-256-GCM com chave derivada da frase-senha (PBKDF2-SHA256).
 *   A frase-senha nunca sai do aparelho e nunca é salva.
 * - Motor: uma linha por internação e uma por dia de internação; mudanças dos dois aparelhos se juntam campo a campo.
 * Funciona no navegador (window.Sync) e no Node (testes).
 */
(function (root, factory) {
  const m = factory(typeof module === 'object' && module.exports ? require('./dados.js') : root.Dados);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.Sync = m;
})(typeof self !== 'undefined' ? self : this, function (Dados) {
  'use strict';
  const subtle = () => globalThis.crypto.subtle;
  const te = new TextEncoder(), td = new TextDecoder();
  const err = (code, message, extra) => Object.assign(new Error(message || code), { code }, extra || {});

  /* ---------- criptografia ---------- */
  const ITER = 600000;
  function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  const rand = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
  const newKdf = iter => ({ name: 'PBKDF2-SHA256', iter: iter || ITER, salt: b64(rand(16)) });
  // Problema com a frase-senha escolhida, ou '' se estiver boa.
  function phraseProblem(phrase, password) {
    phrase = String(phrase || '');
    if (phrase !== phrase.trim()) return 'A frase-senha não pode começar nem terminar com espaço.';
    if ([...phrase].length < 12) return 'Use pelo menos 12 caracteres. Dica: 4 palavras que só você saiba juntar.';
    if (password && phrase === password) return 'A frase-senha precisa ser diferente da senha de login.';
    return '';
  }
  async function deriveKey(phrase, kdf) {
    if (!kdf || kdf.name !== 'PBKDF2-SHA256' || !(kdf.iter >= 1) || !kdf.salt) throw err('format', 'Formato de criptografia desconhecido');
    const base = await subtle().importKey('raw', te.encode(String(phrase).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', salt: unb64(kdf.salt), iterations: kdf.iter, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  // O id da linha entra na assinatura: uma linha não pode ser trocada por outra.
  const AAD = 'round-uti|v1|';
  const aadFor = (uid, id) => te.encode(AAD + uid + '|' + id);
  async function seal(key, kdf, data, uid, id) {
    const iv = rand(12);
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aadFor(uid, id) }, key, te.encode(JSON.stringify(data)));
    return { v: 1, alg: 'AES-256-GCM', kdf: { name: kdf.name, iter: kdf.iter, salt: kdf.salt }, iv: b64(iv), ct: b64(new Uint8Array(ct)) };
  }
  async function open(key, env, uid, id) {
    if (!env || env.v !== 1 || env.alg !== 'AES-256-GCM') throw err('format', 'Formato de criptografia desconhecido');
    let pt;
    try { pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: aadFor(uid, id) }, key, unb64(env.ct)); }
    catch (e) { throw err('bad-phrase', 'Frase-senha incorreta'); }
    return JSON.parse(td.decode(pt));
  }

  /* ---------- cliente do Supabase (REST) ---------- */
  const AUTH_MSG = {
    invalid_credentials: 'E-mail ou senha incorretos.',
    invalid_grant: 'E-mail ou senha incorretos.',
    email_not_confirmed: 'Este e-mail ainda não foi confirmado na conta.',
    over_request_rate_limit: 'Muitas tentativas. Espere alguns minutos e tente de novo.',
    session_not_found: 'Sua sessão expirou. Entre de novo.',
    refresh_token_not_found: 'Sua sessão expirou. Entre de novo.',
    refresh_token_already_used: 'Sua sessão expirou. Entre de novo.',
    user_not_found: 'Sua sessão expirou. Entre de novo.'
  };
  const TABLE = 'round_uti', REST = '/rest/v1/' + TABLE, PAGE = 200, TIMEOUT = 20000;
  function createClient(cfg) {
    const base = String(cfg.url).replace(/\/+$/, ''), apikey = cfg.key;
    const doFetch = cfg.fetch || ((...a) => globalThis.fetch(...a));
    const store = cfg.store || (() => { let s = null; return { get: () => s, set: v => { s = v; } }; })();
    const now = cfg.now || (() => Date.now());
    let refreshing = null;

    async function call(path, o) {
      o = o || {};
      const headers = { apikey, 'Content-Type': 'application/json', ...(o.headers || {}) };
      if (o.token) headers.Authorization = 'Bearer ' + o.token;
      let res;
      // cache: 'no-store': respostas do Supabase nunca ficam em cache (nem no navegador, nem no service worker).
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT);
      try { res = await doFetch(base + path, { method: o.method || 'GET', headers, cache: 'no-store', signal: ctl.signal, body: o.body === undefined ? undefined : JSON.stringify(o.body) }); }
      catch (e) { clearTimeout(timer); throw err('offline', 'Sem conexão com a internet'); }
      let text;
      try { text = await res.text(); } catch (e) { throw err('offline', 'Sem conexão com a internet'); } finally { clearTimeout(timer); }
      let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
      if (!res.ok) {
        const ecode = data && (data.error_code || data.code || data.error) || String(res.status);
        const msg = AUTH_MSG[ecode] || (data && (data.msg || data.message || data.error_description)) || ('Erro ' + res.status);
        throw err('http', msg, { status: res.status, ecode: String(ecode) });
      }
      return data;
    }
    function keep(d) {
      if (!d || !d.access_token || !d.user) throw err('http', 'Resposta de login inválida');
      const s = { access_token: d.access_token, refresh_token: d.refresh_token,
        expires_at: d.expires_at || Math.floor(now() / 1000) + (d.expires_in || 3600), user: { id: d.user.id, email: d.user.email } };
      store.set(s); return s;
    }
    async function refresh() {
      const s = store.get(); if (!s) throw err('auth', 'Entre na sua conta');
      if (!refreshing) refreshing = (async () => {
        try { return keep(await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } })); }
        catch (e) { if (e.code === 'http' && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) { store.set(null); throw err('auth', 'Sua sessão expirou. Entre de novo.'); } throw e; }
        finally { refreshing = null; }
      })();
      return refreshing;
    }
    async function token() {
      let s = store.get(); if (!s) throw err('auth', 'Entre na sua conta');
      if (s.expires_at - now() / 1000 < 60) s = await refresh();
      return s.access_token;
    }
    async function authed(path, o) {
      try { return await call(path, { ...o, token: await token() }); }
      catch (e) {
        if (e.code === 'http' && e.status === 401) { await refresh(); return call(path, { ...o, token: await token() }); }
        throw e;
      }
    }
    const q = s => encodeURIComponent(s);
    const uidNow = () => { const s = store.get(); if (!s) throw err('auth', 'Entre na sua conta'); return s.user.id; };
    return {
      session: () => store.get(),
      async signIn(email, password) { return keep(await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } })); },
      async user() { return authed('/auth/v1/user'); },
      useSession(d) { return keep(d); },
      async signOut() {
        const s = store.get(); store.set(null);
        if (s) { try { await call('/auth/v1/logout?scope=local', { method: 'POST', token: s.access_token }); } catch (e) { /* a sessão local já foi apagada */ } }
      },
      /* Linhas da conta logada (o RLS do banco só devolve as dela). */
      // Lista id → versão. Página por id, não por posição: uma linha apagada no meio nunca faz outra ser pulada.
      async index() {
        const out = new Map(); let last = '';
        for (;;) {
          const rows = await authed(`${REST}?select=id,rev&user_id=eq.${q(uidNow())}&order=id.asc&limit=${PAGE}` + (last ? '&id=gt.' + q(last) : ''));
          if (!Array.isArray(rows)) throw err('http', 'Resposta inesperada do servidor');
          rows.forEach(r => out.set(r.id, r.rev));
          if (rows.length < PAGE) return out;
          last = rows[rows.length - 1].id;
        }
      },
      async rows(ids) {
        const out = [];
        for (let i = 0; i < ids.length; i += 40)
          out.push(...await authed(`${REST}?select=id,pai,dia,rev,enc&user_id=eq.${q(uidNow())}&id=in.(${ids.slice(i, i + 40).join(',')})`));
        return out;
      },
      // Cria linhas. Devolve só os ids criados: os que já existiam (outro aparelho chegou antes) ficam de fora.
      async insert(rows) {
        const r = await authed(REST + '?select=id,rev', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: rows });
        return new Set(r.map(x => x.id));
      },
      // Grava só se a nuvem ainda estiver na versão rev. Devolve false se outro aparelho gravou antes.
      async update(id, rev, enc) {
        try {
          const r = await authed(`${REST}?select=id,rev&user_id=eq.${q(uidNow())}&id=eq.${q(id)}&rev=eq.${rev}`,
            { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { enc, rev: rev + 1 } });
          return !!(r && r[0]);
        } catch (e) { if (e.code === 'http' && e.ecode === '40001') return false; throw e; }
      },
      async del(id) { await authed(`${REST}?user_id=eq.${q(uidNow())}&id=eq.${q(id)}`, { method: 'DELETE' }); },
      async purge(limite) { await authed(`${REST}?user_id=eq.${q(uidNow())}&dia=lt.${q(limite)}`, { method: 'DELETE' }); },
      async wipe() { await authed(`${REST}?user_id=eq.${q(uidNow())}`, { method: 'DELETE' }); },
      _call: call, _authed: authed
    };
  }
  /* ---------- motor de sincronização ----------
   * Registro local: { id, pai, dia, f, rev, dirty, del }
   *   rev = versão da nuvem que este aparelho já juntou (0 = nunca enviado); dirty = tem mudança para enviar;
   *   del = alta dada neste aparelho, esperando apagar na nuvem.
   * deps: api, docs (Map), seal(id, f), open(id, enc), today(),
   *   put(doc) e drop(id) gravam no aparelho; lost(doc, tinhaMudanca) avisa que o leito foi liberado em outro aparelho.
   */
  function createEngine(deps) {
    const { api, docs } = deps;
    const bad = new Set(); // linhas da nuvem que não abrem com esta chave
    const days = id => [...docs.values()].filter(d => d.pai === id);
    const dropStay = id => { days(id).forEach(d => deps.drop(d.id)); deps.drop(id); };

    async function pull(first) {
      const idx = await api.index();
      const cfg = docs.get('config');
      if (first && cfg && cfg.rev > 0 && !idx.has('config')) {
        // A tabela foi esvaziada no painel: não apaga nada daqui, envia tudo de novo.
        for (const d of [...docs.values()]) { if (d.del) deps.drop(d.id); else { d.rev = 0; d.dirty = true; deps.put(d); } }
        return;
      }
      const need = [];
      for (const [id, rev] of idx) { const d = docs.get(id); if (!d || (!d.del && d.rev !== rev)) need.push(id); }
      need.sort((a, b) => (b === 'config') - (a === 'config'));
      const rows = need.length ? await api.rows(need) : [];
      const opened = [];
      const today = deps.today();
      for (const r of rows.sort((a, b) => (b.id === 'config') - (a.id === 'config'))) {
        if (r.dia && Dados.oldDay(r.dia, today)) continue;
        try { opened.push([r, await deps.open(r.id, r.enc)]); }
        // Só a configuração prova que a frase-senha mudou. Outra linha ilegível fica como está, e as demais seguem.
        catch (e) { if (r.id === 'config' || e.code !== 'bad-phrase') throw e; bad.add(r.id); }
      }
      opened.sort((a, b) => !!a[0].pai - !!b[0].pai);
      for (const [r, rf] of opened) {
        const d = docs.get(r.id);
        if (d && d.del) continue;
        if (r.pai) { const p = docs.get(r.pai); if (!p || p.del) continue; }
        let f = d ? Dados.merge(d.f, rf) : rf;
        if (!r.pai && r.id !== 'config') f = Dados.clean(f, today);
        deps.put({ id: r.id, pai: r.pai || null, dia: r.dia || null, f, rev: r.rev, dirty: !Dados.same(f, rf) });
      }
      for (const d of [...docs.values()]) {
        if (!docs.has(d.id) || d.del || !(d.rev > 0) || idx.has(d.id)) continue;
        if (!d.pai) { deps.lost(d, d.dirty || days(d.id).some(x => x.dirty)); dropStay(d.id); }
        else if (Dados.oldDay(d.dia, today)) deps.drop(d.id);
        else if (idx.has(d.pai)) { d.rev = 0; d.dirty = true; deps.put(d); }
      }
      for (const d of [...docs.values()]) if (d.pai && !docs.has(d.pai)) deps.drop(d.id);
    }

    async function push() {
      for (const d of [...docs.values()]) if (d.del) { await api.del(d.id); if (docs.get(d.id) === d) deps.drop(d.id); }
      const snap = async d => { const f = { ...d.f }; return { d, id: d.id, rev: d.rev, f, enc: await deps.seal(d.id, f) }; };
      const sent = (s, rev) => {
        const d = docs.get(s.id);
        if (!d || d.del) return;
        d.rev = rev; d.dirty = !Dados.same(d.f, s.f); deps.put(d);
      };
      const row = s => ({ id: s.id, pai: s.d.pai || null, dia: s.d.dia || null, enc: s.enc });
      let clean = true;
      const create = async list => {
        const S = []; for (const d of list) S.push(await snap(d));
        for (let i = 0; i < S.length; i += 40) {
          const part = S.slice(i, i + 40);
          let made;
          try { made = await api.insert(part.map(row)); }
          catch (e) {
            if (e.ecode !== '23503') throw e;
            made = new Set(); // algum leito do grupo acabou de ser liberado em outro aparelho: tenta um a um
            for (const s of part) try { (await api.insert([row(s)])).forEach(x => made.add(x)); } catch (x) { if (x.ecode !== '23503') throw x; }
          }
          part.forEach(s => { if (made.has(s.id)) sent(s, 1); else clean = false; });
        }
      };
      const fresh = [...docs.values()].filter(d => d.dirty && !d.rev && !d.del);
      await create(fresh.filter(d => !d.pai));
      await create(fresh.filter(d => d.pai && docs.has(d.id) && docs.get(d.pai) && docs.get(d.pai).rev > 0));
      for (const d of [...docs.values()].filter(x => x.dirty && x.rev > 0 && !x.del)) {
        if (!docs.has(d.id)) continue;
        const s = await snap(d);
        if (await api.update(s.id, s.rev, s.enc)) sent(s, s.rev + 1); else clean = false;
      }
      return clean && ![...docs.values()].some(d => d.dirty || d.del);
    }

    async function run() {
      for (let i = 0; i < 6; i++) {
        await pull(i === 0);
        if (![...docs.values()].some(d => d.dirty || d.del)) return;
        if (await push()) return;
      }
      if (bad.size) throw err('unreadable', 'um registro da nuvem não pôde ser aberto');
      throw err('busy', 'Outro aparelho está gravando ao mesmo tempo. O app tenta de novo em instantes.');
    }
    return { run };
  }

  return { ITER, newKdf, phraseProblem, deriveKey, seal, open, b64, unb64, createClient, createEngine, AUTH_MSG, AAD, TABLE };
});
