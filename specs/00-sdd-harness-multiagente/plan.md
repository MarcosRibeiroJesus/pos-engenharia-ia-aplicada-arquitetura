# Plano: harness multiagente com projeto ativo, memória `.harness/` e orquestração no navegador

- **Spec:** `specs/00-sdd-harness-multiagente/spec.md` (commit e022cb7) · **Status:** rascunho, aguardando aprovação do dono (D-033)
- **Base:** `specs/sdd-harness-npm/` (v0.8.0) · **Versão alvo:** `0.9.0` · **Decisões do dono aplicadas:** D-080 (pacote público genérico), D-081 (chat por `claude -p --resume`), D-082 (quatro adaptadores), D-083 (`.harness/` só nos projetos do pacote), D-084 (troca automática auditada), D-085 (commit da troca em `harness/<tarefa>`, sem push), D-086 (repositório novo privado por padrão), D-087 (só o Claude Code é principal na 0.9), D-088 (um agente de execução por vez por projeto)
- **Pendentes que o plano não decide:** MA-P6 (publicação no npm). MA-P3, MA-P7 e MA-P8 foram respondidas em 2026-12-11 (D-089 a D-091)
- **Sem AWS, sem Terraform, sem nuvem.** É um pacote Node.js local: CLI, servidor HTTP em `127.0.0.1` e interface estática. As seções AWS do template (Floci, Budgets, destroy, cloud comparativa) não se aplicam e estão marcadas assim.

## Verificação da constituição
| Artigo | Como o plano cumpre | Risco |
|---|---|---|
| I · SDD | Este plano vem da spec esclarecida; nada de código antes de `tasks.md` e do gate `sdd-analisar`. As fases F1..F8 viram tarefas com teste vermelho primeiro. | O projeto ainda não está em `harness/estado.json` neste worktree (ver "Pendências de harness"). |
| II · Decisões do dono | D-080..D-091 aplicadas sem reabrir; só MA-P6 (publicação) segue pendente e não afeta o plano. | Nenhum. |
| III · Testes primeiro | `node:test` em toda a suíte; teste de contrato único para os quatro adaptadores; motor do chat e CLIs por respostas gravadas (RNF-105); matriz requisito → teste em `matriz.md`. A F1 grava as saídas reais antes de escrever qualquer classificador. | Cota esgotada real é difícil de provocar: fixture sintética fica marcada `origem: "sintetica"` e aparece como lacuna no relatório (ADR-0002). |
| IV · Segurança por padrão | Herda RNF-001 (localhost, `Host`, `Origin`, `X-Harness-Token`); `execFile`/`spawn` sem shell, inclusive no Windows (ADR-0002); detector de segredos antes de qualquer escrita em `.harness/` (ADR-0004); sessão principal só leitura e sem rede (ADR-0001); comandos de teste só da lista confirmada pelo usuário (ADR-0005); repositório novo privado (D-086). | Permissões dos agentes de execução headless dependem de MA-P7. |
| V · Custo consciente | Custo de nuvem US$ 0: sem chave de API (D-081), o motor remove `ANTHROPIC_API_KEY` do ambiente do processo filho; no máximo 2 retentativas por chamada; nenhum laço do motor sem ação do usuário ou evento de tarefa (RNF-107). `teto_diario_usd` não se aplica. | Consumo do limite de uso do plano do usuário (estimativa por ação na seção "Custo"). |
| VI · Operável e replicável | Auditoria só de acréscimo; desvios do contrato visíveis na tela; README do pacote ganha os passos de `.harness/` (no máximo 5). Tags e state remoto não se aplicam (sem nuvem). | Nenhum. |
| VII · Lente da certificação | Componente Claude = sessão principal headless (chat, grill, revisão, quebra em tarefas, validação). Tarefas exercitadas por ADR. | Nenhum. |
| VIII · Proveniência e privacidade | Fatos com `fonte`, `data` e `certeza`; modelos, prompts e bloco de `CLAUDE.md`/`AGENTS.md` neutros, cobertos pela guarda do `build-dist.js` (que também proíbe a palavra "assinatura" e `D-0xx`); fixtures sintéticas, sem dado de conta. | Nenhum. |

## Arquitetura

