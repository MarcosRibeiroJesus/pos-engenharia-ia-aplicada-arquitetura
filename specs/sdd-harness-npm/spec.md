# Spec: Pacote NPM Genérico Unificado do Harness (`@marcosribeirojesus/sdd-harness`)

- **Projeto:** `sdd-harness-npm` · **Tipo:** pacote público de linha de comando e interface web local
- **Status:** aprovado pelo dono em 2026-11-28 (D-080, atualiza D-027)
- **Artigos da constituição que se aplicam:** I (SDD), II (testes primeiro), IV (segurança por padrão), V (custo consciente), VI (operação local previsível), VII (privacidade)

## Problema e objetivo
O harness SDD, a interface web de terminais (`harness-ui`) e o Painel de IA (`painel-ia`) nasceram acoplados a um único repositório local. O objetivo do pacote público `@marcosribeirojesus/sdd-harness` (`0.8.0` no `npmjs.com`) é permitir instalar e executar todo o ecossistema via `npm` (`npx @marcosribeirojesus/sdd-harness` ou `sdd-harness` após `npm i -g`) em qualquer máquina ou ambiente, conectando-se ao GitHub na interface web para escolher múltiplos repositórios e lembrando os repositórios já autorizados em todas as execuções seguintes.

## Histórias de usuário
- **H1 (Execução unificada via npm):** Como usuário em qualquer máquina, quero rodar `sdd-harness` para subir automaticamente a interface de terminais e o Painel de IA integrados, sem precisar clonar manualmente o repositório de origem do harness.
  - **Critério de aceite:** `sdd-harness` sobe o Painel de IA e a Harness UI em `127.0.0.1`, injeta a URL do Painel de IA na UI e encerra ambos com limpeza em `SIGINT`/`SIGTERM`.
- **H2 (Conexão com GitHub na página do harness):** Como usuário abrindo a página do harness, quero conectar minha conta do GitHub (via detecção do GitHub CLI `gh`, OAuth Device Flow ou Token de acesso restrito) sem expor credenciais em código ou URLs do git.
  - **Critério de aceite:** `GET /api/github/status` retorna `{ conectado, usuario, metodo }` sem jamais expor o token; a autenticação salva credenciais locais apenas em `~/.sdd-harness/auth.json` com permissão `0600`.
- **H3 (Escolha e inclusão de múltiplos projetos do GitHub):** Como usuário conectado ao GitHub, quero pesquisar e selecionar um ou mais repositórios da minha conta/organizações e incluí-los de uma vez no harness (clonando em `~/.sdd-harness/workspaces/<owner>/<repo>` se ainda não existirem localmente e podendo inicializar a estrutura SDD genérica).
  - **Critério de aceite:** `POST /api/workspaces/incluir` aceita lista de múltiplos `owner/repo`, valida nomes contra regex estrita, clona com cabeçalho HTTP de autorização (nunca embutindo token na URL remota do `.git/config`) e persiste a lista em `~/.sdd-harness/config.json`.
- **H4 (Persistência e seleção rápida ao reiniciar):** Como usuário que já incluiu projetos anteriormente, sempre que eu iniciar o harness novamente quero ver e alternar rapidamente entre os repositórios já autorizados/escolhidos, abrindo terminais PTY dedicados em qualquer um deles simultaneamente.
  - **Critério de aceite:** ao reiniciar o servidor sobre o mesmo `SDD_HARNESS_HOME`, `GET /api/bootstrap` restaura `workspaces.repositorios` e `workspaces.ativoId`; `POST /api/workspaces/ativar` troca o repositório ativo e `GerenciadorTerminais` aceita `cwd` em qualquer repositório autorizado, bloqueando diretórios externos.
- **H5 (Pacote 100% genérico e publicação pública segura):** Como mantenedor, quero garantir que o tarball publicado no `npmjs.com` não contenha nenhum dado privado nem referências específicas da pós-graduação, e contar com modelo de workflow OIDC (`--provenance`) para releases futuros.
  - **Critério de aceite:** teste automatizado inspeciona os arquivos empacotados (`npm pack --dry-run` / `dist`) e reprova qualquer referência específica da pós; `harness/modelos/publish-npm.yml` usa SHAs fixados e `id-token: write` restrito ao job.

