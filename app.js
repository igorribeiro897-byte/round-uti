/* Round UTI: telas, dados no aparelho e ligação com a sincronização. */
{
'use strict';
const APP_VERSION = '2026.12.29-1';
// A URL do projeto e a chave "publishable" são públicas por natureza: sozinhas não dão acesso a nada.
// Quem protege os dados é o login + as regras de acesso (RLS) do banco + a criptografia feita no aparelho.
const SUPA = { url: 'https://nzqnetnhsjkhbljqylqx.supabase.co', key: 'sb_publishable_WsQTAQhaEutzPY27Ob2wug_1OJ8yRUl' };
// Nomes próprios deste app (a origem github.io é dividida com outros apps):
const IDB = 'round-uti', SESS_KEY = 'round-uti.sessao', CONTA_KEY = 'round-uti.conta', HOSP_KEY = 'round-uti.hospital';

const $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const { p2, iso, at, shift, dd, ents, norm } = Dados;
const { CK, PP, MM, AB, DV, VT, L1, L2, GS, HG, BIC, num, br, dayOf, prevDays, nCk } = Regras;
const today = () => iso(new Date());
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } };
const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b);

/* ---------- armazenamento no aparelho (IndexedDB) ---------- */
const disk = (() => {
  let p;
  const db = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('chaves'); };
    r.onsuccess = () => { r.result.onclose = () => { p = null; }; res(r.result); }; r.onerror = () => { p = null; rej(r.error); };
  }));
  const run = async (st, mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(st, mode), q = fn(t.objectStore(st)); t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error); }); };
  return {
    all: () => run('docs', 'readonly', s => s.getAll()), put: d => run('docs', 'readwrite', s => s.put(d)), del: id => run('docs', 'readwrite', s => s.delete(id)),
    key: k => run('chaves', 'readonly', s => s.get(k)), setKey: (k, v) => run('chaves', 'readwrite', s => s.put(v, k)),
    async wipe() { for (const st of ['docs', 'chaves']) await run(st, 'readwrite', s => s.clear()); }
  };
})();
const docs = new Map();
let views = {}, diskErr = false, writing = Promise.resolve();
// As gravações entram em fila: ao sair da conta, espera a última antes de apagar tudo.
const onDisk = fn => { writing = writing.then(fn).then(() => { diskErr = false; }).catch(() => { if (!diskErr) toast('Não consegui guardar neste aparelho. Verifique o espaço livre.'); diskErr = true; }); };
function put(d) { docs.set(d.id, d); delete views[d.id]; const c = { ...d, f: { ...d.f } }; onDisk(() => disk.put(c)); }
function drop(id) { docs.delete(id); delete views[id]; onDisk(() => disk.del(id)); }
const view = id => views[id] || (views[id] = Dados.view(docs.get(id).f));

/* ---------- conta e estado ---------- */
const client = Sync.createClient({ url: SUPA.url, key: SUPA.key, store: { get: () => lsGet(SESS_KEY), set: v => lsSet(SESS_KEY, v) } });
let conta = lsGet(CONTA_KEY), ck = null, hosp = null, cur = null, day = today(), tab = 'leitos', lastToday = today(), pd = false, swWaiting = null;
let st = { s: 'idle', msg: '' }, syncAt = 0;

const cfg = () => docs.has('config') ? view('config') : {};
const d0 = () => !!cfg().d0;
const hosps = all => ents(cfg().hosp).filter(([, h]) => all || !h.arq).sort((a, b) => (a[1].o || 0) - (b[1].o || 0) || (a[1].nome < b[1].nome ? -1 : 1));
const H = () => (cfg().hosp || {})[hosp] || { nome: 'UTI', beds: 0 };
function pickHosp() { const l = hosps(); if (!l.some(([i]) => i === hosp)) { hosp = lsGet(HOSP_KEY); if (!l.some(([i]) => i === hosp)) hosp = l.length ? l[0][0] : null; } }
function setHosp(id) { hosp = id; lsSet(HOSP_KEY, id); }

const stays = () => [...docs.values()].filter(d => !d.pai && !d.del && d.id !== 'config');
// Leito completo: os campos da internação + b.days com os dias guardados.
function bed(id) {
  const d = docs.get(id);
  if (!d || d.del || d.pai || id === 'config') return null;
  const b = { ...view(id), days: {} };
  for (const x of docs.values()) if (x.pai === id && !x.del) b.days[x.dia] = view(x.id);
  return b;
}
const occ = h => stays().map(d => [d.id, bed(d.id)]).filter(([, b]) => b.h === (h || hosp)).sort((a, b) => a[1].n - b[1].n || (a[0] < b[0] ? -1 : 1));
const freeBeds = () => { const u = new Set(occ().map(([, b]) => b.n)), o = []; for (let i = 1; i <= H().beds; i++) if (!u.has(i)) o.push(i); return o; };

/* ---------- gravação ---------- */
function edit(id, pairs) {
  const d = docs.get(id); if (!d || d.del) return;
  const now = Date.now(); let ch = false;
  for (const [p, v] of pairs) ch = Dados.set(d.f, p, v, now) || ch;
  if (ch) { d.dirty = true; put(d); syncSoon(); }
}
const up = (path, v) => edit(cur, [[path, v]]);
function dayDoc(stay, dia) {
  const id = Dados.dayId(stay, dia);
  if (!docs.has(id)) docs.set(id, { id, pai: stay, dia, f: {}, rev: 0, dirty: false, del: false });
  return id;
}
const upDay = (path, v) => edit(dayDoc(cur, day), [[path, v]]);
function newStay(pairs) {
  const id = 'e' + Dados.uid();
  docs.set(id, { id, pai: null, dia: null, f: {}, rev: 0, dirty: false, del: false });
  edit(id, pairs); return id;
}
// Alta: apaga aqui na hora e deixa a ordem de apagar na nuvem. Devolve a função de desfazer (só na memória).
function release(id) {
  const d = docs.get(id), saved = { f: d.f, days: [...docs.values()].filter(x => x.pai === id).map(x => ({ dia: x.dia, f: x.f })) };
  saved.days.forEach(x => drop(Dados.dayId(id, x.dia)));
  put({ id, pai: null, dia: null, f: {}, rev: d.rev, dirty: false, del: true }); syncSoon(0);
  return () => {
    const n = 'e' + Dados.uid();
    put({ id: n, pai: null, dia: null, f: saved.f, rev: 0, dirty: true, del: false });
    saved.days.forEach(x => put({ id: Dados.dayId(n, x.dia), pai: n, dia: x.dia, f: x.f, rev: 0, dirty: true, del: false }));
    syncSoon(0); return n;
  };
}
function tidy() {
  const T = today();
  for (const d of [...docs.values()]) {
    if (d.pai) { if (Dados.oldDay(d.dia, T)) drop(d.id); }
    else if (d.id !== 'config' && !d.del) { const f = Dados.clean(d.f, T); if (f !== d.f) put({ ...d, f, dirty: true }); }
  }
}

/* ---------- sincronização ---------- */
let running = null, again = false, soonT, retryT, purged = '';
const pending = () => [...docs.values()].filter(d => d.dirty || d.del).length;
function setSt(s, msg) { st = { s, msg: msg || '' }; status(); }
function syncSoon(ms) { clearTimeout(soonT); soonT = setTimeout(syncNow, ms ?? 900); status(); }
function syncNow() {
  if (!conta || !ck) { status(); return Promise.resolve(); }
  if (!client.session()) { setSt('auth'); draw(); return Promise.resolve(); }
  if (running) { again = true; return running; }
  setSt('running'); clearTimeout(retryT);
  const mine = ck;
  running = (async () => {
    try {
      await Sync.createEngine({
        api: client, docs, today, put, drop, seal: (id, f) => Sync.seal(mine.key, mine.kdf, f, mine.uid, id), open: (id, enc) => Sync.open(mine.key, enc, mine.uid, id),
        lost: (d, had) => { const b = view(d.id), h = (cfg().hosp || {})[b.h]; toast(`Leito ${p2(b.n || 0)}${h ? ' (' + h.nome + ')' : ''} foi liberado em outro aparelho.${had ? ' O que você mudou nele aqui foi descartado.' : ''}`); }
      }).run();
      if (purged !== today()) { await client.purge(shift(today(), -Dados.KEEP)); purged = today(); }
      syncAt = Date.now(); setSt('ok');
    } catch (x) {
      if (ck !== mine) return;
      if (x.code === 'offline') setSt('offline');
      else if (x.code === 'auth') setSt('auth');
      else if (x.code === 'bad-phrase') { ck = null; await disk.setKey(conta.uid, null).catch(() => {}); setSt('phrase'); }
      else setSt('error', x.ecode === '42P01' || x.ecode === 'PGRST205' ? 'falta rodar o SQL no Supabase' : x.message || 'erro desconhecido');
      if (x.code !== 'auth' && x.code !== 'bad-phrase') retryT = setTimeout(syncNow, 15000);
    } finally { running = null; if (ck === mine) draw(); if (again) { again = false; syncSoon(300); } }
  })();
  return running;
}
function status() {
  const e = $('#sync'), n = pending(), t = new Date();
  const date = t.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }), wait = n ? ' Alterações guardadas neste aparelho.' : '';
  const off = ['offline', 'auth', 'phrase', 'error'].includes(st.s);
  e.className = off ? 'off' : '';
  const txt = st.s === 'offline' || (!navigator.onLine && st.s !== 'auth' && st.s !== 'phrase') ? 'Sem conexão.' + (wait || (syncAt ? ' Atualizado às ' + p2(new Date(syncAt).getHours()) + ':' + p2(new Date(syncAt).getMinutes()) + '.' : ' Mostrando o que está no aparelho.'))
    : st.s === 'auth' ? 'Sessão expirada.' + wait : st.s === 'phrase' ? 'Sincronização parada.' + wait : st.s === 'error' ? 'Não sincronizou: ' + st.msg + '.' + wait
    : date + ' · ' + (n ? 'salvando…' : syncAt ? 'sincronizado' : 'conectando…');
  if (e.textContent !== txt) e.textContent = txt;
  const nag = $('#nag'), h = st.s === 'auth' ? '<span>Entre de novo para sincronizar. Seus dados continuam aqui.</span><button data-a="relogin">Entrar</button>'
    : st.s === 'phrase' ? '<span>A frase-senha mudou ou não abre os dados da nuvem.</span><button data-a="relogin">Digitar</button>'
    : swWaiting ? '<span>Há uma versão nova do app.</span><button data-a="upd">Atualizar</button>' : '';
  if (nag.dataset.h !== h) { nag.dataset.h = h; nag.innerHTML = h; nag.hidden = !h; }
}