### Visão geral
```mermaid
flowchart TB
  subgraph Navegador["Navegador (127.0.0.1:4318)"]
    T1[Tela Projeto]:::t
    T2[Tela Sessão principal]:::t
    T3[Tela Tarefas e agentes]:::t
    T4[Tela Memória e plano]:::t
  end
  Navegador -- "HTTP + X-Harness-Token" --> Rotas
  Navegador -- "WS /ws/eventos?token" --> Eventos

  subgraph Servidor["harness-ui (Node.js, base v0.8.0 + delta)"]
    Rotas[servidor.js: rotas do delta]
    Eventos[eventos.js: barramento]
    Projetos[projetos.js: fontes, novo, estado local]
    Sessao[sessao-principal.js: chat, grill, revisão, quebra, validação]
    Motor[[motor-chat: interface]]
    MotorCLI[motor-cli.js: claude -p]
    MotorGrav[motor-gravado.js]
    Exec[executor.js: um agente por projeto, worktree por tarefa]
    Troca[maquina-troca.js]
    Gate[gate-conclusao.js]
    Adapt[[adaptadores: interface comum]]
    A1[claude-code.js]
    A2[codex.js]
    A3[antigravity.js]
    A4[copilot.js]
    Store[harness-store: lock, atômico, segredos, contrato]
    Dom[memoria.js · plano.js · tarefas.js · auditoria.js · apontadores.js]
    Base[(base: workspaces.js, github-auth.js, agentes.js, gerenciador.js)]
  end

  Rotas --> Projetos & Sessao & Exec & Gate & Dom
  Projetos --> Base
  Sessao --> Motor
  Motor --> MotorCLI & MotorGrav
  Exec --> Adapt --> A1 & A2 & A3 & A4
  Exec --> Troca --> Dom
  Gate --> Motor
  Gate --> Dom
  Dom --> Store
  Exec & Troca & Dom --> Eventos

  CLI["sdd-harness tarefa | memoria | harness (bin do pacote)"] --> Dom
  Store --> Repo[(".harness/ no checkout principal\n(plano de controle, versionado)")]
  Exec --> WT[("worktree da tarefa\n<HOME>/projetos/<id>/worktrees/<tarefa>\nbranch harness/<tarefa>")]
  Projetos --> Local[("estado local\n<HOME>/projetos/<id>/ 0700\nsessao.json · agentes-estado.json · execucao.json · chat.jsonl")]
  classDef t fill:#223,stroke:#88a
```

### Componentes novos e alterados
Todos em `apps/harness-ui/src/` (copiados para o `dist/` pelo `build-dist.js`), salvo indicação. **Nenhuma dependência de runtime nova** (só `node:*`, `ws` e `node-pty` já existentes): o pacote é público e cada dependência a mais é superfície de supply chain.

| Componente | Novo/alterado | Responsabilidade | Reaproveita | ADR |
|---|---|---|---|---|
| `harness-store/lock.js` | novo | Lock `.harness/.lock` por criação exclusiva (`open 'wx'`), `{ pid, dono, criadoEm }`, tomada de lock abandonado (>120 s e pid inexistente) com evento `lock_tomado`, espera de até 10 s com recuo, erro `lock_ocupado` retentável | — | 0004 |
| `harness-store/atomico.js` | novo | Escrita em `.harness/tmp/` + `fsync` + `rename` no mesmo volume; retentativa curta de `rename` em `EPERM`/`EBUSY` (Windows, antivírus) | — | 0004 |
| `harness-store/segredos.js` | novo | Detector (RNF-101): padrões de chaves Anthropic, OpenAI, Google, tokens GitHub (clássico, fine-grained, OAuth), chaves de acesso AWS, PEM, e campos JSON nomeados com valor que não seja `env:` ou `cofre:` | — | 0004 |
| `harness-store/contrato.js` + `esquemas/*.json` | novo | Esquemas JSON do contrato (config, tarefa, revisão, aprovação, grill, troca, propostas do principal) e validador próprio de subconjunto de JSON Schema; parser do cabeçalho `chave: valor` dos fatos e das seções do handoff | — | 0004 |
| `harness-store/index.js` | novo | API única de escrita: `escrever(caminhoRelativo, conteudo)` = resolve dentro de `.harness/` → detector → valida contrato → lock → atômico. Leitura sem lock (o `rename` é atômico) | — | 0004 |
| `memoria.js` | novo | Fatos (`memory/<slug>.md`) e `INDEX.md` na mesma operação sob lock; `substitui` arquiva o antigo; proveniência obrigatória (RNF-108) | store | 0004 |
| `plano.js` | novo | `grill.md`, `revisao.json`, `aprovacao.json` com SHA-256 de `spec.md` e `plan.md`; `aprovacaoValida()` (H3.f); `etapas_puladas` | store | 0005 |
| `tarefas.js` | novo | Máquina de estados das tarefas (tabela da spec), `historico` só de acréscimo, `tasks/INDEX.md` derivado, autocorreção RF-125 a cada leitura, gate de início RF-115 | store, plano | 0005 |
| `auditoria.js` | novo | `auditoria/trocas.jsonl` só de acréscimo; leitura reduzida por `id` (última linha vence); desvio quando o arquivo tem menos linhas que no `HEAD` (`git show HEAD:...`) | store | 0003 |
| `apontadores.js` | novo | Bloco `<!-- sdd-harness:inicio -->…<!-- sdd-harness:fim -->` em `CLAUDE.md` e `AGENTS.md`; idempotente; conteúdo fora do bloco intacto byte a byte (inclusive fim de linha) | — | 0004 |
| `inicializar-harness.js` | novo | Cria a estrutura do contrato a partir de `modelos/harness/` (neutros) só por ação explícita (RF-104); aviso quando o remoto é público | store, apontadores | 0004 |
| `projetos.js` | novo | Fontes normalizadas (RF-101): API da base ou `gh repo list --json`; projeto novo (`git init`, `.harness/`, `gh repo create --private` por padrão, sem `--push`); estado local `0700/0600`; troca muda só `ativoId` | `workspaces.js`, `github-auth.js` | — |
| `motor-chat/interface.js`, `motor-cli.js`, `motor-gravado.js` | novo | `enviar({ sessionId?, mensagem, esquema? })`; implementação real com `claude -p`, fila serial por projeto, ambiente filtrado sem `ANTHROPIC_API_KEY`, ferramentas só de leitura | `perfis.js` (resolução do executável) | 0001 |
| `sessao-principal.js` | novo | Chat, contexto (RF-109), grill uma pergunta por vez (RF-110), geração do plano, revisão com checklist (RF-114), quebra em tarefas (RF-117); saída estruturada validada com até 2 retentativas guiadas pelo erro | motor, plano, tarefas | 0001 |
| `adaptadores/base.js` + `claude-code.js`, `codex.js`, `antigravity.js`, `copilot.js` | novo | Interface comum `disponivel`, `iniciar`, `retomar`, `parar`, `classificar`, `versao`; execução headless sem shell; transporte PTY como alternativa por adaptador | `agentes.js` (conexão), `perfis.js` | 0002 |
| `executor.js` | novo | Um agente de execução por projeto (D-088); cria o worktree `harness/<tarefa>`; inicia, acompanha e classifica; retentativas de `transitorio` (2, recuo crescente); entrega à máquina de troca | adaptadores, tarefas | 0002, 0006 |
| `maquina-troca.js` | novo | Passos `handoff → commit → marcar_indisponivel → iniciar_proximo → avisar`, idempotentes e retomáveis; seleção do próximo (RF-119); redirecionamento (RF-121) | auditoria, executor | 0003 |
| `gate-conclusao.js` | novo | Roda os testes por código no worktree no commit avaliado; avaliação dos critérios em sessão nova do principal; grava `validacao`; aprova ou reprova | motor, tarefas | 0005 |
| `eventos.js` | novo | Barramento interno; WebSocket `/ws/eventos` no mesmo servidor, com a mesma autenticação da base (token na query, `Host`, `Origin`) | `servidor.js` (upgrade) | — |
| `servidor.js` | alterado | Rotas do delta (seção "Contratos HTTP"), novo caminho de upgrade `/ws/eventos`, injeção dos novos componentes | base | — |
| `agentes.js` | alterado | Codex entra no catálogo (D-082) com as formas de conexão por login do CLI | base | 0002 |
| `perfis.js` | alterado | `resolverExecutavel()` que, no Windows, prefere `.exe` e, para shims `.cmd` do npm, executa `node <entrada.js>` sem shell | base | 0002 |
| `public/` | alterado | Quatro telas como visões de uma SPA sem recarregar (RF-127), com estados vazio, carregando e erro; JS e CSS locais (CSP da base) | `app.js`, `styles.css` | — |
| `modelos/harness/`, `prompts/*.md` | novo | Modelos de `.harness/`, do bloco e dos prompts embutidos (grill, revisão, quebra, validação, retomada), neutros | — | 0001 |
| `packages/sdd-harness/bin/sdd-harness.js` | alterado | Subcomandos `tarefa <id> <acao>`, `memoria fato`, `harness iniciar|validar`; localizam o plano de controle a partir de um worktree pelo `git rev-parse --git-common-dir` | — | 0005, 0006 |
| `packages/sdd-harness/scripts/build-dist.js` | alterado | Copia `modelos/` e `prompts/`; a guarda de termos e padrões cobre esses arquivos (RNF-104) | base | — |
| `packages/sdd-harness/scripts/gravar-cli.js` | novo, fora do `dist/` | Gravador de saídas reais dos CLIs (F1), com sanitização (e-mail, ids de conta e caminhos trocados por marcadores) | — | 0002 |

