# Round UTI

App web para o round de UTI por leito, com preenchimento por toques. HTML, CSS e JS puros, sem servidor, sem bibliotecas e sem build, no mesmo molde do minhas-financas e do diario-de-treinos.

**Este repositório é público: nunca coloque aqui dados de paciente, textos do Notas ou capturas de tela com dados reais.** Testes usam só dados fictícios.

## Arquivos

- `index.html`, `style.css`: página e visual.
- `app.js`: telas, dados no aparelho (IndexedDB) e login.
- `dados.js`: formato dos dados, junção campo a campo e limpeza de 10 dias.
- `regras.js`: checklist, listas de toque, setas de tendência, dia de ATB e texto do resumo.
  As drogas em bomba e suas diluições ficam na lista `BIC` de `regras.js`; as contas são conferidas em `tests/bic.test.js`.
- `balanco.js`: lê no aparelho o PDF de balanço hídrico de 24h (relatório do MV). O PDF não é guardado nem enviado. O balanço do dia D (07h às 06h) entra nos controles do dia D+1.
- `importa.js`: leitura do bloco do Notas.
- `sync.js`: cliente do Supabase, criptografia e motor de sincronização.
- `supabase.sql`: tabela, regras de acesso e limpeza automática. `supabase-teste.sql`: teste das regras, que desfaz tudo no fim.
- `sw.js`, `manifest.webmanifest`, `icons/`: app instalável e offline.
- `tests/`: rode `npm test` (Node 20 ou mais novo, sem instalar nada).

## Dados e segurança

- Usa o mesmo projeto Supabase e a mesma conta dos outros apps, numa tabela própria, `round_uti`. Não há tela de cadastro; os cadastros do projeto devem ficar desligados.
- Tudo é criptografado no aparelho (AES-256-GCM, chave derivada da frase-senha com PBKDF2-SHA256, 600 mil iterações). O banco só vê ids aleatórios, a data do registro e texto cifrado. **Esqueceu a frase-senha, não há como abrir os dados da nuvem.**
- RLS: cada conta só acessa as próprias linhas; sem login, nada. No código só existe a chave *publishable*, pública por natureza.
- Uma linha por internação e uma por dia de internação. A alta apaga a internação e todos os dias dela.
- Cada campo guarda a hora da mudança. Se os dois aparelhos mudam o mesmo leito, os campos se juntam; no mesmo campo, vale a mudança mais recente.
- Registros diários com mais de 10 dias são apagados pelo app e, todo dia, pelo próprio banco. Pendência aberta fica até ser concluída.
- Sair da conta apaga leitos, chave e login do aparelho.
- Nomes próprios na origem do github.io: `localStorage` `round-uti.*`, IndexedDB `round-uti` e caches `round-uti-*`.

## Publicar uma versão nova

Publicado pelo GitHub Pages (Settings → Pages → branch `main`, pasta raiz). A cada mudança, altere `VERSION` em `sw.js` e `APP_VERSION` em `app.js` (mesmo valor; um teste confere). O app mostra o aviso para atualizar.
