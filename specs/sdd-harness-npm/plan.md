# Plano: Pacote NPM Genérico Unificado (`@marcosribeirojesus/sdd-harness` v0.8.0)

- **Spec:** `specs/sdd-harness-npm/spec.md` · **Decisão do dono:** D-080 (2026-11-28)

## Arquitetura
```mermaid
flowchart TB
  CLI["CLI sdd-harness\n(up | ui | painel | bootstrap | estado | ...)"]
  CLI --> Painel["Servidor Painel de IA\n127.0.0.1:4317 (SQLite ~/.sdd-harness/painel-ia)"]
  CLI --> UI["Servidor Harness UI\n127.0.0.1:4318 (Abas PTY + GitHub + Workspaces)"]
  UI --> Auth["ConectorGitHub\n(gh CLI | OAuth Device Flow | PAT -> auth.json 0600)"]
  UI --> WS["GerenciadorWorkspaces\n(config.json + workspaces/<owner>/<repo> + bootstrap SDD)"]
  UI --> PTY["GerenciadorTerminais\n(raízes autorizadas por repo escolhido)"]
  Auth --> GH["GitHub REST / Device API"]
  WS --> Git["git clone seguro\n(http.extraHeader sem gravar token em .git/config)"]
```

## Componentes
1. **`apps/harness-ui/src/github-auth.js`:** autenticação GitHub (`gh auth token`, OAuth Device Flow e token local em `auth.json` `0o600`), consulta `/user` e `/user/repos`, nunca retornando o segredo para o navegador.
2. **`apps/harness-ui/src/workspaces.js`:** persistência de repositórios escolhidos em `<home>/config.json`, clonagem multi-repositório em `<home>/workspaces/<owner>/<repo>`, vínculo de pasta git local, troca de repositório ativo e `inicializarSddNoRepositorio(dir)` (cria `AGENTS.md`, `harness/estado.json`, `.specify/templates/` e `.githooks/` genéricos sem sobrescrever arquivos existentes).
3. **Evolução de `apps/harness-ui/src/gerenciador.js`, `servidor.js` e `public/*`:**
   - `GerenciadorTerminais` valida `cwd` contra `raizPadrao` **ou** qualquer caminho de repositório autorizado em `GerenciadorWorkspaces`.
   - Novas rotas autenticadas por `X-Harness-Token`: `GET /api/github/status`, `POST /api/github/conectar-gh`, `POST /api/github/token`, `POST /api/github/device/iniciar`, `POST /api/github/device/confirmar`, `DELETE /api/github/auth`, `GET /api/github/repos`, `GET /api/workspaces`, `POST /api/workspaces/incluir`, `POST /api/workspaces/local`, `POST /api/workspaces/ativar`, `POST /api/workspaces/bootstrap`, `DELETE /api/workspaces/:owner/:repo`.
   - Interface web atualizada com seletor de repositórios autorizados no topo, cards de repositórios escolhidos na tela inicial e modal completo de conexão GitHub + seleção múltipla de repositórios com busca em tempo real.
4. **`packages/sdd-harness/` (`@marcosribeirojesus/sdd-harness` v`0.8.0`):**
   - `package.json` público (`publishConfig.access = "public"`, `bin.sdd-harness`, dependências `@xterm/addon-fit`, `@xterm/xterm`, `node-pty`, `ws`).
   - `scripts/build-dist.js` (`prepack`): sincroniza `apps/harness-ui`, `apps/painel-ia`, scripts genéricos de `harness/` e templates SDD limpos para `packages/sdd-harness/dist/` e valida ausência de termos da pós.
   - `bin/sdd-harness.js`: orquestra `up` (sobe Painel de IA + Harness UI e abre o navegador), `ui`, `painel`, `relatorio`, `snapshot`, `bootstrap` e comandos Python do núcleo.
5. **Modelo de publicação OIDC (`harness/modelos/publish-npm.yml`):**
   - Usa exatamente os SHAs fixados do repositório (`actions/checkout` e `actions/setup-node`), `permissions` mínimas no topo (`contents: read`) e `id-token: write` restrito ao job `publish`, executando testes, verificação de pacote genérico e `npm publish --provenance --access public`.

## Modelo de ameaças (STRIDE resumido)
- ** Vazamento de token GitHub (Information Disclosure):** mitigado gravando `auth.json` com `0o600` fora de qualquer repositório, omitindo o token em todas as respostas JSON e usando cabeçalho temporário `http.https://github.com/.extraheader` no `git clone` em vez de URL `https://token@github.com`.
- **Command Injection / Path Traversal (Elevation of Privilege):** mitigado usando `execFile` sem shell, validando `owner` e `repo` por regex estrita (`^[A-Za-z0-9_.-]{1,100}$` sem `..`) e restringindo `cwd` dos terminais às raízes autorizadas.
- **CSRF / CSWSH local (Spoofing):** mantida exigência de `Host` local, `Origin` exata da porta e `X-Harness-Token` efêmero em toda rota `POST`/`PATCH`/`DELETE`.
- **Supply chain na publicação npm (Tampering):** modelo de workflow com Trusted Publishing OIDC + `--provenance` e SHAs fixados nas GitHub Actions.