### Onde cada coisa vive (ADR-0006)
- **Plano de controle:** `.harness/` do checkout principal do projeto (o caminho registrado). Só o harness escreve ali, pela API do `harness-store`. O harness **não comita** no branch do usuário: a tela mostra "alterações em `.harness/` não comitadas" e oferece "comitar `.harness/`" como ação explícita.
- **Trabalho da tarefa:** worktree em `<SDD_HARNESS_HOME>/projetos/<id>/worktrees/<tarefa>`, branch `harness/<tarefa>` criado a partir do `HEAD` do usuário. O agente roda ali; o commit da troca (D-085) e o handoff da tarefa ficam nesse branch, sem push.
- **Mudança indevida:** antes de cada commit no worktree, alterações em `.harness/tasks/`, `.harness/auditoria/`, `.harness/plan/aprovacao.json` e `.harness/config.json` feitas pelo agente são descartadas e auditadas (`edicao_fora_da_api`); o estado oficial está no plano de controle.
- **Integração do branch `harness/<tarefa>` depois de `concluida` (D-090):** depois da validação, o harness faz push do branch `harness/<tarefa>` e abre um PR com `gh pr create` para o branch de origem, com o resumo da validação no corpo. Nunca faz merge. A troca automática continua sem push (D-085); o push só acontece aqui, depois de `concluida`.
- **Estado local:** `sessao.json` (`session_id`), `agentes-estado.json` (indisponibilidade), `execucao.json` (agente em execução, pid, intenção de troca em curso), `chat.jsonl` (histórico exibido na tela; fica fora do repositório, conforme D-091).

## Fluxos principais

### 1. Abrir projeto (H1)
```mermaid
sequenceDiagram
  participant U as Usuário
  participant S as Servidor
  participant P as projetos.js
  participant W as workspaces.js (base)
  U->>S: GET /api/projetos?fonte=github|local
  S->>P: listarFontes() (API da base ou gh repo list --json)
  P-->>U: [{ id, origem, caminho, remoto?, temHarness }]
  U->>S: POST /api/projetos/ativar { id }
  S->>W: ativar(id) (clone pelo fluxo da base se preciso)
  S->>P: carregarEstadoLocal(id) (sessao.json, agentes-estado.json)
  P-->>U: { ativo, temHarness, desvios[] }
  alt sem .harness/
    U->>S: POST /api/projetos/ativo/harness/inicializar (confirmação explícita)
  end
```
Projeto novo: valida o nome antes de qualquer comando → `git init` → inicializa `.harness/` → registra → opcional `gh repo create <nome> --private|--public --source <dir> --remote origin` (privado por padrão, D-086; **sem `--push`**). Falha remota mantém o projeto com `remoto: null`.