## Requisitos funcionais
- **RF-001 (Binário CLI unificado `sdd-harness`):** suportar `up` (padrão: sobe Painel de IA + Harness UI), `ui`, `painel`, `relatorio`, `snapshot`, `bootstrap` (inicializa estrutura SDD genérica em qualquer repositório) e delegação aos comandos do núcleo (`estado`, `memoria`, `agente`, `infra`, `novo-projeto`, `sincronizar`).
- **RF-002 (Autenticação GitHub multi-método):** suportar (a) sessão ativa do `gh` CLI (`gh auth token`), (b) GitHub OAuth Device Flow (`POST /api/github/device/iniciar` e `POST /api/github/device/confirmar` quando `clientId` informado) e (c) Personal Access Token fine-grained (`POST /api/github/token`), além de desconexão (`DELETE /api/github/auth`).
- **RF-003 (Listagem e busca de repositórios GitHub):** `GET /api/github/repos` lista repositórios acessíveis pelo usuário autenticado com filtro de busca e indicação de quais já estão incluídos no harness.
- **RF-004 (Inclusão múltipla e vínculo local):** `POST /api/workspaces/incluir` inclui múltiplos repositórios do GitHub (clonando quando necessário) ou diretórios git locais existentes (`POST /api/workspaces/local`), com opção `inicializarSdd: true` para criar `AGENTS.md`, `harness/estado.json`, `.specify/templates/` e `.githooks/` sem sobrescrever arquivos já existentes.
- **RF-005 (Persistência e troca de repositório ativo):** persistir repositórios escolhidos e `ativoId` em `<SDD_HARNESS_HOME>/config.json`, permitindo alternar o repositório ativo (`POST /api/workspaces/ativar`) e remover da lista (`DELETE /api/workspaces/:owner/:repo`) sem apagar arquivos do usuário.

## Requisitos não funcionais
- **RNF-001 (Segurança de credenciais e anti-CSWSH/traversal, Art. IV):** bind em `127.0.0.1`, validação de `Host`, `Origin` e `X-Harness-Token` em todas as mutações; `auth.json` e `config.json` gravados com `0o600`; clonagem git via `git -c http.https://github.com/.extraheader=...` (zero token em `.git/config` ou linha de comando legível em URL); validação estrita de `owner/repo` (`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`).
- **RNF-002 (Neutralidade e privacidade do pacote, Art. VII e D-001):** nenhum arquivo empacotado em `packages/sdd-harness/` pode conter referências ao curso, disciplinas específicas ou projetos da pós.
- **RNF-003 (Testabilidade determinística, Art. II):** clientes HTTP do GitHub, `execFile` do `git`/`gh` e `ptyFactory` são injetáveis para testes 100% determinísticos offline.

## Adendo: conexão de agentes no primeiro acesso
- **RF-006 (Escolha dos agentes e forma de conexão):** no primeiro acesso, a interface pergunta quais agentes o usuário vai usar (Claude Code, Antigravity, GitHub Copilot) e, para cada um, a forma de conexão oferecida pelo catálogo: login pelo navegador no terminal do próprio agente, token de longa duração ou chave de API. Rotas: `GET /api/agentes`, `POST /api/agentes/selecao`, `POST /api/agentes/conexao`, `POST /api/agentes/login` e `DELETE /api/agentes/conexao/:agente`.
  - **Critério de aceite:** a chave nunca aparece em respostas da API; `agentes.json` é gravado com `0600`; o terminal do agente recebe a variável de ambiente só quando a forma usa chave; o login pelo terminal usa só o comando do catálogo.
- **RNF-004 (Pacote público sem assinatura nem identificadores internos):** o build remove a nota de conta do `agentes.json` e os identificadores `D-0xx` dos textos copiados, e reprova o build se aparecer `assinatura`, `Pro do dono` ou `plano Pro`. O teste `test_pacote_npm.py` confere o `dist/` (o que vai para o npm), não só a fonte.
- **Formas marcadas como não verificadas:** antes de usar a forma, a interface avisa para confirmar o procedimento na documentação oficial do agente (`verificado: false` no catálogo).

## Continuação
O núcleo completo do pacote (D-118) e o ciclo observável (D-119, D-120) têm spec própria: `specs/00-harness-nucleo-ciclo/spec.md`.