/* ---------- lista ---------- */
const IC = { leitos: '<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="10.5" r="1.6"/>', pend: '<path d="M9 6h12M9 12h12M9 18h12M3.5 6l1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>', imp: '<path d="M12 3v11M8 10l4 4 4-4M4 16v4h16v-4"/>', bal: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>', cfg: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>' };
const open = b => Regras.openItems(b, today());
// Dias desde a última mudança em qualquer campo do leito.
const idle = id => { let t = 0; for (const d of docs.values()) if (d.id === id || d.pai === id) for (const k in d.f) t = Math.max(t, d.f[k][1]); return t ? dd(iso(new Date(t)), today()) : 0; };
const noAlg = s => /^(NEGA|NAO|SEM|NENHUMA|DESCONHEC|NDN)/.test(norm(s));
function drawList() {
  const o = occ(), T = today(), sel = $('#hosp'), opts = hosps().map(([i, h]) => `<option value="${esc(i)}"${i === hosp ? ' selected' : ''}>${esc(h.nome)}</option>`).join('');
  if (sel.dataset.h !== opts + hosp) { sel.innerHTML = opts; sel.dataset.h = opts + hosp; sel.value = hosp; }
  $('#sum').innerHTML = `<div><b>${o.length}</b>ocupados</div><div><b>${o.reduce((s, [, b]) => s + open(b).length, 0)}</b>em aberto</div><div><b>${o.filter(([, b]) => nCk(b, T) < CK.length).length}</b>sem checklist</div>`;
  $('#tabs').innerHTML = [['tab', 'leitos', 'Leitos'], ['tab', 'pend', 'Pendências'], ['bal', 'bal', 'Balanços'], ['imp', 'imp', 'Importar'], ['cfg', 'cfg', 'Ajustes']].map(([a, v, t]) => `<button data-a="${a}" data-v="${v}"${tab === v ? ' aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${IC[v]}</svg>${t}</button>`).join('');
  let h = '';
  if (tab === 'pend') h = o.filter(([, b]) => open(b).length).map(([k, b]) => `<div class="card pb"><button class="go" data-a="open" data-k="${k}"><b class="num">${p2(b.n)}</b><span>${esc(b.ini || '?')}${b.idade ? ', ' + esc(b.idade) + ' a' : ''}</span><small>${open(b).length}</small></button>${open(b).map(([i, x, kind]) => item(k, i, x, kind, T)).join('')}</div>`).join('') || `<p class="none">Nenhuma pendência em aberto em ${esc(H().nome)}.</p>`;
  else {
    const cnt = {}; o.forEach(([, b]) => { cnt[b.n] = (cnt[b.n] || 0) + 1; });
    h = o.map(([k, b]) => {
      const n = open(b).length, a = ents(b.atb).map(([, x]) => esc(x.n) + ' ' + Regras.atbD(x, T, d0())).join(' + '), q = idle(k);
      return `<button class="bed ${k === cur ? 'on' : ''}" data-a="open" data-k="${k}"><span class="num">${p2(b.n)}</span><span class="tx"><span class="nm"><b>${esc(b.ini || '?')}${b.idade ? ', ' + esc(b.idade) + ' a' : ''}</b> ${b.pri ? `<span class="tag p${esc(b.pri)}">P${esc(b.pri)}</span> ` : ''}${b.alg && !noAlg(b.alg) ? '<span class="tag alg">Alergia</span> ' : ''}${cnt[b.n] > 1 ? '<span class="tag wn">leito repetido: mude um</span> ' : ''}${q >= 3 ? `<span class="tag wn">parado há ${q} dias</span>` : ''}</span><span class="hd">${esc((b.hd || 'Sem hipótese registrada').split('\n').filter(Boolean).join(' · '))}</span>${a ? `<span class="ab">${a}</span>` : ''}<span class="q"><span>${n ? `<b>${n}</b> ${n === 1 ? 'pendência' : 'pendências'}` : 'Sem pendências'}</span><span>Checklist ${nCk(b, T)}/${CK.length}</span></span></span></button>`;
    }).join('');
    if (o.length) h = `<div class="lh"><b>Ocupados</b><button class="txt" data-a="copyall">Copiar todos os leitos</button></div>` + h;
    else h = `<div class="card"><h2 style="font-size:26px">Nenhum leito ocupado</h2><p class="mut" style="margin:6px 0 12px">Toque em um leito vago para admitir, ou cole seu bloco do Notas para trazer todos de uma vez.</p><button class="pri" data-a="imp">Importar do Notas</button></div>`;
    h += `<div class="card"><b>Vagos</b><div class="free">${freeBeds().map(i => `<button data-a="adm" data-n="${i}" aria-label="Admitir no leito ${i}">${p2(i)}</button>`).join('') || '<span class="mut">Todos ocupados</span>'}</div></div>`;
  }
  $('#list').innerHTML = h;
}
const item = (k, i, x, kind, d) => `<div class="it ${x.done ? 'done' : ''}"><button class="tk" data-a="tick" data-k="${k}" data-i="${i}" data-m="${kind}" data-d="${d}" aria-pressed="${!!x.done}"><i>${x.done ? '✓' : ''}</i><span>${kind === 'm' ? '<b class="sm" style="color:var(--ac)">Meta</b> ' : ''}${esc(x.t)}</span></button><button class="txt mut" data-a="rmp" data-k="${k}" data-i="${i}" data-m="${kind}" data-d="${d}" aria-label="Remover ${esc(x.t)}">✕</button></div>`;
// Onde mora um item: pendência na internação, meta no dia.
const place = e => e.m === 'm' ? [dayDoc(e.k, e.d), 'metas.' + e.i + '.', () => dayOf(bed(e.k), e.d).metas[e.i]] : [e.k, 'pend.' + e.i + '.', () => bed(e.k).pend[e.i]];