### 2. Contexto, grill, plano e aprovação (H3)
```mermaid
sequenceDiagram
  participant U as Usuário
  participant SP as sessao-principal
  participant M as motor (claude -p)
  participant PL as plano.js
  U->>SP: contexto (texto + caminhos dentro do repo) ou pular
  loop grill, uma pergunta por vez
    SP->>M: enviar({ sessionId, mensagem, esquema: pergunta })
    M-->>SP: { pergunta, porque, opcoes? } (validado; até 2 retentativas)
    SP-->>U: pergunta
    U->>SP: resposta | pular  → grill.md
  end
  SP->>M: gerar spec e plano → plan/spec.md, plan/plan.md
  SP->>M: revisar (sessão NOVA, checklist fixo, esquema) → revisao.json
  U->>PL: aprovar (ação explícita) → aprovacao.json { hashSpec, hashPlano, revisao, etapas_puladas }
```

### 3. Delegar tarefa (H5.b, H5.c)
Quebra pelo principal com esquema (RF-117) → validação de contrato → tarefas gravadas `pendente`. Comandos de teste fora da lista confirmada pedem confirmação do usuário (ADR-0005). Delegar define `responsavel`; iniciar exige aprovação válida (RF-115) e nenhum outro agente em execução no projeto (D-088). O executor cria o worktree, inicia o adaptador com o prompt de tarefa (bloco de regras + tarefa + critérios + `handoff.md` se houver) e passa a tarefa a `em_andamento`.

### 4. Cota esgotada → troca (H4.b, RF-118)
```mermaid
stateDiagram-v2
  [*] --> classificado: processo terminou, adaptador.classificar()
  classificado --> handoff: cota_esgotada
  classificado --> retentar: transitorio (até 2, recuo crescente)
  classificado --> parado: auth | desconhecido (para e avisa)
  handoff --> commit: handoff.md gravado no worktree
  commit --> marcar_indisponivel: commit com trailer Harness-Troca: <id>
  marcar_indisponivel --> iniciar_proximo: até disponivelEm ou +60 min
  iniciar_proximo --> avisar: próximo agente iniciado com retomar(handoff)
  iniciar_proximo --> parado_sem_agente: nenhum disponível → tarefa bloqueada
  avisar --> [*]: linha final resultado=trocado
  parado_sem_agente --> [*]: resultado=parado
```
Cada passo concluído acrescenta uma linha de progresso ao `trocas.jsonl` com o mesmo `id`; ao reabrir, o harness lê a última linha de cada troca sem resultado final e continua do passo seguinte (ADR-0003).

### 5. Validação → concluída (H5.e, RF-124)
Agente pede `sdd-harness tarefa T-001 enviar-validacao` → harness comita o worktree → `em_validacao` → gate roda cada comando de teste por `execFile` no worktree, no commit avaliado → se algum código ≠ 0, `reprovada` sem chamar o modelo → senão, sessão nova do principal avalia cada critério com esquema `{ criterios: [{ id, atendido, evidencia }] }` (até 2 retentativas) → todos `atendido: true` com evidência não vazia → grava `validacao` com `validador` = par `principal` vigente → `concluida`.

## Contratos HTTP do delta
Todas as rotas seguem o RNF-001 da base: `Host` e `Origin` locais em tudo; `X-Harness-Token` em toda mutação; corpo JSON de até 64 KiB (o contexto colado pode ter limite próprio de 256 KiB). Operam sobre o **projeto ativo**, salvo `/api/projetos*`. Erros: `{ erro: "<mensagem>", codigo: "<categoria>", retentavel: <bool>, detalhes?: [...] }`, compatível com o `{ erro }` da base. Códigos: `validacao`, `contrato`, `segredo_detectado`, `lock_ocupado` (409, retentável), `transicao_invalida` (409), `sem_aprovacao` (409), `agente_ocupado` (409, D-088), `motor_falhou` (502), `fora_do_projeto` (400), `nao_encontrado` (404).

