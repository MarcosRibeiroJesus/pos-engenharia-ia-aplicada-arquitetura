# Matriz Regra → Teste (`sdd-harness-npm`)

| Requisito / Regra | Teste que verifica |
|---|---|
| RF-001 Binário `sdd-harness` unificado (`up`, `bootstrap`, subcomandos) | `packages/sdd-harness/test/pacote.test.js` |
| RF-002 Autenticação GitHub (`gh`, OAuth Device Flow, Token) sem vazar segredo | `apps/harness-ui/test/github-workspaces.test.js` |
| RF-003 Listagem e filtro de repositórios do GitHub | `apps/harness-ui/test/github-workspaces.test.js` |
| RF-004 Inclusão de múltiplos repositórios com `git clone` seguro + `bootstrap` SDD | `apps/harness-ui/test/github-workspaces.test.js` |
| RF-005 Persistência em `config.json`, troca de repo ativo e abas PTY em múltiplos repos autorizados | `apps/harness-ui/test/github-workspaces.test.js` |
| RNF-001 Segurança (`Host`/`Origin`/`X-Harness-Token`, regex `owner/repo`, zero token em `.git/config`) | `apps/harness-ui/test/servidor.test.js`, `apps/harness-ui/test/github-workspaces.test.js` |
| RNF-002 Pacote 100% genérico sem referências à pós (D-001, D-080) | `packages/sdd-harness/test/pacote.test.js`, `harness/testes/test_pacote_npm.py` |
| Supply chain do modelo OIDC (`id-token: write` só no job e SHAs alinhados) | `harness/testes/test_workflows.py`, `harness/testes/test_pacote_npm.py` |
| RF-006 Escolha dos agentes e forma de conexão (chave nunca exposta, 0600, login só pelo catálogo) | `apps/harness-ui/test/agentes.test.js` |
| RNF-004 `dist/` publicado sem assinatura, `D-0xx` nem nota da conta | `harness/testes/test_pacote_npm.py` (`test_dist_publicado_sem_assinatura_nem_identificadores_internos`, `test_agentes_publicos_sem_nota_da_conta_do_dono`) e `packages/sdd-harness/scripts/build-dist.js` (guarda do build) |