/* ---------- leito ---------- */
const seg = (path, opts, v) => `<div class="seg">${opts.map(o => `<button data-a="seg" data-p="${path}" data-v="${o}" aria-pressed="${v === o}">${o}</button>`).join('')}</div>`;
const inp = (path, v, lab, x = '') => `<input id="i-${path.replace(/\W/g, '_')}" data-d="${path}" value="${esc(v)}" aria-label="${esc(lab)}" autocomplete="off" ${x}>`;
const dec = 'inputmode="decimal"', int = 'inputmode="numeric"';
const chips = (a, arr, x = '') => `<div class="chips">${arr.map(t => `<button data-a="${a}" data-t="${esc(t)}" ${x}>${esc(t)}</button>`).join('')}</div>`;
const area = (f, b, rows) => `<textarea id="f-${f}" data-f="${f}" rows="${Math.max(rows, (b[f] || '').split('\n').length)}">${esc(b[f])}</textarea>`;
const SEC = {
  id: b => `${b.alg ? `<div class="al ${noAlg(b.alg) ? 'no' : ''}">Alergia: ${esc(b.alg)}</div>` : ''}<div class="id"><label>Iniciais (sem nome)<input id="f-ini" data-f="ini" maxlength="6" autocapitalize="characters" autocorrect="off" autocomplete="off" value="${esc(b.ini)}"></label><label>Idade<input id="f-idade" data-f="idade" inputmode="numeric" maxlength="3" autocomplete="off" value="${esc(b.idade)}"></label></div><div class="row"><span>Prioridade</span><div class="seg">${[1, 2, 3, 4, 5].map(n => `<button data-a="pri" data-v="${n}" aria-pressed="${b.pri == n}">P${n}</button>`).join('')}</div></div><label>Hipóteses, uma por linha${area('hd', b, 2)}</label>`,
  pe: b => {
    const p = Regras.pends(b).filter(([, x]) => !x.done || x.done === day || (x.done > day && x.day <= day)), m = Regras.metas(b, day), y = prevDays(b, day).find(d => Regras.metas(b, d).length);
    const has = t => p.some(([, x]) => !x.done && norm(x.t) === norm(t));
    p.sort((x, z) => !!x[1].done - !!z[1].done);
    const np = p.filter(([, x]) => !x.done).length;
    return `<h3>Pendências${np ? ` <small>${plural(np, 'aberta', 'abertas')}</small>` : ''}</h3>${p.map(([i, x]) => item(cur, i, x, 'p', day)).join('') || '<p class="mut">Nada pendente.</p>'}<form class="add" data-k="p"><input id="n-p" aria-label="Nova pendência" placeholder="Outra pendência" autocomplete="off"><button class="pri">Incluir</button></form>${chips('add', PP.filter(t => !has(t)), 'data-m="p"')}
<h3 class="gap">Metas do dia</h3>${m.map(([i, x]) => item(cur, i, x, 'm', day)).join('') || '<p class="mut">Sem metas para este dia.</p>'}${!m.length && y ? `<button class="txt" style="padding-left:0" data-a="rep" data-v="${y}">Repetir as metas de ${br(y)}</button>` : ''}<form class="add" data-k="m"><input id="n-m" aria-label="Nova meta" placeholder="Outra meta" autocomplete="off"><button class="pri">Incluir</button></form>${chips('add', MM.filter(t => !m.some(([, x]) => x.t === t)), 'data-m="m"')}`;
  },
  ck: b => { const c = dayOf(b, day).ck || {}; return `<h3>Checklist <small>${nCk(b, day)} de ${CK.length}</small></h3><p class="sm mut" style="margin:-4px 0 10px">Toque para alternar: OK, rever, não se aplica.</p><div class="ck">${CK.map(([k, t]) => `<button data-a="ck" data-v="${k}" class="${esc(c[k])}">${t}${c[k] ? `<small>${{ ok: '✓ OK', rev: 'Rever', na: 'Não se aplica' }[c[k]]}</small>` : ''}</button>`).join('')}</div>${CK.some(([k]) => !c[k]) ? '<button style="margin-top:12px" data-a="ckall">Marcar o restante como OK</button>' : ''}`; },
  bi: b => {
    const on = Regras.bics(b, day), y = prevDays(b, day).find(d => Regras.bics(b, d).length);
    return `<h3>Drogas em bomba</h3><label class="kg">Peso (kg)<input id="f-peso" data-f="peso" inputmode="decimal" maxlength="5" autocomplete="off" value="${esc(b.peso)}"></label><p class="sm" id="kgw">${kgNote(b)}</p>${on.map(([m, x]) => `<div class="bic"><div><b>${m.n}</b><small>${m.dil} · <i>${Regras.conc(m)}</i></small></div><label>mL/h${inp('bic.' + m.k + '.r', x.r, m.n + ' em mL por hora', dec)}</label><button class="txt mut" data-a="bicx" data-v="${m.k}" aria-label="Remover ${m.n}">✕</button><p data-bic="${m.k}">${bicNote(b, m, x)}</p></div>`).join('') || '<p class="mut">Nenhuma droga neste dia.</p>'}${!on.length && y ? `<button class="txt" style="padding-left:0" data-a="bicrep" data-v="${y}">Repetir as de ${br(y)}</button>` : ''}<div class="chips">${BIC.filter(m => !on.some(([o]) => o === m)).map(m => `<button data-a="bic" data-v="${m.k}">${m.n}</button>`).join('')}</div>`;
  },
  ct: b => {
    const c = dayOf(b, day).ct || {}, pk = prevDays(b, day).find(d => dayOf(b, d).ct), q = pk ? dayOf(b, pk).ct : {}, esp = c.dt === 'Espontânea', v = num(c.bh);
    return `<h3>Controles 24h <small>${pk ? 'anterior: ' + br(pk) : ''}</small></h3><div class="mm sm mut"><span></span><span style="text-align:center">máx</span><span style="text-align:center">mín</span><span></span></div>${VT.map(([k, t, cl]) => `<div class="mm"><b style="color:var(${cl})">${t}</b>${inp('ct.' + k + 'x', c[k + 'x'], t + ' máxima', dec)}${inp('ct.' + k + 'n', c[k + 'n'], t + ' mínima', dec)}<span class="pv" data-mm="${k}">${mmNote(k, c, q)}</span></div>`).join('')}
<div class="row"><span>HGT por horário${c.hgr ? ' · faixa importada ' + esc(c.hgr) : ''}</span><div class="g4">${HG.map(h => `<label style="text-align:center">${h}h${inp('ct.h' + h, c['h' + h], 'HGT ' + h + ' horas', int)}</label>`).join('')}</div></div>
<div class="row"><span>Diurese</span>${seg('ct.dt', ['mL', 'Espontânea', 'Sem registro'], c.dt || 'mL')}</div>
${esp ? '<p class="row"><b>BH impreciso</b> <span class="mut" style="display:inline">(diurese espontânea)</span></p>' : `<div class="g4 two">${c.dt === 'Sem registro' ? '' : `<label>Diurese (mL)${inp('ct.diu', c.diu, 'Diurese em mL', int)}</label>`}<label>BH (mL)<span class="bhx"><button data-a="sgn" aria-label="Sinal do balanço: ${v < 0 || c.bh === '-' ? 'negativo' : 'positivo'}. Tocar para trocar">${v < 0 || c.bh === '-' ? '−' : '+'}</button>${inp('ct.bh', (c.bh || '').replace('-', ''), 'Balanço hídrico em mL', int)}</span></label></div>`}
<div class="row"><span>Dieta</span>${seg('ct.die', ['Zero', 'Zero + aporte', 'Oral'], c.die)}${seg('ct.die', ['Enteral', 'Parenteral', 'Sem registro'], c.die)}</div>
<div class="row"><span>Evacuação</span>${seg('ct.ev', ['Presente', 'Ausente', 'Sem registro'], c.ev)}</div>
<div class="row"><span>Dreno</span>${seg('ct.dr', ['Não tem', 'Sem perdas', 'Com perdas'], c.dr)}</div>${c.dr && c.dr !== 'Não tem' ? `<div class="g4 two">${c.dr === 'Com perdas' ? `<label>Débito (mL)${inp('ct.drv', c.drv, 'Débito do dreno', int)}</label>` : ''}<div><span class="sm mut">Lado</span>${seg('ct.drl', ['D', 'E'], c.drl)}</div></div>` : ''}<label>Outros controles<textarea id="i-ct_ot" data-d="ct.ot" rows="1">${esc(c.ot)}</textarea></label>`;
  },
  ba: b => {
    const x = dayOf(b, day).bal;
    if (!x || !x.it) return `<h3>Balanço hídrico</h3><p class="mut">Nenhum PDF neste dia.</p><button style="margin-top:10px" data-a="bal">Adicionar PDF</button>`;
    const row = (t, v) => `<div class="bl"><span>${t}</span><b>${v} mL</b></div>`, sg = v => (num(v) > 0 ? '+' : '') + String(v).replace('-', '−'), its = (x.it || '').split('\n').filter(Boolean).map(l => l.split('\t'));
    return `<h3>Balanço hídrico <small>07h de ${br(shift(day, -1))} às 06h de ${br(day)}</small></h3>${x.per ? `<p class="warn" style="margin:0 0 8px">Registros só das ${esc(x.per)}.</p>` : ''}${row('Ganhos', esc(x.g))}${row('Perdas', esc(x.p))}${x.bh ? row('<b>Balanço</b>', esc(sg(x.bh))) : ''}${x.hgt ? `<p class="sm" style="margin-top:8px">HGT ${esc(x.hgt)}</p>` : ''}<details><summary>Ver itens</summary>${its.map(([s, n, v]) => row(esc(n), (s === '-' ? '−' : '+') + esc(v))).join('')}</details><button data-a="bal">Adicionar PDF</button>`;
  },
  lb: b => {
    const l = dayOf(b, day).lab || {}, f = (k, t) => `<label>${t}${inp('lab.' + k, l[k], t, dec)}<span class="pv" data-tr="${k}">${esc(Regras.trend(b, day, k))}</span></label>`;
    const gas = (g, i) => `<div class="sub"><span>Gasometria ${i}</span>${seg('lab.' + g + 't', ['Arterial', 'Venosa'], l[g + 't'])}</div><div class="lab gas">${GS.map(([k, t]) => f(g + k, t)).join('')}</div>`;
    return `<h3>Exames</h3><div class="lab">${L1.map(x => f(...x)).join('')}</div>${gas('g1', 1)}<details ${['t', ...GS.map(x => x[0])].some(k => l['g2' + k]) ? 'open' : ''}><summary>Segunda gasometria</summary>${gas('g2', 2)}</details><details ${L2.some(([k]) => l[k]) ? 'open' : ''}><summary>Função hepática</summary><div class="lab">${L2.map(x => f(...x)).join('')}</div></details><label>Outros exames e imagem<textarea id="i-lab_ot" data-d="lab.ot" rows="2">${esc(l.ot)}</textarea></label><p class="sm mut" style="margin-top:8px">≈ é variação menor que 5% (pH 0,03 · Na 2). Gasometria só compara com outra do mesmo tipo.</p>`;
  },
  at: b => {
    const row = (m, g) => ents(b[m]).map(([i, x]) => { const n = Regras.useDay(x.d, day, d0()); return `<div class="dv"><b>${esc(x.n)}<small>${m === 'atb' ? Regras.atbD(x, day, d0()) : n != null ? n + 'º dia' : x.d ? 'inicia ' + br(x.d) : 'sem data'}</small></b><input type="date" id="d-${m}-${i}" value="${esc(x.d)}" data-dt="${m}.${i}" aria-label="Início de ${esc(x.n)}"><button class="txt mut" data-a="rmd" data-m="${m}" data-i="${i}" aria-label="Remover ${esc(x.n)}">✕</button></div>`; }).join('') || `<p class="mut">${g}</p>`;
    const left = (arr, m) => arr.filter(t => m === 'dis' || !ents(b.atb).some(([, x]) => norm(x.n) === norm(t)));
    return `<h3>ATB</h3>${row('atb', 'Sem ATB vigente.')}<form class="add" data-k="atb"><input id="n-atb" aria-label="Outro ATB" placeholder="Outro ATB" autocomplete="off"><button class="pri">Incluir</button></form>${chips('add', left(AB, 'atb'), 'data-m="atb"')}<label style="margin-top:12px">ATB já usados<input id="f-atbp" data-f="atbp" autocomplete="off" value="${esc(b.atbp)}"></label><h3 class="gap">Dispositivos</h3>${row('dis', 'Nenhum registrado.')}${chips('add', DV, 'data-m="dis"')}`;
  },
  cm: b => `<h3>Antecedentes</h3><label>Comorbidades e MUC${area('com', b, 2)}</label><label style="margin-top:12px">Alergias<input id="f-alg" data-f="alg" autocomplete="off" value="${esc(b.alg)}"></label>`,
  ac: () => `<div class="acts"><button class="pri" data-a="copy">Copiar resumo</button><button data-a="move">Mudar de leito</button><button class="bad" data-a="out">Alta ou óbito</button></div><p class="sm mut" style="margin-top:10px">Ao liberar o leito, os dados do paciente são apagados. Registros com mais de ${Dados.KEEP} dias somem sozinhos.</p>`
};
const kgNote = b => { const w = Regras.kg(b.peso); return !w ? '<span class="mut">Sem o peso, as doses por kg não aparecem.</span>' : w < 25 || w > 250 ? '<b class="hi">Peso fora do comum, confira.</b>' : ''; };
function bicNote(b, m, x) {
  const o = Regras.dose(m, x.r, b.peso), d = prevDays(b, day).find(p => Regras.bics(b, p).some(([n, z]) => n === m && num(z.r) != null)), pv = d && Regras.bics(b, d).find(([n]) => n === m)[1].r;
  return (o.txt.length ? `<strong>${o.txt[0]}</strong>${o.txt.slice(1).map(t => ' · ' + t).join('')}` : '') + (o.needKg ? ' <b class="hi">falta o peso</b>' : '') + (o.high ? ' <b class="hi">dose alta, confira</b>' : '') + (pv ? ` <span class="mut">vs ${esc(pv)} mL/h em ${br(d)}</span>` : '');
}
// No iPad, as seções ficam em duas colunas; no iPhone, em uma, na ordem de SEC.
const COLS = [['id', 'pe', 'ck', 'at', 'cm', 'ac'], ['bi', 'ct', 'ba', 'lb']];
const JP = [['pe', 'Pendências'], ['ck', 'Checklist'], ['bi', 'Drogas'], ['ct', 'Controles'], ['ba', 'Balanço'], ['lb', 'Exames'], ['at', 'ATB e disp.'], ['cm', 'Antecedentes']];
function mmNote(k, c, q) { const a = num(c[k + 'x']), z = num(c[k + 'n']); if (a != null && z != null && a < z) return '<b>inverter?</b>'; return q && (q[k + 'x'] || q[k + 'n']) ? esc('vs ' + (q[k + 'x'] || '?') + '-' + (q[k + 'n'] || '?')) : ''; }
let shown = '', cache = {};
const typing = el => { const a = document.activeElement; return a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && el.contains(a); };
function drawBed() {
  const R = $('#right'), b = cur && bed(cur);
  if (!b) { shown = ''; if (cur) { cur = null; go(); } if (!R.querySelector('.none')) R.innerHTML = '<p class="none">Escolha um leito na lista.</p>'; return; }
  const head = [cur, day, today(), b.n, H().nome].join('|');
  if (shown !== head) {
    const keep = shown.split('|')[0] === cur ? [scrollY, R.scrollTop] : null;
    shown = head; cache = {};
    R.innerHTML = `<div class="bh"><div class="r"><button id="back" data-a="back">‹ Leitos</button><button data-a="nb" data-v="-1" aria-label="Leito anterior">‹</button><h2>Leito ${p2(b.n)}<small id="who"></small></h2><button data-a="nb" data-v="1" aria-label="Próximo leito">›</button></div><div class="jump">${JP.map(j => `<button data-a="jump" data-v="${j[0]}">${j[1]}</button>`).join('')}</div></div><div class="day pad ${day === today() ? '' : 'past'}"><button data-a="day" data-v="-1" aria-label="Dia anterior" ${day <= shift(today(), -Dados.KEEP) ? 'disabled' : ''}>‹</button><b>${day === today() ? 'Hoje' : day === shift(today(), -1) ? 'Ontem' : 'Dia'} ${br(day)}</b><button data-a="day" data-v="1" aria-label="Dia seguinte" ${day >= today() ? 'disabled' : ''}>›</button><button class="cp" data-a="copy" aria-label="Copiar resumo do leito">Copiar</button></div><div class="cols">${COLS.map(c => `<div class="col">${c.map(k => `<section id="s-${k}" style="order:${Object.keys(SEC).indexOf(k)}"></section>`).join('')}</div>`).join('')}</div>`;
    if (keep) setTimeout(() => { scrollTo(0, keep[0]); R.scrollTop = keep[1]; }, 0);
  }
  $('#who').textContent = (b.ini ? b.ini + (b.idade ? ', ' + b.idade + ' a' : '') + ' · ' : '') + H().nome;
  for (const k in SEC) {
    const el = $('#s-' + k), h = SEC[k](b);
    if (cache[k] === h || typing(el)) continue;
    const f = el.contains(document.activeElement) ? [...el.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    const sx = [...el.querySelectorAll('.chips')].map(x => x.scrollLeft);
    el.innerHTML = h; cache[k] = h;
    el.querySelectorAll('.chips').forEach((x, i) => { if (sx[i]) x.scrollLeft = sx[i]; });
    if (f >= 0) el.querySelectorAll('button')[f]?.focus({ preventScroll: true });
  }
}
// Marca no atalho do topo a seção que está na tela (com duas colunas não há uma só, então não marca).
function spy() {
  const j = $('.jump'); if (!j || !cur) return;
  const one = getComputedStyle($('.col')).display === 'contents', lim = $('.bh').getBoundingClientRect().bottom + 60; let k = '';
  if (one) for (const s of Object.keys(SEC)) if ($('#s-' + s).getBoundingClientRect().top <= lim) k = s;
  if (j.dataset.k === k) return; j.dataset.k = k; if (one && (!k || k === 'id')) j.scrollTo({ left: 0 });
  for (const x of j.children) { if (x.dataset.v === k) { x.setAttribute('aria-current', 'true'); j.scrollTo({ left: x.offsetLeft - j.offsetLeft - 60 }); } else x.removeAttribute('aria-current'); }
}
let spyT; document.addEventListener('scroll', () => { if (!spyT) spyT = requestAnimationFrame(() => { spyT = 0; spy(); }); }, { capture: true, passive: true });
function draw() {
  if ($('#app').hidden) return;
  if (pd) { clearTimeout(draw.t); draw.t = setTimeout(draw, 200); return; }
  pickHosp();
  const b = cur && bed(cur); if (b && b.h !== hosp) setHosp(b.h);
  if (!typing($('.top'))) drawList();
  drawBed(); $('#app').dataset.v = cur ? 'bed' : 'list'; status();
}
function go() { const h = cur ? '#' + cur : '#leitos'; if (location.hash !== h) history.replaceState(null, '', h); }
function openBed(k) { if (k !== cur) day = today(); cur = k; go(); shown = ''; draw(); scrollTo(0, 0); $('#right').scrollTop = 0; }

/* ---------- copiar ---------- */
async function copy(t) {
  try { await navigator.clipboard.writeText(t); toast('Copiado. É só colar no Notas.'); }
  catch (e) { dlg(`<h2>Copiar texto</h2><p>Selecione tudo e copie.</p><textarea id="cp" rows="12" aria-label="Resumo">${esc(t)}</textarea><div class="acts" style="margin-top:12px"><button data-a="x">Fechar</button></div>`); $('#cp').select(); }
}

/* ---------- importar do Notas ---------- */
let imp = null;
function impDlg() {
  imp = null;
  dlg(`<h2>Importar do Notas <small>${esc(H().nome)}</small></h2><p>No Notas, selecione tudo, copie e cole aqui. Os nomes viram iniciais neste aparelho, antes de salvar ou enviar.</p><div id="ask"><textarea id="src" rows="6" aria-label="Texto do Notas" placeholder="Cole aqui" autocorrect="off" spellcheck="false"></textarea><div class="acts" style="margin:12px 0"><button class="pri" data-a="read">Ler bloco</button><button data-a="x">Cancelar</button></div></div><div id="prev"></div>`);
}
function preview() {
  const o = occ(), hs = Importa.hospitalOf(imp.loose, hosps(true).map(([id, h]) => ({ id, nome: h.nome })), hosp), name = i => cfg().hosp[i].nome;
  $('#dlg h2 small').textContent = H().nome;
  if (!imp.beds.length) { $('#prev').innerHTML = '<p class="warn">Não achei nenhum leito preenchido. O texto precisa ter linhas começando com LEITO, como no seu bloco.</p>'; return; }
  $('#ask').hidden = true; $('#dlg').scrollTop = 0;
  imp.beds.forEach(x => {
    const here = o.filter(([, b]) => b.n === x.n), eq = b => x.d.ini && b.ini === x.d.ini && (b.idade || '') === x.d.idade;
    const s = here.find(([, b]) => eq(b)); x.old = s ? s[0] : null; x.rep = s ? null : here[0] ? here[0] : null;
    x.ww = [...x.w];
    if (here.length > 1 && !s) x.ww.unshift('Há dois pacientes neste leito no app. Resolva antes.');
    const el = !s && o.find(([, b]) => b.n !== x.n && eq(b));
    if (el) x.ww.unshift('Pode ser o paciente do leito ' + p2(el[1].n) + '. Se mudou de leito, use "Mudar de leito" antes, para não duplicar.');
    if (x.n < 1 || x.n > H().beds) x.ww.unshift('Leito fora do total de ' + H().beds + ' de ' + H().nome + '.');
    x.el = !!el;
  });
  const bad = hs.other.length, sw = hs.other.filter(i => !cfg().hosp[i].arq);
  $('#prev').innerHTML = (bad ? `<div class="stop" role="alert"><p><b>Este bloco parece ser de ${esc(hs.other.map(name).join(' e '))}.</b> Você está em ${esc(H().nome)}.</p><div class="acts">${sw.map(i => `<button class="pri" data-a="impsw" data-v="${esc(i)}">Trocar para ${esc(name(i))}</button>`).join('')}</div><label class="chk"><input type="checkbox" id="imok"><span>Conferi: é mesmo de ${esc(H().nome)}</span></label></div>` : '')
    + `<p><b>${plural(imp.beds.length, 'leito encontrado', 'leitos encontrados')}.</b> Vão para <span class="where">${esc(H().nome)}</span> em ${br(today())}. Confira antes de salvar.${!bad && !hs.mine ? ' O bloco não diz de qual hospital é.' : ''}</p>`
    + imp.beds.map((x, i) => `<label class="imp"><input type="checkbox" id="im${i}" data-n="${x.n}" ${x.dup || x.rep || x.el ? '' : 'checked'}><span><b>Leito ${p2(x.n)} · ${esc(x.d.ini || '?')}${x.d.idade ? ', ' + x.d.idade + ' a' : ''}</b> <span class="mut">${x.old ? 'atualiza' : x.rep ? '' : 'novo'}</span>${x.rep ? `<span class="warn" style="display:block"><b>Substitui ${esc(x.rep[1].ini || '?')}</b> e apaga os dados desse paciente. Marque só se for isso.</span>` : ''}<br><span class="sm">${esc(x.d.hd.split('\n').join(' · '))}</span><span class="sm mut" style="display:block">${esc(found(x))}</span>${x.ww.map(w => `<span class="warn" style="display:block">${esc(w)}</span>`).join('')}</span></label>`).join('')
    + `<div class="acts" style="margin-top:14px"><button class="pri" data-a="impok" id="impgo" ${bad ? 'disabled' : ''}>Salvar em ${esc(H().nome)}</button><button data-a="x">Cancelar</button></div>`;
}
// O que foi lido, para conferir com o Notas.
function found(x) {
  const t = Regras.text({ ...x.d, n: x.n, atb: Object.fromEntries(x.atb.map((a, i) => [i, a])), days: { [today()]: { ct: x.ct, lab: x.lab } } }, today(), d0()).split('\n');
  const get = k => (t.find(l => l.startsWith(k)) || '').slice(k.length).trim();
  return [x.atb.length && 'ATB: ' + get('ATB:'), get('Controles 24h:') && 'Controles: ' + get('Controles 24h:'), get('Exames:') && 'Exames: ' + get('Exames:'), x.pend.length && 'Pendências: ' + x.pend.join('; ')].filter(Boolean).join(' · ');
}
function saveImp() {
  const T = today(), undo = [], sel = imp.beds.filter((x, i) => $('#im' + i)?.checked);
  if (!sel.length) return toast('Marque pelo menos um leito.');
  if (sel.some((x, i) => sel.findIndex(y => y.n === x.n) !== i)) return toast('Há dois blocos marcados para o mesmo leito. Deixe só um.');
  for (const x of sel) {
    let id = x.old;
    const c = Importa.changes(x, id ? bed(id) : null, T);
    if (id) edit(id, c.stay);
    else { const back = x.rep && docs.has(x.rep[0]) ? release(x.rep[0]) : null; id = newStay([['h', hosp], ['n', x.n], ...c.stay]); if (back) { const nid = id; undo.push(() => { release(nid); back(); }); } }
    if (c.day.length) edit(dayDoc(id, T), c.day);
  }
  imp = null; $('#dlg').close();
  toast(plural(sel.length, 'leito salvo', 'leitos salvos') + ' em ' + H().nome + '.', undo.length ? () => undo.forEach(f => f()) : null, undo.length ? 'Desfazer trocas' : '');
}

/* ---------- balanços em PDF ---------- */
let bal = null;
function balDlg() {
  bal = null;
  dlg(`<h2>Balanços 24h <small>${esc(H().nome)}</small></h2><p>Escolha um ou mais PDFs de balanço hídrico. Eles são lidos neste aparelho: o PDF e o nome do paciente não são guardados nem enviados.</p><label>Arquivos PDF<input type="file" id="balf" accept="application/pdf,.pdf" multiple></label><div class="acts" style="margin-top:14px"><button data-a="x">Cancelar</button></div>`);
}
async function balRead(files) {
  const mine = bal = { list: [], err: [] };
  $('#dlg').querySelector('.acts').insertAdjacentHTML('beforebegin', '<p style="margin-top:12px" role="status">Lendo…</p>');
  for (const [i, f] of files.entries()) {
    try { if (f.size > 2e7) throw Object.assign(new Error('PDF grande demais.'), { name: 'Pdf' }); mine.list.push(...await Balanco.read(await f.arrayBuffer())); }
    catch (x) { mine.err.push((files.length > 1 ? 'Arquivo ' + (i + 1) + ': ' : '') + (x.name === 'Pdf' ? x.message : 'Não consegui ler este PDF.')); }
  }
  if (bal !== mine) return;
  mine.list.forEach(x => { x.block = Balanco.blocked(x, today()); x.to = null; });
  balPrev();
}
// Destino: id da internação, ou "n:5" para admitir no leito vago 5.
function balPrev() {
  const o = occ(), hs = hosps(true).map(([id, h]) => ({ id, nome: h.nome })), name = i => cfg().hosp[i].nome, others = new Set();
  bal.list.forEach(x => {
    const r = Importa.hospitalOf([x.hosp, x.sigla], hs, hosp); r.other.forEach(i => others.add(i)); x.unk = !r.mine && !r.other.length;
    if (x.to == null) { x.to = Balanco.match(x, o); x.on = !!x.to && !x.block && !x.bad; }
  });
  const bad = others.size, free = freeBeds(), n = bal.list.filter(x => x.on).length;
  dlg(`<h2>Balanços 24h <small>${esc(H().nome)}</small></h2>` + bal.err.map(e => `<p class="warn">${esc(e)}</p>`).join('')
    + (bad ? `<div class="stop" role="alert"><p><b>Há balanço de ${esc([...others].map(name).join(' e '))}.</b> Você está em ${esc(H().nome)}.</p><div class="acts">${[...others].filter(i => !cfg().hosp[i].arq).map(i => `<button class="pri" data-a="balsw" data-v="${esc(i)}">Trocar para ${esc(name(i))}</button>`).join('')}</div><label class="chk"><input type="checkbox" id="balok" ${bal.ok ? 'checked' : ''}><span>Conferi: é mesmo de ${esc(H().nome)}</span></label></div>` : '')
    + (bal.list.length ? `<p><b>${plural(bal.list.length, 'balanço lido', 'balanços lidos')}.</b> Vão para <span class="where">${esc(H().nome)}</span>. Confira antes de salvar.</p>` : '')
    + bal.list.map((x, i) => {
      const b = x.to && !x.to.startsWith('n:') ? bed(x.to) : null, D = b ? dayOf(b, x.dia) : {}, w = [...x.w];
      if (x.unk) w.unshift(x.hosp ? 'Não reconheci o hospital do PDF: ' + x.hosp + '.' : 'O PDF não diz de qual hospital é.');
      if (b && (b.ini !== x.ini || (b.idade || '') !== x.idade)) w.unshift(`O PDF é de ${x.ini}, ${x.idade || '?'} a. O leito ${p2(b.n)} está com ${b.ini || '?'}, ${b.idade || '?'} a. Confira.`);
      const NM = { bh: 'BH', diu: 'Diurese', dt: 'Tipo de diurese', h06: 'HGT 06h', h12: 'HGT 12h', h18: 'HGT 18h', h00: 'HGT 00h' };
      for (const [k, t] of VT) { NM[k + 'x'] = t + ' máx'; NM[k + 'n'] = t + ' mín'; }
      const rep = Object.keys(x.ct).filter(k => (D.ct || {})[k] && D.ct[k] !== x.ct[k]).map(k => `${NM[k]} ${D.ct[k]} → ${x.ct[k]}`);
      const got = Regras.text({ n: 0, days: { d: { ct: x.ct, bal: x.bal } } }, 'd').split('\n').find(l => l.startsWith('Controles')).replace(/^Controles 24h:\s*/, '');
      return `<div class="balp"><label class="chk"><input type="checkbox" id="bc${i}" data-bc="${i}" ${x.on ? 'checked' : ''} ${x.to && !x.block ? '' : 'disabled'}><span><b>${esc(x.ini || '?')}${x.idade ? ', ' + esc(x.idade) + ' a' : ''}</b> · 07h de ${br(x.data)} às 06h de ${br(x.dia)}</span></label>${x.block ? `<p class="warn">${esc(x.block)}</p>` : `<select data-bs="${i}" aria-label="Leito de ${esc(x.ini)}"><option value="">Escolha o leito</option>${o.map(([k, y]) => `<option value="${k}" ${x.to === k ? 'selected' : ''}>Leito ${p2(y.n)} · ${esc(y.ini || '?')}${y.idade ? ', ' + esc(y.idade) + ' a' : ''}</option>`).join('')}${free.length ? `<optgroup label="Admitir em leito vago">${free.map(f => `<option value="n:${f}" ${x.to === 'n:' + f ? 'selected' : ''}>Leito ${p2(f)} · novo paciente</option>`).join('')}</optgroup>` : ''}</select>`}<p class="sm">${esc(got)}</p><p class="sm mut">Ganhos ${esc(x.bal.g)} · Perdas ${esc(x.bal.p)}${x.calc ? ' · PAM calculada da PA' : ''}${x.bal.hgt ? ' · HGT ' + esc(x.bal.hgt) : ''}${x.leito ? ' · Leito no PDF: ' + esc(x.leito) : ''}</p>${rep.length ? `<p class="warn">Troca o que já estava no dia: ${esc(rep.join('; '))}</p>` : ''}${w.map(t => `<p class="warn">${esc(t)}</p>`).join('')}</div>`;
    }).join('')
    + `<div class="acts" style="margin-top:14px">${bal.list.length ? `<button class="pri" data-a="balgo" id="balgo" ${!n || (bad && !bal.ok) ? 'disabled' : ''}>Salvar ${n || ''} em ${esc(H().nome)}</button>` : ''}<button data-a="bal">Escolher outros</button><button data-a="x">Cancelar</button></div>`);
}
function balKeep() { const y = $('#dlg').scrollTop; balPrev(); $('#dlg').scrollTop = y; }
function balSave() {
  const sel = bal.list.filter(x => x.on && x.to && !x.block), undo = [];
  if (sel.some((x, i) => sel.findIndex(y => y.to === x.to && (y.dia === x.dia || x.to.startsWith('n:'))) !== i)) return toast('Há dois balanços marcados para o mesmo leito. Deixe só um.');
  if (sel.some(x => x.to.startsWith('n:') ? !freeBeds().includes(+x.to.slice(2)) : !bed(x.to))) { bal.list.forEach(x => { x.to = null; }); balPrev(); return toast('Um leito mudou em outro aparelho. Confira de novo.'); }
  for (const x of sel) {
    let id = x.to; const ch = Balanco.changes(x);
    if (id.startsWith('n:')) { id = newStay([['h', hosp], ['n', +id.slice(2)], ['ini', x.ini], ['idade', x.idade]]); undo.push(() => release(id)); }
    else { const D = dayOf(bed(id), x.dia), d = Dados.dayId(id, x.dia), old = ch.map(([p]) => { const [a, k] = p.split('.'); return [p, (D[a] || {})[k] ?? '']; }); undo.push(() => edit(d, old)); }
    edit(dayDoc(id, x.dia), ch);
  }
  $('#dlg').close();
  toast(plural(sel.length, 'balanço salvo', 'balanços salvos') + ' em ' + H().nome + '.', () => undo.forEach(f => f()));
}

/* ---------- janelas e avisos ---------- */
function dlg(h) { const d = $('#dlg'); d.innerHTML = h; if (!d.open) d.showModal(); d.scrollTop = 0; }
let tt;
function toast(m, undo, label) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(m)}</span>` + (undo ? `<button>${label || 'Desfazer'}</button>` : '<span></span>'); t.hidden = false;
  if (undo) t.querySelector('button').onclick = () => { t.hidden = true; undo(); draw(); };
  // Dentro de uma janela aberta, o aviso precisa estar nela para aparecer por cima.
  ($('#dlg').open ? $('#dlg') : document.body).appendChild(t);
  clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; t.innerHTML = ''; }, undo ? 10000 : 4500);
}
$('#dlg').addEventListener('close', () => { document.body.appendChild($('#toast')); $('#dlg').innerHTML = ''; imp = null; bal = null; });

function add(kind, t) {
  t = t.trim(); if (!t) return;
  const i = Dados.uid(), now = Date.now();
  if (kind === 'p') edit(cur, [['pend.' + i + '.t', t], ['pend.' + i + '.day', day], ['pend.' + i + '.o', now], ['pend.' + i + '.done', '']]);
  else if (kind === 'm') edit(dayDoc(cur, day), [['metas.' + i + '.t', t], ['metas.' + i + '.o', now], ['metas.' + i + '.done', '']]);
  else edit(cur, [[kind + '.' + i + '.n', t], [kind + '.' + i + '.d', day]]);
}
function cfgDlg() {
  const l = hosps(true), n = pending();
  dlg(`<h2>Ajustes</h2><h3 style="margin-top:4px">Hospitais</h3>${l.map(([i, h]) => `<div class="hr"><label>${h.arq ? 'Arquivado' : 'Nome'}<input data-h="${esc(i)}" data-hk="nome" maxlength="30" value="${esc(h.nome)}" autocomplete="off"></label><label>Leitos<input data-h="${esc(i)}" data-hk="beds" inputmode="numeric" maxlength="2" value="${esc(h.beds)}"></label><button data-a="arq" data-v="${esc(i)}">${h.arq ? 'Reativar' : 'Arquivar'}</button></div>`).join('')}