| Método e rota | Corpo | Resposta | Requisito |
|---|---|---|---|
| `GET /api/projetos?fonte=github\|local&busca=` | — | `{ projetos: [{ id, origem, caminho, remoto, temHarness, registrado }] }` | RF-101, H6.a |
| `POST /api/projetos/novo` | `{ nome, github?: { criar, visibilidade: "private"\|"public" } }` | `{ projeto, erroRemoto? }` | RF-102 |
| `POST /api/projetos/ativar` | `{ id }` | `{ ativo, temHarness, desvios }` | RF-103, H1.d |
| `POST /api/projetos/ativo/harness/inicializar` | `{ confirmar: true }` | `{ criados: [...], avisoRemotoPublico? }` | RF-104..106 |
| `GET /api/harness` | — | `{ config, desvios, handoff, alteracoesNaoComitadas }` | RF-108, H6.d |
| `POST /api/harness/comitar` | `{ mensagem? }` | `{ commit }` | ADR-0006 |
| `GET /api/config` · `PUT /api/config` | config completo | config validado | RF-123, H4.a, H5.d |
| `GET /api/memoria` · `GET /api/memoria/:slug` | — | índice · fato | RF-107, H6.d |
| `POST /api/memoria` · `POST /api/memoria/:slug/arquivar` | fato (`titulo`, `tipo`, `fonte`, `certeza`, `texto`, `substitui?`) | `{ slug }` | RF-107, RNF-108 |
| `GET /api/plano` | — | `{ spec, plano, grill, revisao, aprovacao, aprovacaoValida, etapasPuladas }` | H6.d |
| `POST /api/plano/contexto` | `{ texto?, caminhos?: [] }` | `{ fato }` | RF-109 |
| `POST /api/plano/pular` | `{ etapa: "contexto"\|"grill" }` | `{ etapas_puladas }` | RF-113 |
| `POST /api/plano/grill/proxima` · `POST /api/plano/grill/responder` | — · `{ resposta? , pular? }` | `{ pergunta, porque, opcoes? }` · `{ ok }` | RF-110 |
| `POST /api/plano/gerar` · `POST /api/plano/revisar` | — | `{ spec, plano }` · `revisao` | RF-111, RF-114 |
| `POST /api/plano/aprovar` | `{ confirmar: true }` | `aprovacao` | RF-112 |
| `GET /api/chat` · `POST /api/chat/mensagens` | — · `{ mensagem }` | histórico local · `{ texto, sessionId }` | RF-122, H5.a |
| `GET /api/tarefas` · `GET /api/tarefas/:id` | — | tarefas por estado · tarefa | H6.c |
| `POST /api/tarefas/propor` | `{ instrucao? }` | `{ propostas, gravadas, recusadas: [{ indice, erros }] }` | RF-117 |
| `POST /api/tarefas/:id/acao` | `{ acao, motivo? }` (ações de usuário: `bloquear`, `desbloquear`, `cancelar`) | tarefa | RF-126 |
| `POST /api/tarefas/:id/delegar` | `{ agente, modelo }` | tarefa (+ troca `redirecionamento` se em andamento) | H5.c, RF-121 |
| `POST /api/tarefas/:id/iniciar` | — | tarefa | RF-115, D-088 |
| `POST /api/tarefas/:id/validar` | — | `{ resultado: "concluida"\|"reprovada", validacao }` | RF-124 |
| `POST /api/tarefas/:id/testes/confirmar` | `{ comandos: [] }` | config atualizado | ADR-0005 |
| `GET /api/agentes/estado` | — | `[{ id, conectado, executando?, indisponivelAte?, versao? }]` | H6.c |
| `POST /api/agentes/:id/indisponibilidade` | `{ ate? , limpar? }` | estado | ajuste dos 60 min |
| `GET /api/trocas?limite=20` | — | trocas reduzidas por `id` | H6.c |
| `WS /ws/eventos?token=` | — | mensagens `{ tipo: "tarefa"\|"agente"\|"troca"\|"aviso"\|"chat", dados }` | RF-120, RF-128 |

**CLI do pacote** (caminho de mudança de status usado pelos agentes, RF-126): `sdd-harness tarefa <id> enviar-validacao|bloquear --motivo` (ações de agente), `sdd-harness tarefa <id> validar` (roda o gate inteiro, que é código), `sdd-harness memoria fato --titulo --tipo --fonte [--certeza] < texto`, `sdd-harness harness iniciar|validar`. Transições exclusivas do principal (`concluida`) só acontecem dentro do `gate-conclusao.js`; nenhuma ação de CLI ou rota grava `concluida` diretamente.

## Decisões técnicas (ADRs)
- [ADR-0001](adr/0001-motor-do-chat-headless.md): motor do chat headless (`claude -p`) atrás de interface, principal só leitura, sessão nova para revisão e validação (1.7 sessões, 3.6 Claude Code com `-p` e `--json-schema`, 4.3/4.4 saída estruturada e retentativa, 4.6 revisão multi-instância).
- [ADR-0002](adr/0002-contrato-de-adaptador-e-classificacao.md): contrato de adaptador e classificação de erros com falha fechada (2.2 erros estruturados, 5.3 propagação de erros, 5.2 escalonamento).
- [ADR-0003](adr/0003-maquina-de-troca-idempotente.md): máquina de troca idempotente com registro só de acréscimo (1.3 passagem de contexto, 1.4 handoff, 5.3).
- [ADR-0004](adr/0004-formato-e-concorrencia-de-harness.md): formato e concorrência de `.harness/` (lock, escrita atômica, detector de segredos, contrato validado) (5.1 preservação de contexto, 5.6 proveniência, 3.1 hierarquia de CLAUDE.md).
- [ADR-0005](adr/0005-gate-de-conclusao-por-validacao.md): gate de conclusão por validação (1.4 gates programáticos, 4.1 critérios explícitos, 4.4, 4.6, 5.5 revisão e calibração).
- [ADR-0006](adr/0006-worktree-por-tarefa-e-plano-de-controle.md): worktree por tarefa e plano de controle no checkout principal (1.2 coordenador e subagentes, 1.6 decomposição, 5.1).

