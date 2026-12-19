# Tarefas: Pacote NPM Genérico Unificado (`@marcosribeirojesus/sdd-harness`)

- [x] T001 Escrever artefatos SDD (`spec.md`, `plan.md`, `tasks.md`, `matriz.md`) em `specs/sdd-harness-npm/`
- [x] T002 Escrever testes vermelhos de `github-auth`, `workspaces` multi-repositório e rotas da `harness-ui` (`apps/harness-ui/test/`)
- [x] T003 Implementar `github-auth.js`, `workspaces.js`, múltiplas raízes no `GerenciadorTerminais`, rotas em `servidor.js` e UI multi-repo/GitHub em `apps/harness-ui/public/`
- [x] T004 Escrever testes de empacotamento, CLI unificada e neutralidade sem referências da pós (`packages/sdd-harness/test/` e `harness/testes/test_pacote_npm.py`)
- [x] T005 Construir `packages/sdd-harness/` (`@marcosribeirojesus/sdd-harness` v`0.8.0`), `scripts/build-dist.js`, `bin/sdd-harness.js` e `harness/modelos/publish-npm.yml`
- [ ] T006 Registrar D-080 na memória compartilhada, subir `harness/VERSAO.md` para `0.8.0`, validar todas as suítes + `npm pack` smoke test e publicar no `npmjs.com` (pendente: publicação aguarda a confirmação do dono; `npm pack` ainda não rodado)
- [x] T007 Conexão de agentes no primeiro acesso: catálogo, armazenamento 0600, rotas, login pelo terminal e interface (RF-006; `apps/harness-ui/test/agentes.test.js`)
- [x] T008 Build público sem assinatura nem `D-0xx`: `agentes.json` genérico e guarda no `build-dist.js` (RNF-004; `test_pacote_npm.py`)