<form data-k="hosp" class="hr" style="border:0"><label>Novo hospital<input id="nh" maxlength="30" autocomplete="off"></label><label>Leitos<input id="nb" inputmode="numeric" maxlength="2" value="10"></label><button class="pri">Criar</button></form>
<h3>Dia de uso</h3><p class="sm mut">O dia em que o ATB ou dispositivo começa conta como:</p><div class="seg"><button data-a="d0" data-v="" aria-pressed="${!d0()}">D1</button><button data-a="d0" data-v="1" aria-pressed="${d0()}">D0</button></div>
<h3>Conta</h3><p class="sm">${esc(conta.email)}<br><span class="mut">${esc($('#sync').textContent)}${n ? ` (${plural(n, 'registro', 'registros')} para enviar)` : ''}</span></p><p class="sm mut">Use só leito e iniciais, também nos campos de texto. Os dados são criptografados neste aparelho antes de irem para a nuvem.</p>
<div class="acts"><button data-a="sync">Sincronizar agora</button><button class="bad" data-a="logout">Sair da conta</button><button class="pri" data-a="x">Fechar</button></div><p class="sm mut" style="margin:14px 0 0">Versão ${APP_VERSION}</p>`);
}
const hospName = (nome, except) => { nome = nome.trim(); if (!norm(nome)) { toast('Dê um nome ao hospital.'); return null; } if (hosps(true).some(([i, h]) => i !== except && norm(h.nome) === norm(nome))) { toast('Já existe um hospital com esse nome.'); return null; } return nome; };
const bedsN = v => Math.min(99, Math.max(1, parseInt(v, 10) || 10));

const A = {
  tab: e => { tab = e.v; scrollTo(0, 0); $('#list').scrollTop = 0; }, open: e => { openBed(e.k); }, back: () => { cur = null; go(); shown = ''; draw(); scrollTo(0, 0); },
  nb: e => { const o = occ().map(x => x[0]), i = o.indexOf(cur) + +e.v, d = day; openBed(o[(i + o.length) % o.length]); day = d; },
  day: e => { const d = shift(day, +e.v); if (d <= today() && !Dados.oldDay(d, today())) day = d; },
  jump: e => { $('#s-' + e.v).scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); return 1; },
  adm: e => { dlg(`<h2>Admitir no leito ${p2(e.n)} <small>${esc(H().nome)}</small></h2><form data-k="adm" data-n="${+e.n}"><div class="id"><label>Iniciais (sem nome)<input id="a-ini" maxlength="6" autocapitalize="characters" autocorrect="off" autocomplete="off"></label><label>Idade<input id="a-id" inputmode="numeric" maxlength="3" autocomplete="off"></label></div><div class="acts"><button class="pri">Admitir em ${esc(H().nome)}</button><button type="button" data-a="x">Cancelar</button></div></form>`); $('#a-ini').focus(); return 1; },
  pri: e => up('pri', bed(cur).pri == e.v ? '' : e.v),
  seg: e => { const [x, y] = e.p.split('.'), v = (dayOf(bed(cur), day)[x] || {})[y]; upDay(e.p, v === e.v ? '' : e.v); },
  ck: e => { const s = ['', 'ok', 'rev', 'na'], c = (dayOf(bed(cur), day).ck || {})[e.v] || ''; upDay('ck.' + e.v, s[(s.indexOf(c) + 1) % 4]); },
  ckall: () => { const c = dayOf(bed(cur), day).ck || {}, ks = CK.map(x => x[0]).filter(k => !c[k]), id = dayDoc(cur, day); edit(id, ks.map(k => ['ck.' + k, 'ok'])); toast('Checklist completo.', () => edit(id, ks.map(k => ['ck.' + k, '']))); },
  tick: e => { const [id, p, get] = place(e), was = get().done; edit(id, [[p + 'done', was ? '' : cur === e.k ? day : today()]]); if (!was) toast('Concluída.', () => edit(id, [[p + 'done', '']])); },
  rmp: e => { const [id, p] = place(e); edit(id, [[p + 'x', 1]]); toast('Removida.', () => edit(id, [[p + 'x', '']])); },
  rmd: e => { const k = cur, p = e.m + '.' + e.i + '.x', n = bed(k)[e.m][e.i].n; edit(k, [[p, 1]]); toast(n + ' removido.', () => edit(k, [[p, '']])); },
  add: e => add(e.m, e.t),
  bic: e => { const p = 'bic.' + e.v + '.'; edit(dayDoc(cur, day), [[p + 'on', 1], [p + 'x', ''], [p + 'r', '']]); draw(); $('#i-bic_' + e.v + '_r')?.focus({ preventScroll: true }); return 1; },
  bicx: e => { const id = dayDoc(cur, day), p = 'bic.' + e.v + '.x'; edit(id, [[p, 1]]); toast(BIC.find(m => m.k === e.v).n + ' removida.', () => edit(id, [[p, '']])); },
  bicrep: e => edit(dayDoc(cur, day), Regras.bics(bed(cur), e.v).flatMap(([m, x]) => [['bic.' + m.k + '.on', 1], ['bic.' + m.k + '.x', ''], ['bic.' + m.k + '.r', x.r || '']])),
  rep: e => Regras.metas(bed(cur), e.v).forEach(([, x]) => add('m', x.t)),
  sgn: () => { const v = (dayOf(bed(cur), day).ct || {}).bh || ''; upDay('ct.bh', v[0] === '-' ? v.slice(1) : '-' + v); },
  copy: () => copy(Regras.text(bed(cur), day, d0())), copyall: () => copy(occ().map(([, b]) => Regras.text(b, today(), d0())).join('\n\n')),
  move: () => dlg(`<h2>Mudar de leito <small>${esc(H().nome)}</small></h2><p>Do leito ${p2(bed(cur).n)} para:</p><div class="free">${freeBeds().map(i => `<button data-a="moveto" data-n="${i}">${p2(i)}</button>`).join('') || 'Nenhum leito vago.'}</div><div class="acts" style="margin-top:16px"><button data-a="x">Cancelar</button></div>`),
  moveto: e => { const k = cur, o = bed(k).n; edit(k, [['n', +e.n]]); $('#dlg').close(); toast(`Leito ${p2(o)} → ${p2(+e.n)}.`, () => edit(k, [['n', o]])); },
  out: () => dlg(`<h2>Liberar o leito ${p2(bed(cur).n)}? <small>${esc(H().nome)}</small></h2><p>Os dados de ${esc(bed(cur).ini || '?')} serão apagados deste aparelho, da nuvem e do outro aparelho. Você terá 10 segundos para desfazer.</p><div class="acts"><button class="pri" data-a="outok">Liberar e apagar</button><button data-a="x">Cancelar</button></div>`),
  outok: () => { const n = bed(cur).n, back = release(cur); cur = null; go(); $('#dlg').close(); toast(`Leito ${p2(n)} de ${H().nome} liberado.`, back); },
  imp: () => { impDlg(); return 1; },
  read: () => { imp = Importa.parse($('#src').value, today()); $('#src').value = ''; preview(); return 1; },
  impsw: e => { setHosp(e.v); cur = null; go(); preview(); }, impok: () => saveImp(),
  bal: () => { balDlg(); return 1; }, balgo: () => balSave(),
  balsw: e => { setHosp(e.v); cur = null; go(); bal.list.forEach(x => { x.to = null; }); bal.ok = false; balPrev(); },
  cfg: () => { cfgDlg(); return 1; },
  d0: e => { edit('config', [['d0', e.v]]); cfgDlg(); },
  arq: e => { const h = cfg().hosp[e.v]; if (!h.arq) { const n = occ(e.v).length; if (n) return toast(`${h.nome} tem ${plural(n, 'leito ocupado', 'leitos ocupados')}. Libere antes de arquivar.`), 1; if (hosps().length < 2) return toast('Este é o único hospital ativo. Crie outro antes.'), 1; } edit('config', [['hosp.' + e.v + '.arq', h.arq ? '' : 1]]); draw(); cfgDlg(); },
  sync: () => { syncNow().then(() => { if ($('#dlg [data-a=sync]')) cfgDlg(); }); return 1; },
  relogin: () => { if (client.session()) gatePhrase(true); else gateLogin(true); return 1; },
  gback: () => { boot(); return 1; }, reset: () => { gateReset(); return 1; }, resetno: () => { gatePhrase(); return 1; }, gout: () => { wipe().then(() => gateLogin()); return 1; },
  logout: () => { logout(); return 1; }, logoutok: () => { wipe().then(() => { $('#dlg').close(); gateLogin(); }); return 1; },
  upd: () => { if (swWaiting) { wantReload = true; swWaiting.postMessage('skipWaiting'); setTimeout(() => location.reload(), 3000); } return 1; },
  x: () => $('#dlg').close()
};
document.addEventListener('pointerdown', () => { pd = true; }, true);
for (const v of ['pointerup', 'pointercancel']) document.addEventListener(v, () => setTimeout(() => { pd = false; }, 60), true);
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el) return;
  pd = false; const a = document.activeElement;
  if (a && a !== el && !$('#dlg').contains(el) && /INPUT|TEXTAREA/.test(a.tagName)) a.blur();
  if (!A[el.dataset.a]({ ...el.dataset }, el)) draw();
});
document.addEventListener('submit', e => {
  e.preventDefault(); const f = e.target, k = f.dataset.k;
  if (k === 'gate') return;
  if (k === 'hosp') {
    const nome = hospName($('#nh').value); if (!nome) return;
    const p = 'hosp.h' + Dados.uid() + '.';
    edit('config', [[p + 'nome', nome], [p + 'beds', bedsN($('#nb').value)], [p + 'o', Date.now()]]); draw(); cfgDlg(); toast(nome + ' criado.'); return;
  }
  if (k === 'adm') {
    const n = +f.dataset.n; if (occ().some(([, b]) => b.n === n)) return toast('Este leito acabou de ser ocupado.');
    const id = newStay([['h', hosp], ['n', n], ['ini', ini($('#a-ini').value)], ['idade', $('#a-id').value.replace(/\D/g, '')]]); $('#dlg').close(); day = today(); openBed(id); return;
  }
  const i = f.querySelector('input'); add(k, i.value);
  const id = i.id; i.value = ''; i.blur(); cache = {}; draw(); if (id === 'n-p' || id === 'n-m') $('#' + id)?.focus({ preventScroll: true });
});
const ini = v => v.toUpperCase().replace(/[^\p{L}]/gu, '').slice(0, 6);
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'imok') { $('#impgo').disabled = !t.checked; return; }
  if (!cur || !bed(cur) || $('#dlg').contains(t)) return;
  if (t.dataset.f) up(t.dataset.f, t.dataset.f === 'ini' ? ini(t.value) : t.dataset.f === 'idade' ? t.value.replace(/\D/g, '') : t.dataset.f === 'peso' ? Regras.fix('peso', t.value) : t.value);
  else if (t.dataset.dt) up(t.dataset.dt + '.d', t.value);
  else if (t.dataset.d) {
    const p = t.dataset.d; let v = t.tagName === 'TEXTAREA' ? t.value : Regras.fix(p, t.value);
    if (p === 'ct.bh') { const old = (dayOf(bed(cur), day).ct || {}).bh || ''; if (v[0] !== '-' && old[0] === '-') v = '-' + v; $('[data-a=sgn]').textContent = v[0] === '-' ? '−' : '+'; }
    upDay(p, v);
    const b = bed(cur), D = dayOf(b, day);
    if (p.startsWith('lab.')) { const s = document.querySelector(`[data-tr="${p.slice(4)}"]`); if (s) s.textContent = Regras.trend(b, day, p.slice(4)); }
    const m = p.match(/^ct\.(pam|fc|sp|fr|tp)[xn]$/);
    if (m) { const pk = prevDays(b, day).find(d => dayOf(b, d).ct); document.querySelector(`[data-mm=${m[1]}]`).innerHTML = mmNote(m[1], D.ct || {}, pk && dayOf(b, pk).ct); }
  }
});
// Doses calculadas a cada tecla, sem redesenhar o campo em uso.
document.addEventListener('input', e => {
  const t = e.target;
  if (!cur || (t.dataset.f !== 'peso' && !(t.dataset.d || '').startsWith('bic.'))) return;
  const b = bed(cur); $('#kgw').innerHTML = kgNote(b);
  for (const [m, x] of Regras.bics(b, day)) { const el = document.querySelector(`[data-bic=${m.k}]`); if (el) el.innerHTML = bicNote(b, m, x); }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'hosp') { setHosp(t.value); cur = null; go(); t.blur(); draw(); scrollTo(0, 0); }
  else if (t.dataset.hk === 'nome') { const n = hospName(t.value, t.dataset.h); if (n) edit('config', [['hosp.' + t.dataset.h + '.nome', n]]); else t.value = cfg().hosp[t.dataset.h].nome; draw(); }
  else if (t.dataset.hk === 'beds') { t.value = bedsN(t.value); edit('config', [['hosp.' + t.dataset.h + '.beds', +t.value]]); draw(); }
  else if (t.id === 'balf') { if (t.files.length) balRead([...t.files]); }
  else if (t.id === 'balok') { bal.ok = t.checked; balKeep(); }
  else if (t.dataset.bc) { bal.list[t.dataset.bc].on = t.checked; balKeep(); }
  else if (t.dataset.bs) { const x = bal.list[t.dataset.bs]; x.to = t.value; x.on = !!t.value; balKeep(); }
  // Na prévia, dois blocos do mesmo leito: marcar um desmarca o outro.
  else if (t.id.startsWith('im') && t.dataset.n && t.checked) document.querySelectorAll(`#prev input[data-n="${t.dataset.n}"]`).forEach(x => { if (x !== t) x.checked = false; });
});
document.addEventListener('focusout', () => setTimeout(draw, 250));
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input[data-d]')) { e.preventDefault(); const a = [...document.querySelectorAll('input[data-d]')]; a[a.indexOf(e.target) + 1]?.focus(); } });
addEventListener('hashchange', () => { const h = location.hash.slice(1); cur = bed(h) ? h : null; shown = ''; draw(); });
function roll() { const t = today(); if (t !== lastToday) { if (day === lastToday || Dados.oldDay(day, t)) day = t; lastToday = t; tidy(); draw(); } }