## Estratégia de testes
- **Unidade (`node:test`, `apps/harness-ui/test/`):** um arquivo por componente novo (`harness-store.test.js`, `segredos.test.js`, `memoria.test.js`, `plano.test.js`, `tarefas.test.js`, `auditoria.test.js`, `apontadores.test.js`, `projetos.test.js`, `motor-chat.test.js`, `sessao-principal.test.js`, `executor.test.js`, `maquina-troca.test.js`, `gate-conclusao.test.js`, `eventos.test.js`), cada um em diretório temporário. Relógio, gerador de ids, `execFile`, `spawn`, `git`, `gh`, motor e adaptadores injetados (RNF-105).
- **Contrato dos adaptadores (`adaptadores.contrato.test.js`):** um único teste parametrizado roda os quatro adaptadores contra `test/fixtures/cli/<agente>/<cenario>.json` (`{ origem: "real"|"sintetica", versaoCli, argvEsperado, stdout, stderr, codigo, esperado: { categoria, retentavel, disponivelEm? } }`). Cenários obrigatórios por agente: `ok`, `cota_esgotada`, `auth`, `desconhecido`; falta de qualquer um reprova (RF-116). O teste também confere que `iniciar` monta argv sem shell e sem metacaracteres interpretados.
- **Contrato do motor (`motor-chat.contrato.test.js`):** a implementação CLI roda contra um executável falso gravado (`test/fixtures/claude/`) que confere argv (`-p`, `--output-format json`, `--resume` a partir do 2º envio, `--json-schema` quando há esquema) e devolve JSON gravado; o ambiente do filho não contém `ANTHROPIC_API_KEY` mesmo quando o pai tem (RF-122).
- **Gravações reais primeiro (F1):** `scripts/gravar-cli.js` roda cada CLI com um prompt inofensivo num repositório descartável e grava saída, código e versão, sanitizados. Confirma as flags marcadas NÃO VERIFICADO na spec e nesta tabela antes de qualquer classificador:

| afirmação | fonte (consulta 2026-12-11) | certeza |
|---|---|---|
| `claude -p --output-format json` devolve `result` e `session_id`; `--resume <id>`; `--json-schema` devolve `structured_output` | [Claude Code headless](https://code.claude.com/docs/en/headless) | confirmado na documentação; combinação `--resume` + `--json-schema` NÃO VERIFICADA (F1) |
| flags de ferramentas e modo de permissão do `claude -p` para principal só leitura | [CLI reference](https://code.claude.com/docs/en/cli-reference) | NÃO VERIFICADO (F1) |
| `codex exec`, `--json` em JSON Lines, `codex exec resume <id>` | [Codex non-interactive](https://developers.openai.com/codex/noninteractive) | confirmado (spec) |
| Copilot CLI: `-p` não interativo, `--allow-all-tools` exigido no modo não interativo, `--allow-tool` para escopo, `--resume=<id>` | [Copilot CLI programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference), [command reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference) | confirmado na busca; formato de saída e retomada exata NÃO VERIFICADOS (F1) |
| Antigravity CLI: `agy -p` headless com credenciais em cache; `--output-format` text/json/stream-json | [Antigravity headless](https://antigravity.google/docs/cli/headless) | `-p` confirmado; `--output-format` só em fonte de terceiros, NÃO VERIFICADO |
| `agy -p` pode travar quando chamado de subprocesso com saída redirecionada | issue pública no repositório do CLI (google-antigravity/antigravity-cli#318) | relato não confirmado; mitigação: timeout e transporte PTY (ADR-0002) |
| `gh repo create <nome> --private --source <dir> --remote <nome>` | [gh repo create](https://cli.github.com/manual/gh_repo_create) | confirmado |
| `gh repo list --json <campos>` | manual do GitHub CLI | NÃO VERIFICADO (F1) |
| Texto ou código de cota esgotada de cada CLI | nenhuma fonte oficial | NÃO VERIFICADO: gravação real quando ocorrer; até lá fixture `sintetica` reportada como lacuna |

- **Componente Claude:** respostas gravadas do motor, incluindo saída fora do esquema (para a retentativa guiada pelo erro), sessão inexistente no `--resume`, cota do principal esgotada e erro de autenticação.
- **Concorrência (RNF-102):** dois processos filhos (`node:child_process.fork`) escrevendo o mesmo arquivo 200 vezes; leitor em laço nunca vê JSON inválido; o resultado final é uma das versões.
- **Neutralidade (RNF-104):** `pacote.test.js` e `harness/testes/test_pacote_npm.py` passam a varrer `dist/**/modelos/**` e `dist/**/prompts/**`; a guarda do `build-dist.js` já reprova `D-\d{3}`, "assinatura" e os termos da pós.
- **Telas:** testes de servidor (`servidor.test.js`) cobrem cada rota com motores gravados; as telas são verificadas por teste de renderização mínima em `node:test` sobre as funções puras de `app.js` (estados vazio, carregando e erro) e por roteiro manual na fase verificar.
- **Integração local (fase verificar):** um roteiro ponta a ponta com motor e adaptadores gravados (projeto novo → grill → aprovação → quebra → execução → troca por cota → validação → concluída) e, à parte, uma execução real com o Claude Code e um segundo CLI instalado, com relatório em `testing/reports/` (o relatório marca lacunas de CLI ausente com evidência, nunca altera código correto).
- **Matriz requisito → teste:** [`matriz.md`](matriz.md).

## Modelo de ameaças (STRIDE resumido)
Fronteiras: navegador ↔ servidor local; servidor ↔ CLIs (processos filhos); agentes ↔ repositório; repositório ↔ remoto público.

| Ameaça | Mitigação | Teste |
|---|---|---|
| Spoofing: página maliciosa chama a API local (CSRF, CSWSH) | RNF-001 herdado em todas as rotas e no `/ws/eventos` | `servidor.test.js` (rotas novas sem token, `Origin` estranho, `Host` estranho) |
| Tampering: agente edita `tasks/` ou grava `concluida` | Plano de controle fora do worktree; descarte e auditoria de alterações em caminhos do harness; autocorreção RF-125 | `executor.test.js`, `tarefas.test.js` |
| Tampering: reescrita da auditoria | Só acréscimo; desvio quando o arquivo encolhe frente ao `HEAD` | `auditoria.test.js` |
| Repudiation: troca sem rastro | Toda troca e parada no `trocas.jsonl` com versão do CLI | `maquina-troca.test.js` |
| Information disclosure: segredo em `.harness/` | Detector antes de qualquer escrita, inclusive handoff gerado da saída do agente; aviso de remoto público | `segredos.test.js` |
| Information disclosure: chave de API usada sem querer | Motor remove `ANTHROPIC_API_KEY` do ambiente do filho (D-081) | `motor-chat.contrato.test.js` |
| Elevation: prompt injection no repositório leva o principal a agir | Principal só leitura e sem ferramentas de rede (sem canal de saída: quebra a tríade letal); saídas só por esquema; gravação feita pelo harness | `motor-chat.contrato.test.js` (argv), `sessao-principal.test.js` |
| Elevation: comando de teste proposto pelo modelo executa código arbitrário | Gate só roda comandos de `testes_padrao` ou confirmados pelo usuário; sem shell; operadores de shell recusados | `gate-conclusao.test.js` |
| Elevation: injeção de comando nos CLIs (Windows `.cmd`) | `execFile`/`spawn` sem shell; resolução do shim para `node <entrada.js>` | `perfis.test.js`, contrato dos adaptadores |
| Path traversal em contexto e fatos | Caminhos resolvidos e conferidos dentro do projeto; `slug` por regex | `sessao-principal.test.js`, `memoria.test.js` |
| Agente de execução com permissões amplas | Perfil restrito por padrão em todo adaptador (escrita só no worktree, shell só para git e para os testes permitidos); o perfil amplo só por projeto, numa ação explícita do usuário, auditada (D-089) | contrato dos adaptadores (argv por perfil) |

## Custo
| Componente | Custo de 24 h (US$) | Fonte |
|---|---|---|
| Infraestrutura de nuvem | 0 | Não há (pacote local) |
| Chamadas de API | 0 | D-081: sem chave de API; o motor remove `ANTHROPIC_API_KEY` do filho |
| Limite de uso dos planos dos CLIs | não monetário | estimativa de chamadas abaixo |

Chamadas ao motor por ação (máximo, com as 2 retentativas do RNF-107): mensagem de chat 1; pergunta do grill 1 a 3; geração de spec e plano 1 a 3; revisão 1 a 3; quebra em tarefas 1 a 3; validação de tarefa 1 a 3 (zero quando um teste falha, porque o gate reprova antes do modelo). Retentativa de erro transitório de agente: até 2 por tarefa. `teto_diario_usd`: não se aplica. Sem infraestrutura real: sem workflow de apply ou destroy, sem AWS Budgets.

## Cloud comparativa
Não se aplica: não há nuvem neste projeto.

## Fases de entrega
| Fase | Entrega | Depende de | Requisitos |
|---|---|---|---|
| F1 | Gravações reais dos CLIs (`gravar-cli.js`), fixtures sanitizadas, tabela de flags confirmada; Codex no catálogo | — | RF-116 (base), RNF-105 |
| F2 | `harness-store`: lock, atômico, detector de segredos, esquemas e validador | — | RNF-101, RNF-102, RF-108 |
| F3 | Domínio de `.harness/`: inicialização, apontadores, memória, plano (hashes, aprovação, pulos), tarefas (máquina, índice, autocorreção), auditoria; CLI `tarefa`, `memoria`, `harness` | F2 | RF-104..108, RF-112, RF-113, RF-115, RF-125, RF-126, RNF-106, RNF-108, RNF-109 |
| F4 | Projetos: fontes, projeto novo com `gh repo create`, estado local, troca de projeto | F2 (F3 para inicializar) | RF-101..103, H1 |
| F5 | Motor do chat (interface, CLI, gravado) e sessão principal (chat, contexto, grill, gerar, revisar, quebrar) | F1, F3 | RF-109..111, RF-114, RF-117, RF-122, RF-123 |
| F6 | Adaptadores x4, executor com worktree, máquina de troca, seleção do próximo, avisos, redirecionamento | F1, F3 | RF-116, RF-118..121, H4 |
| F7 | Gate de conclusão e confirmação de comandos de teste | F5, F6 | RF-124, RF-125, H5.e, H5.f |
| F8 | Rotas restantes, `/ws/eventos`, quatro telas, neutralidade do `dist/`, README, versão 0.9.0 | F4..F7 | RF-127, RF-128, RNF-103, RNF-104, RNF-107 |

F2 e F1 podem correr em paralelo; F4 em paralelo com F5 e F6 depois de F3. As rotas de cada fase entram com a fase; a F8 fecha as telas.

## O que se reaproveita da base
- Segurança do servidor (`hostValido`, `originValido`, `compararToken`, `lerCorpoJson`, CSP, `enviarJson`) e o padrão de upgrade WebSocket com token na query.
- `GerenciadorWorkspaces` (registro, clone seguro, ativo, caminhos autorizados) e `ConectorGitHub` (`gh`, Device Flow, PAT; listagem da API).
- `GerenciadorAgentes` (seleção, conexão, `ambientePara`) e `perfis.js` (`encontrarExecutavel`).
- `GerenciadorTerminais` e `ptyFactory` como transporte alternativo dos adaptadores e para abrir o worktree da tarefa numa aba.
- `build-dist.js` (sanitização e guarda), `pacote.test.js`, `test_pacote_npm.py`.

## Ajustes propostos à spec (para o especificador, sem mudar produto)
1. `config.json` ganha `testes_permitidos` opcional (comandos confirmados pelo usuário; ADR-0005).
2. `trocas.jsonl` admite linhas de progresso com o mesmo `id` (última vence) e o evento `edicao_fora_da_api` (ADR-0003, ADR-0006).
3. RF-128: o canal ao vivo é um caminho novo `/ws/eventos` no mesmo servidor e com a mesma autenticação do WebSocket da base (o existente é por aba de terminal).
4. O handoff da tarefa vive no branch `harness/<tarefa>` (worktree); a tela mostra o da tarefa ativa (ADR-0006).

## Pendências de harness
- `00-sdd-harness-multiagente` não consta em `harness/estado.json` neste worktree; por isso `python3 harness/estado.py avancar sdd-harness-multiagente tarefas` não foi executado. A orquestração registra o projeto (ou confirma onde ele vive) antes de avançar a fase.

## Riscos
| risco | efeito | mitigação |
|---|---|---|
| Mensagem de cota muda numa versão nova de CLI | troca indevida ou ausente | classificação fechada (`desconhecido` para), versão na auditoria, saídas não reconhecidas guardadas no estado local para virar fixture |
| Não há gravação real de cota de algum agente | contrato testado só com amostra sintética | `origem: "sintetica"` obrigatória no fixture e lacuna explícita no relatório da fase verificar |
| `agy -p` trava em subprocesso | executor preso | timeout por tarefa (classifica `desconhecido`), transporte PTY no adaptador |
| Shims `.cmd` no Windows exigem shell | injeção de comando ou falha `EINVAL` | resolução para `node <entrada.js>` ou `.exe`; nunca `shell: true` |
| `--resume` com sessão perdida ou expirada | conversa recomeça sem aviso | o motor confere que o `session_id` devolvido é o enviado; se mudou, avisa e grava o novo |
| `--resume` concorrente na mesma sessão | conversa corrompida | fila serial por projeto no motor |
| Cota do principal esgota | validação e planejamento param | tarefas ficam em `em_validacao` com aviso e horário; sem principal alternativo (D-087) |
| `rename` no Windows falha com arquivo aberto | escrita perdida | retentativa curta; o temporário é apagado em qualquer falha |
| Worktree e caminho longo no Windows | falha de checkout | worktrees sob `<SDD_HARNESS_HOME>` (caminho curto), erro claro com sugestão de `core.longpaths` |
| Agente de execução com rede e credencial do `gh` faz push | escrita no remoto sem ação do usuário | o agente de execução nunca faz push (perfil restrito, D-089); só o harness faz push, e só do branch da tarefa depois de `concluida` (D-090) |

## Perguntas ao dono
| id | pergunta | bloqueia | opções | recomendação |
|---|---|---|---|---|
| MA-P7 · **Respondida (D-089):** (a) restrito, amplo por projeto | Qual o nível de permissão padrão dos agentes de execução quando rodam sem interface (cada CLI exige aprovar ferramentas antes; no modo headless isso vira flag)? | F6 (argv de `iniciar` por adaptador) | (a) restrito por padrão (escrita só no worktree, shell só para git e comandos de teste), com modo amplo ligado por projeto numa ação explícita: seguro, o agente pode parar pedindo permissão em tarefas incomuns; (b) sempre restrito, sem modo amplo: mais simples e seguro, algumas tarefas não andam sem intervenção; (c) amplo por padrão (`--allow-all-tools`, `--dangerously-skip-permissions` e equivalentes): menos atrito, o agente pode rodar qualquer comando e acessar a rede | (a): menor privilégio por padrão, com saída explícita para quem precisa |
| MA-P8 · **Respondida (D-090):** (c) PR com `gh pr create` | Depois de `concluida`, o que acontece com o branch `harness/<tarefa>`? | F7 (passo pós-conclusão) | (a) nada: o usuário integra (merge ou PR) quando quiser; simples e sem escrita no branch dele, deixa branches acumulando; (b) merge local fast-forward no branch de origem, sem push: fluxo contínuo, escreve no branch do usuário; (c) abrir PR com `gh pr create`: revisão no GitHub, faz push (contraria o espírito da D-085) | (a): coerente com "sem escrita no branch do usuário sem ação dele"; a tela lista os branches prontos para integrar |
| MA-P3 · **Respondida (D-091):** (a) não, só fatos e decisões | (já aberta na spec) Transcrição da sessão principal em `.harness/` | só a exportação; o histórico local da tela não depende | ver spec | ver spec |
| MA-P6 | (já aberta na spec) Publicação da 0.9.0 no npm | só a fase publicar | ver spec | ver spec |