/* ---------- entrada: login e frase-senha (o mesmo jeito dos outros apps) ---------- */
const netMsg = x => x && x.code === 'offline' ? 'Sem internet. Conecte-se e tente de novo.' : x && (x.ecode === '42P01' || x.ecode === 'PGRST205') ? 'A tabela do Round UTI ainda não existe no Supabase. Rode o arquivo supabase.sql primeiro.' : (x && x.message) || 'Erro desconhecido';
let lastPassword = null;
function gate(html, onsubmit) {
  $('#app').hidden = true; if ($('#dlg').open) $('#dlg').close();
  const g = $('#gate'); g.hidden = false; g.innerHTML = `<form data-k="gate" novalidate>${html}</form>`; scrollTo(0, 0);
  const f = g.firstChild, go = f.querySelector('.pri'), er = f.querySelector('.err');
  f.onsubmit = async e => {
    e.preventDefault(); if (go.disabled) return;
    const label = go.textContent; er.textContent = ''; go.disabled = true; go.textContent = 'Verificando…';
    let m; try { m = await onsubmit(); } catch (x) { m = netMsg(x); }
    if (go.isConnected) { go.disabled = false; go.textContent = label; er.textContent = m || ''; }
  };
}
const brand = '<img src="icons/icon-192.png" alt="">';
function gateLogin(back) {
  gate(`${brand}<h1>Round UTI</h1><label>E-mail<input type="email" id="aEmail" autocomplete="username" value="${back && conta ? esc(conta.email) : ''}"></label><label>Senha<input type="password" id="aPass" autocomplete="current-password"></label><p class="err" role="alert"></p><button class="pri">Entrar</button>${back ? '<button type="button" class="txt" data-a="gback">Voltar sem entrar</button>' : ''}`, async () => {
    const email = $('#aEmail').value.trim(), pw = $('#aPass').value;
    if (!email || !pw) return 'Preencha e-mail e senha.';
    const s = await client.signIn(email, pw);
    if (conta && conta.uid !== s.user.id) { await clearLocal(); }
    conta = { uid: s.user.id, email: s.user.email }; lsSet(CONTA_KEY, conta); lastPassword = pw;
    const k = await disk.key(conta.uid).catch(() => null);
    if (k && k.key) { ck = { uid: conta.uid, ...k }; start(); } else await gatePhrase();
  });
}
// Descobre se a frase-senha já existe na nuvem e pede para criar ou digitar.
async function gatePhrase(back) {
  let row;
  const again = m => gate(`${brand}<h2>Frase-senha</h2><p>${esc(m)}</p><p class="err" role="alert"></p><button class="pri">Tentar de novo</button><button type="button" class="txt" data-a="${back ? 'gback">Voltar' : 'gout">Sair da conta'}</button>`, () => gatePhrase(back));
  if (!client.session()) return gateLogin(back);
  try { row = (await client.rows(['config']))[0]; } catch (x) { if (x.code === 'auth') return gateLogin(back); again(netMsg(x)); return; }
  const show = '<label class="chk"><input type="checkbox" id="phShow"><span>Mostrar</span></label>', leave = `<button type="button" class="txt" data-a="${back ? 'gback">Voltar' : 'gout">Sair da conta'}</button>`;
  const done = async (key, kdf) => { ck = { uid: conta.uid, key, kdf }; lastPassword = null; await disk.setKey(conta.uid, { key, kdf }); start(); };
  if (row) gate(`${brand}<h2>Digite sua frase-senha</h2><p>A mesma que você criou para o Round UTI no primeiro aparelho.</p><label>Frase-senha<input type="password" id="phA" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>${show}<p class="err" role="alert"></p><button class="pri">Desbloquear</button><button type="button" class="txt" data-a="reset">Esqueci a frase-senha</button>${leave}`, async () => {
    const a = $('#phA').value; if (!a) return 'Digite a frase-senha.';
    const key = await Sync.deriveKey(a, row.enc.kdf);
    try { await Sync.open(key, row.enc, conta.uid, 'config'); } catch (x) { return x.code === 'bad-phrase' ? 'Frase-senha incorreta.' : x.message; }
    await done(key, row.enc.kdf);
  });
  else gate(`${brand}<h2>Criar frase-senha</h2><p>Ela criptografa os dados dos leitos antes de irem para a nuvem. Você digita uma vez em cada aparelho. Use uma diferente da senha de login.</p><p><b>Se você esquecer, não há como recuperar</b> o que está na nuvem. Anote em um lugar seguro.</p><label>Frase-senha<input type="password" id="phA" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label><label>Repita a frase-senha<input type="password" id="phB" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label>${show}<label class="chk"><input type="checkbox" id="phOk"><span>Entendi: se eu esquecer, não há como recuperar.</span></label><p class="err" role="alert"></p><button class="pri">Criar e continuar</button>${leave}`, async () => {
    const a = $('#phA').value, p = Sync.phraseProblem(a, lastPassword);
    if (p) return p;
    if (a !== $('#phB').value) return 'As duas frases não são iguais.';
    if (!$('#phOk').checked) return 'Marque a caixa confirmando que entendeu.';
    const kdf = Sync.newKdf(), key = await Sync.deriveKey(a, kdf), f = docs.has('config') ? docs.get('config').f : {};
    // Hora 1: qualquer mudança feita depois em Ajustes vale mais que este começo.
    for (const [k, v] of [['nome', 'HRCFVH'], ['beds', 20], ['o', 1]]) if (!f['hosp.h1.' + k]) f['hosp.h1.' + k] = [v, 1];
    const made = await client.insert([{ id: 'config', pai: null, dia: null, enc: await Sync.seal(key, kdf, f, conta.uid, 'config') }]);
    if (!made.has('config')) { await gatePhrase(back); return; } // o outro aparelho criou primeiro
    put({ id: 'config', pai: null, dia: null, f, rev: 1, dirty: false, del: false });
    await done(key, kdf);
  });
  $('#phShow').onchange = e => document.querySelectorAll('#phA,#phB').forEach(i => { i.type = e.target.checked ? 'text' : 'password'; });
}
function gateReset() {
  gate(`${brand}<h2>Recomeçar do zero?</h2><p>Sem a frase-senha, os dados da nuvem não abrem. Você pode apagar <b>todos os leitos e hospitais do Round UTI</b>, neste aparelho e na nuvem, e criar outra frase-senha. Os outros apps não mudam.</p><label>Para confirmar, escreva APAGAR<input id="rs" autocomplete="off" autocapitalize="characters" autocorrect="off"></label><p class="err" role="alert"></p><button class="pri">Apagar tudo e recomeçar</button><button type="button" class="txt" data-a="resetno">Voltar</button>`, async () => {
    if ($('#rs').value.trim().toUpperCase() !== 'APAGAR') return 'Escreva APAGAR para confirmar.';
    await client.wipe(); await clearLocal(true); await gatePhrase();
  });
}
/* ---------- sair ---------- */
async function clearLocal(keepAccount) {
  ck = null; clearTimeout(soonT); clearTimeout(retryT); if (running) await running.catch(() => {});
  docs.clear(); views = {}; cur = null; hosp = null; shown = ''; cache = {}; imp = null; syncAt = 0; purged = ''; again = false;
  $('#right').innerHTML = ''; $('#list').innerHTML = ''; $('#sum').innerHTML = ''; $('#hosp').innerHTML = ''; $('#hosp').dataset.h = '';
  const t = $('#toast'); t.hidden = true; t.innerHTML = '';
  await writing; await disk.wipe(); lsSet(HOSP_KEY, null);
  if (!keepAccount) { conta = null; lsSet(CONTA_KEY, null); }
}
async function wipe() { history.replaceState(null, '', location.pathname); await clearLocal(); client.signOut(); st = { s: 'idle', msg: '' }; }
async function logout() {
  const show = n => dlg(`<h2>Sair da conta?</h2><p>Os leitos, a chave e o login serão apagados <b>deste aparelho</b>. Na nuvem eles continuam, e voltam quando você entrar de novo com a frase-senha.</p>${n ? `<p class="warn"><b>${plural(n, 'registro ainda não foi enviado', 'registros ainda não foram enviados')}.</b> Se sair agora, essas mudanças se perdem.</p>` : ''}<div class="acts"><button class="${n ? 'bad' : 'pri'}" data-a="logoutok">${n ? 'Sair mesmo assim' : 'Sair e apagar daqui'}</button><button data-a="x">Cancelar</button></div>`);
  if (pending()) { dlg('<h2>Sair da conta?</h2><p>Enviando as últimas mudanças…</p>'); await syncNow(); if (pending() && client.session() && navigator.onLine) await syncNow(); if (!$('#dlg').open) return; }
  show(pending());
}

/* ---------- início ---------- */
function start() {
  $('#gate').hidden = true; $('#gate').innerHTML = ''; $('#app').hidden = false;
  tidy(); setSt(client.session() ? 'idle' : 'auth');
  const h = location.hash.slice(1); if (h && bed(h)) cur = h;
  draw(); syncNow();
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {}); } catch (e) { /* opcional */ }
}
async function boot() {
  if (!conta) return gateLogin();
  if (!docs.size) for (const d of await disk.all().catch(() => [])) docs.set(d.id, d);
  const k = await disk.key(conta.uid).catch(() => null);
  if (k && k.key) ck = { uid: conta.uid, ...k };
  if (docs.has('config') && [...docs.values()].length) { start(); if (!ck) setSt('phrase'); } else if (ck) start(); else gatePhrase();
}
addEventListener('online', () => syncNow()); addEventListener('offline', () => setSt('offline')); addEventListener('focus', () => syncNow());
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (pending()) syncNow(); } else { roll(); syncNow(); } });
setInterval(() => { if (!document.hidden) { roll(); syncNow(); } }, 20000);

let wantReload = false;
if ('serviceWorker' in navigator && window.isSecureContext && /^https?:$/.test(location.protocol)) {
  const show = w => { swWaiting = w; status(); };
  navigator.serviceWorker.register('./sw.js').then(reg => {
    if (reg.waiting && navigator.serviceWorker.controller) show(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) show(w); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (wantReload) { wantReload = false; location.reload(); } });
}
boot();
}
