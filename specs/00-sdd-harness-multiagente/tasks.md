# Tarefas: harness multiagente com projeto ativo, memória `.harness/` e orquestração no navegador

- **Projeto:** `00-sdd-harness-multiagente` · **Plano:** `plan.md`, aprovado pelo dono em 2026-12-11 ("Aprovo e sigo para as tarefas"); o hash sha256 está em `harness/estado.json`, campo `plano_aprovado`. **Este arquivo não altera o `plan.md`.**
- **Data:** 2026-12-11 (corrigido em 2026-12-12, rodadas 1 e 2 da análise) · **Matriz requisito → tarefa → teste:** seção final deste arquivo e `matriz.md`
- **Decisões aplicadas:** D-081 a D-093 (chat por `claude -p --resume` sem chave; quatro adaptadores; `.harness/` só no pacote; fallback automático; commit da troca em `harness/<tarefa>` sem push; repo novo privado; principal só Claude Code; um agente por vez; perfil restrito por padrão e amplo por projeto auditado; PR com `gh pr create` após `concluida`, nunca merge; transcrição fora de `.harness/`; push e PR depois de `concluida` automáticos, sem confirmação, D-092; resíduo do perfil amplo aceito com aviso, D-093)
- **Projeto Node.js local:** sem AWS, Terraform nem Floci. Não há tarefas de custo de nuvem; o custo de API é zero por desenho (RNF-107).

`A/` abrevia `apps/harness-ui/src/`, `AT/` abrevia `apps/harness-ui/test/` e `P/` abrevia `packages/sdd-harness/`.

Uma tarefa por sessão de trabalho. Cada tarefa começa por um teste que falha (vermelho), depois o código, depois o verde.
- `[P]` marca tarefas paralelizáveis depois das dependências delas.
- `[x]` só depois do teste verde e do commit (`feat(00-sdd-harness-multiagente): Txxx ...`).
- Entre colchetes, depois do id, fica o especialista dono (`harness/especialistas.json`). `[DONO]` é tarefa do Marcos: nenhum agente a executa. Não há outro marcador: todo id entre colchetes que não seja `[DONO]` é uma chave de `harness/especialistas.json`.
- Comando de teste de toda tarefa: `npm test --prefix apps/harness-ui` (e `npm test --prefix packages/sdd-harness` quando citado). Toda a suíte roda offline e sem os CLIs instalados (RNF-105); nenhum teste chama rede, `gh` real nem CLI de agente real.
- **Pasta de código:** o código nasce em `apps/harness-ui/` e `packages/sdd-harness/`. O campo `pastas` do projeto no `harness/estado.json` lista `packages/sdd-harness/` e `apps/harness-ui/` (a orquestração acrescentou a segunda, A-07); a T001 só confere isso com teste.

## Fase 0 · Preparação da spec e do estado
- [x] T001 [especificador] Aplicar à `spec.md` os quatro "Ajustes propostos à spec" do plano, sem mudar produto: (1) `config.json` ganha `testes_permitidos` opcional (comandos confirmados; ADR-0005); (2) `trocas.jsonl` admite linhas de progresso com o mesmo `id` (última vence) e o evento `edicao_fora_da_api` (ADR-0003, ADR-0006); (3) RF-128 define o canal ao vivo `/ws/eventos` no mesmo servidor, com a mesma autenticação do WebSocket da base; (4) o handoff da tarefa vive no branch `harness/<tarefa>` e a tela mostra o da tarefa ativa. Além deles, a T001 confere e conclui a incorporação das D-085 a D-092 (rodada 1 da análise, A-01 a A-06): tabela "Decisões do dono" e "Decisões do dono que esta spec usa" com D-081 a D-092; RF-129 (perfil de permissão, D-089, com a negação de `git push`, `git remote` e `gh` e a neutralização de credencial do ambiente do filho por `ambienteDoFilho()`, R2-01); RF-130 (pós-conclusão automática, D-090 e D-092); RNF-107 estendido aos adaptadores (sem `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY` e equivalentes no filho); RF-124 com a aprovação do plano válida (H3.f); contrato do `trocas.jsonl` com os eventos `perfil_amplo` e `integracao`; "Fora de escopo" sem o "push continua do usuário". Inclui o campo `pastas` do `harness/estado.json` ganhar `apps/harness-ui/` (a orquestração já aplicou, é harness) · Art. I, Art. II · RF-128, RF-118, RF-124, RF-129, RF-130
  - **Teste vermelho:** `harness/testes/test_spec_harness_multiagente.py` afirma que `spec.md` contém `testes_permitidos`, `edicao_fora_da_api` e `/ws/eventos`, que o contrato de `handoff` cita `harness/<tarefa>`, que `spec.md` contém `RF-129`, `RF-130`, `D-092`, `perfil_amplo` e `integracao`, que não contém a frase "push e pull continuam do usuário", que não contém `[PENDENTE` fora de MA-P6, que o RF-129 cita `GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_COUNT`, `GH_CONFIG_DIR`, `pushInsteadOf` e o ADR-0007 (e que `adr/0007-*.md` existe), que o RF-130 cita `POST /api/tarefas/:id/integrar`, que todo marcador entre colchetes logo depois de um id de tarefa no `tasks.md` é `DONO`, `P` ou uma chave de `harness/especialistas.json`, que o sha256 do `plan.md` continua igual a `plano_aprovado.sha256` e que `pastas` no `harness/estado.json` contém `packages/sdd-harness/` e `apps/harness-ui/`.
  - **Aceite:** teste verde; nenhuma decisão do dono mudou (só a MA-P6 segue pendente; MA-P9 respondida, D-093); `plan.md` byte a byte intacto.
  - **Depende de:** nenhuma.

## Fase 1 · Gravações reais dos CLIs e catálogo (F1)
- [ ] T010 [engenheiro-claude] Gravador `P/scripts/gravar-cli.js` (fora do `dist/`) com sanitização de e-mail, ids de conta e caminhos por marcadores · RF-116 (base), RNF-105, Art. III, Art. VIII
  - **Teste vermelho:** `packages/sdd-harness/test/gravar-cli.test.js`: entrada com e-mail, id de conta, caminho do usuário e token sintético sai com marcadores; o gravador roda cada CLI só via `execFile` sem shell e com prompt inofensivo; uma saída sem sanitização não é gravada.
  - **Aceite:** o gravador recebe os executáveis por injeção; grava `{ origem, versaoCli, argv, stdout, stderr, codigo }` em `AT/fixtures/cli/<agente>/<cenario>.json`; nunca grava segredo.
  - **Depende de:** T001.
- [ ] T011 [engenheiro-claude] Rodar o gravador com `claude`, `codex`, `agy`, `copilot` e `gh`, sanitizar as saídas reais e confirmar as flags NÃO VERIFICADAS do plano: `--resume` + `--json-schema` juntos no `claude -p`; flags de ferramentas e modo de permissão para principal só leitura; `--output-format` do `agy`; `gh repo list --json <campos>`; **flags de permissão dos quatro agentes de execução (perfil restrito e perfil amplo, D-089) e como negar `git push`, `git remote` e `gh` em cada um, como expressar a lista de permissão de subcomandos git do RF-129 (a) e como desligar servidores MCP do usuário ou embutidos, por exemplo o servidor do GitHub do Copilot CLI** (o que não existir vai para o ADR-0007; se o Antigravity não tiver essa flag, a fixture e a linha de `flags-confirmadas.md` ficam marcadas e o adaptador usa a remoção de credenciais do RF-129; se algum agente não tiver nem modo restrito, a divergência volta à orquestração antes da T060); texto de cota esgotada (sem gravação real, fica `origem: "sintetica"` e lacuna no relatório). Registrar o resultado numa tabela em `specs/00-sdd-harness-multiagente/flags-confirmadas.md` (afirmação, comando, versão do CLI, data) · RF-116, RF-122, RF-101, RF-129 · Art. III, Art. VIII
  - **Teste vermelho:** `AT/fixtures-cli.test.js`: todo arquivo de `AT/fixtures/cli/**` tem `origem` `real` ou `sintetica`, versão do CLI e passa pelo detector de padrões sanitizados; faltar fixture de um dos cinco CLIs reprova; `flags-confirmadas.md` tem, para cada agente de execução, a linha de permissão (restrito, amplo, negação de `git push`/`gh` e desligamento de MCP) ou a marca `sem_flag` com a fixture `sintetica`.
  - **Aceite:** fixtures sanitizadas commitadas; flag que não existir muda o plano de argv na tarefa do adaptador, e a divergência volta à orquestração (mudança no `plan.md` exige nova aprovação). CLI não instalado: a tarefa devolve `parcial` com a lista do que falta para o dono instalar e logar.
  - **Depende de:** T010.
- [ ] T012 [P] [engenheiro-claude] Codex entra no catálogo de agentes (`A/agentes.js`) com as formas de conexão por login do CLI · D-082, RF-116
  - **Teste vermelho:** `AT/agentes.test.js` (caso novo): o catálogo lista `codex` com `executavel`, formas de conexão por login e sem campo de chave de API; os três agentes antigos continuam iguais.
  - **Aceite:** teste verde e suíte de `agentes.test.js` anterior intacta.
  - **Depende de:** T001.
- [x] T013 [P] [engenheiro-seguranca] `resolverExecutavel()` em `A/perfis.js`: no Windows prefere `.exe` e, para shim `.cmd` do npm, resolve para `node <entrada.js>`; nunca `shell: true` · RNF-103, RNF-105
  - **Teste vermelho:** `AT/perfis.test.js` (casos novos): shim `.cmd` falso resolve para `node` + entrada; `.exe` tem preferência; nenhum argv sai com `shell: true`; executável ausente devolve erro estruturado retentável `false`.
  - **Aceite:** teste verde; uma varredura do teste reprova `shell: true` em `A/**`.
  - **Depende de:** nenhuma.

## Fase 2 · `harness-store` (F2)
- [ ] T020 [engenheiro-claude] `A/harness-store/contrato.js` + `A/harness-store/esquemas/*.json`: esquemas (config, tarefa, revisão, aprovação, grill, troca, propostas do principal), validador próprio de subconjunto de JSON Schema e parser do cabeçalho `chave: valor` dos fatos e das seções do handoff. A config recusa zero ou dois principais e principal que não seja Claude Code (RF-123); aceita `testes_permitidos`; o esquema de `trocas.jsonl` aceita os eventos `troca`, `conclusao_invalida`, `lock_tomado`, `edicao_fora_da_api`, `perfil_amplo` e `integracao` · RF-108, RF-123, RF-129, RF-130, RNF-108 · Art. III
  - **Teste vermelho:** `AT/harness-store.test.js` (esquema): config sem principal, com dois principais e com principal fora do Claude Code recusada; arquivo fora do contrato gera desvio `{ arquivo, campo, regra }`; fato sem `fonte` ou `data` recusado; linha de auditoria `tipo: "integracao"` e `tipo: "perfil_amplo"` válidas passam e uma sem `branch` ou `resultado` é recusada; o esquema de `tasks/<id>.json` aceita `integracao` válida (`{ push, pr, urlPr? }`) em `concluida` e rejeita `integracao` fora de `concluida` ou com `push`/`pr` fora do enum `ok | falhou | null` (R3-02).
  - **Aceite:** teste verde; nenhuma dependência de runtime nova.
  - **Depende de:** T001.
- [ ] T021 [P] [engenheiro-claude] `A/harness-store/atomico.js`: escrita em `.harness/tmp/` + `fsync` + `rename` no mesmo volume, retentativa curta em `EPERM` e `EBUSY` e temporário apagado em qualquer falha · RNF-102
  - **Teste vermelho:** `AT/harness-store.test.js` (atômico): leitor em laço nunca vê JSON parcial durante 200 escritas; `rename` que falha com `EBUSY` simulado retenta e, esgotada a retentativa, apaga o temporário.
  - **Aceite:** teste verde.
  - **Depende de:** nenhuma.
- [ ] T022 [P] [engenheiro-seguranca] `A/harness-store/lock.js`: `.harness/.lock` por criação exclusiva, `{ pid, dono, criadoEm }`, lock abandonado (mais de 120 s e pid inexistente) tomado com evento `lock_tomado`, espera de até 10 s com recuo e erro `lock_ocupado` retentável · RNF-102
  - **Teste vermelho:** `AT/harness-store.test.js` (lock): dois processos (`fork`) disputam o lock; lock velho com pid morto é tomado e auditado; lock vivo leva a `lock_ocupado` depois de 10 s do relógio injetado.
  - **Aceite:** teste verde; relógio e pid injetáveis (RNF-105).
  - **Depende de:** nenhuma.
- [ ] T023 [P] [engenheiro-seguranca] `A/harness-store/segredos.js`: detector de chaves Anthropic, OpenAI, Google, tokens GitHub (clássico, fine-grained, OAuth), chaves de acesso AWS, PEM e campos JSON nomeados com valor que não seja `env:` ou `cofre:` · RNF-101, Art. IV
  - **Teste vermelho:** `AT/segredos.test.js`: um exemplo sintético por padrão recusado (montado em tempo de teste, nunca literal no arquivo, para o gitleaks do repositório não alertar); `env:` e `cofre:` aceitos; nenhum arquivo nem temporário chega ao disco quando o valor é recusado.
  - **Aceite:** teste verde; falso positivo conhecido documentado no próprio teste.
  - **Depende de:** nenhuma.
- [ ] T024 [engenheiro-claude] `A/harness-store/index.js`: API única de escrita `escrever(caminhoRelativo, conteudo)` = resolve dentro de `.harness/` (recusa `..`, absoluto e link simbólico) → detector → contrato → lock → atômico; leitura sem lock · RNF-101, RNF-102, RF-108 · Art. IV
  - **Teste vermelho:** `AT/harness-store.test.js` (integração do store): dois processos concorrentes escrevendo o mesmo arquivo 200 vezes deixam JSON final válido e igual a uma das versões; segredo, caminho fora de `.harness/` e conteúdo fora do contrato recusados; leitura nunca bloqueia.
  - **Aceite:** teste verde.
  - **Depende de:** T020, T021, T022, T023.

## Fase 3 · Domínio de `.harness/` (F3)
- [ ] T030 [P] [engenheiro-claude] `A/apontadores.js`: bloco `<!-- sdd-harness:inicio -->…<!-- sdd-harness:fim -->` em `CLAUDE.md` e `AGENTS.md`, idempotente · RF-106
  - **Teste vermelho:** `AT/apontadores.test.js`: inicializar duas vezes gera o mesmo arquivo; conteúdo fora do bloco intacto byte a byte, com LF e com CRLF; arquivo inexistente é criado só com o bloco.
  - **Aceite:** teste verde.
  - **Depende de:** nenhuma.
- [ ] T031 [engenheiro-claude] `A/inicializar-harness.js`: cria a estrutura do contrato a partir de `modelos/harness/` (neutros) só por ação explícita, `.gitignore` com `.lock` e `tmp/`, aviso quando o remoto é público · RF-104, RF-105 · Art. IV
  - **Teste vermelho:** `AT/inicializar-harness.test.js`: todos os arquivos do contrato existem e o `.gitignore` tem `.lock` e `tmp/`; sem `confirmar: true` nada é criado; remoto público gera aviso; modelos sem termos da pós.
  - **Aceite:** teste verde.
  - **Depende de:** T024, T030.
- [ ] T032 [P] [engenheiro-claude] `A/memoria.js`: fato em `memory/<slug>.md` e linha do `INDEX.md` na mesma operação sob lock; `substitui` arquiva o antigo; proveniência obrigatória; fato do modelo com `certeza: inferido` · RF-107, RNF-108, RNF-109
  - **Teste vermelho:** `AT/memoria.test.js`: fato e linha do índice gravados juntos; `substitui` arquiva o antigo; fato sem `fonte` ou `data` recusado; fato do modelo vira `inferido`; uma linha por fato no índice.
  - **Aceite:** teste verde.
  - **Depende de:** T024.
- [ ] T033 [P] [engenheiro-claude] `A/plano.js`: `grill.md`, `revisao.json`, `aprovacao.json` com SHA-256 de `spec.md` e `plan.md`; `aprovacaoValida()`; `etapas_puladas` com data · RF-112, RF-113
  - **Teste vermelho:** `AT/plano.test.js`: só a rota explícita grava a aprovação; hashes corretos; alterar `spec.md` ou `plan.md` invalida a aprovação; pular contexto, grill e ambos registra `etapas_puladas` com data.
  - **Aceite:** teste verde.
  - **Depende de:** T024.
- [ ] T034 [engenheiro-claude] `A/tarefas.js`: máquina de estados da tabela da spec, `historico` só de acréscimo, `tasks/INDEX.md` derivado, gate de início e autocorreção a cada leitura · RF-115, RF-125, RF-126
  - **Teste vermelho:** `AT/tarefas.test.js`: sem aprovação ou com hash diferente, `pendente → em_andamento` é recusado (`sem_aprovacao`); transição fora da tabela recusada; `concluida` sem `validacao` volta a `em_validacao` e audita `conclusao_invalida`; o índice é regenerado igual do zero.
  - **Aceite:** teste verde.
  - **Depende de:** T033.
- [ ] T035 [P] [engenheiro-seguranca] `A/auditoria.js`: `auditoria/trocas.jsonl` só de acréscimo; leitura reduzida por `id` (última linha vence); desvio quando o arquivo tem menos linhas que no `HEAD` (`git show HEAD:...`); evento `edicao_fora_da_api` · RNF-106, RF-108
  - **Teste vermelho:** `AT/auditoria.test.js`: reescrever ou apagar linha é recusado; arquivo com menos linhas que no `HEAD` vira desvio (git injetável); linhas de progresso com o mesmo `id` reduzem à última.
  - **Aceite:** teste verde.
  - **Depende de:** T024.
- [ ] T036 [engenheiro-claude] Rotas do domínio no `A/servidor.js`: `GET /api/harness` (leitura consistente e desvios), inicializar com `confirmar: true`, memória, plano, aprovação, pulos, tarefas e configuração de papéis; toda mutação exige token · RF-104, RF-108, RF-112, RF-123, RNF-103
  - **Teste vermelho:** `AT/servidor.test.js` (casos novos): ativar projeto sem `.harness/` não cria nada; só a rota com `confirmar: true` cria; `GET /api/harness` devolve o desvio de arquivo fora do contrato; config com dois principais recusada; mutação sem token recusada.
  - **Aceite:** teste verde; suíte antiga do servidor intacta.
  - **Depende de:** T031, T032, T033, T034, T035.
- [ ] T037 [engenheiro-claude] CLI do pacote `P/bin/sdd-harness.js`: subcomandos `tarefa <id> <acao>`, `memoria fato`, `harness iniciar|validar`; localiza o plano de controle a partir de um worktree por `git rev-parse --git-common-dir`; a CLI nunca grava `concluida` · RF-126, RNF-109
  - **Teste vermelho:** `P/test/cli-tarefa.test.js`: `tarefa T1 concluir` é recusado; transição válida grava pelo store; dentro de um worktree o plano de controle é achado no checkout principal; handoff acima de 200 linhas recusado ou resumido antes de gravar.
  - **Aceite:** teste verde; `npm test --prefix packages/sdd-harness` verde.
  - **Depende de:** T034.

## Fase 4 · Projetos (F4, em paralelo com F5 e F6 depois da F3)
- [ ] T040 [P] [engenheiro-claude] `A/projetos.js` (fontes): lista normalizada de repositórios da API da base e de `gh repo list --json` · RF-101
  - **Teste vermelho:** `AT/projetos.test.js`: a API da base e o `gh` gravado (T011) devolvem a mesma lista normalizada; falha de uma fonte não esconde a outra.
  - **Aceite:** teste verde; `gh` injetável.
  - **Depende de:** T011, T036.
- [ ] T041 [P] [engenheiro-seguranca] Projeto novo em `A/projetos.js`: valida o nome antes de qualquer comando; `git init`, `.harness/` pela T031, `gh repo create --private` por padrão e sem `--push`; falha remota mantém `remoto: null` · RF-102, Art. IV
  - **Teste vermelho:** `AT/projetos.test.js`: nome inválido recusado antes de qualquer comando; argv do `gh` com `--private` e sem `--push`; nenhum token em `.git/config` nem no argv; falha remota mantém `remoto: null`.
  - **Aceite:** teste verde.
  - **Depende de:** T031, T040.
- [ ] T042 [engenheiro-claude] Estado local por projeto em `<SDD_HARNESS_HOME>/projetos/<id>/` (`sessao.json`, `agentes-estado.json`, `execucao.json`, `chat.jsonl`, pasta `0700` e arquivos `0600`) e troca de projeto que muda só `ativoId` · RF-103
  - **Teste vermelho:** `AT/projetos.test.js`: ativar A, B, A mantém o mesmo `session_id`; hash do `.harness/` de A inalterado; permissões `0700` e `0600` em POSIX (no Windows o teste confere só a criação).
  - **Aceite:** teste verde.
  - **Depende de:** T040.
- [ ] T043 [engenheiro-claude] Rotas de projetos no `A/servidor.js` (listar, buscar, ativar local, ativar do GitHub, criar novo) · RF-101, RF-102, RF-103, RNF-103
  - **Teste vermelho:** `AT/servidor.test.js` (casos novos): cada rota com motores gravados; mutação sem token recusada; projeto registrado sem `.harness/` ativa sem criar nada.
  - **Aceite:** teste verde.
  - **Depende de:** T041, T042.

## Fase 5 · Motor do chat e sessão principal (F5)
- [ ] T050 [engenheiro-claude] `A/motor-chat/interface.js` e `motor-gravado.js`: `enviar({ sessionId?, mensagem, esquema? })`; o gravado serve respostas de fixtures, incluindo saída fora do esquema, sessão inexistente, cota do principal esgotada e erro de autenticação · RF-122, RNF-105, Art. III
  - **Teste vermelho:** `AT/motor-chat.test.js`: contrato da interface com o motor gravado em cada um dos quatro casos de erro.
  - **Aceite:** teste verde.
  - **Depende de:** T011.
- [ ] T051 [engenheiro-claude] `A/motor-chat/motor-cli.js`: `claude -p --output-format json`, `--resume` a partir do 2º envio, `--json-schema` quando há esquema, fila serial por projeto, ambiente filtrado sem `ANTHROPIC_API_KEY`, ferramentas só de leitura (flags confirmadas na T011), confere que o `session_id` devolvido é o enviado · RF-122, RNF-107, D-081
  - **Teste vermelho:** `AT/motor-chat.contrato.test.js` com executável falso gravado: 2º envio usa o `session_id` do 1º; `--json-schema` presente com esquema; filho sem `ANTHROPIC_API_KEY` mesmo com ela no pai; duas mensagens do mesmo projeto não rodam em paralelo; `session_id` trocado gera aviso e grava o novo.
  - **Aceite:** teste verde; nenhuma chamada sem ação do usuário ou evento de tarefa.
  - **Depende de:** T013, T050.
- [ ] T052 [engenheiro-claude] `A/sessao-principal.js` (chat e contexto): colar texto e indicar arquivos do repositório; caminho fora do repositório (`..`, absoluto, link simbólico) recusado · RF-109, H3.a, H5.a
  - **Teste vermelho:** `AT/sessao-principal.test.js`: os três caminhos fora do repositório recusados; arquivo válido entra no contexto; a transcrição fica só em `chat.jsonl` local, nunca em `.harness/` (D-091).
  - **Aceite:** teste verde.
  - **Depende de:** T042, T051.
- [ ] T053 [engenheiro-claude] Grill uma pergunta por vez e geração de `plan/spec.md` e `plan/plan.md` pela API do store, com os prompts neutros em `A/prompts/*.md` · RF-110, RF-111, RNF-107
  - **Teste vermelho:** `AT/sessao-principal.test.js`: com o motor gravado, a 2ª pergunta só sai depois de a 1ª ser respondida ou pulada; `grill.md` em ordem; `spec.md` e `plan.md` gravados pelo store; no máximo 3 chamadas ao motor por operação estruturada.
  - **Aceite:** teste verde.
  - **Depende de:** T033, T052.
- [ ] T054 [engenheiro-claude] Revisão do plano com checklist e saída estruturada com até 2 retentativas guiadas pelo erro · RF-114, RNF-107
  - **Teste vermelho:** `AT/sessao-principal.test.js`: saída fora do esquema refeita até 2 vezes com o erro no prompt; depois vira `falhou` e a aprovação registra `revisao: "falhou"`; nunca mais de 3 chamadas.
  - **Aceite:** teste verde.
  - **Depende de:** T053.
- [ ] T055 [engenheiro-claude] Quebra do plano em tarefas: propostas validadas no esquema, inválidas não gravadas e devolvidas em `recusadas` · RF-117, H5.b
  - **Teste vermelho:** `AT/sessao-principal.test.js`: proposta inválida não é gravada e volta em `recusadas`; proposta válida cria tarefa `pendente` pela API de `tarefas.js`.
  - **Aceite:** teste verde.
  - **Depende de:** T034, T054.
- [ ] T056 [engenheiro-claude] Rotas da sessão principal (enviar, contexto, grill, gerar, revisar, quebrar, aprovar, pular) · RF-109, RF-110, RF-114, RF-117, RNF-103
  - **Teste vermelho:** `AT/servidor.test.js` (casos novos): cada rota com o motor gravado; mutação sem token recusada; aprovação só pela rota explícita.
  - **Aceite:** teste verde.
  - **Depende de:** T055, T036.

## Fase 6 · Adaptadores, executor e troca (F6)
- [ ] T060 [engenheiro-claude] `A/adaptadores/base.js` (interface `disponivel`, `iniciar`, `retomar`, `parar`, `classificar`, `versao`) e `claude-code.js`, com o teste de contrato parametrizado e a montagem do ambiente do filho (`ambienteDoFilho()`) · RF-116, RF-129, RNF-107, D-082, D-089
  - **Teste vermelho:** `AT/adaptadores.contrato.test.js`: roda contra `AT/fixtures/cli/<agente>/<cenario>.json` os casos `ok`, `cota_esgotada`, `auth` e `desconhecido`; argv sem shell; o adaptador sem um dos quatro reprova o teste de conjunto; perfil restrito por padrão (escrita só no worktree, shell só para git local e testes) e perfil amplo só quando o projeto o habilita; **a lista de permissão do perfil restrito não contém `push`, `remote`, `gh`, `git -c`, `git --config-env`, `env`, `ssh` nem `git:*` genérico, e a lista de negação traz `git push`, `git remote` e `gh`** (conforme `flags-confirmadas.md`); MCP do usuário desligado no perfil restrito pela flag confirmada; **`iniciar` e `retomar` entregam ao filho exatamente o objeto de `ambienteDoFilho()`, nos dois perfis (espião no `spawn` injetado)**; o filho não tem `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY` nem equivalentes, salvo conexão por chave de API escolhida pelo usuário (RF-006 da base), caso em que a variável vem do `agentes.json` e não do pai.
  - **Teste vermelho de comportamento (RF-129 b, R2-01):** `AT/credencial-filho.test.js`, novo, sobre `A/adaptadores/ambiente-filho.js` (`ambienteDoFilho(envPai, { repo, harnessHome, chaveApi? })`, com as camadas `neutralizarCredencial()` e `negarDestinoDePush()` exportadas para teste). Usa o git real (pré-requisito do pacote, ADR-0006), diretórios temporários, `HOME`/`USERPROFILE` temporários e só `127.0.0.1`: offline e determinístico, sem `gh` real e sem CLI de agente. **Cada caso tem controle positivo obrigatório:** com o ambiente do pai, a fixture vaza a credencial; se não vazar, o teste reprova como "fixture inválida", para nunca ficar verde à toa.
    - **C1 (HTTP):** um servidor `node:http` em `127.0.0.1:0` responde `401` com `WWW-Authenticate: Basic` e anota todo cabeçalho `Authorization` que receber. O pai tem `GIT_CONFIG_SYSTEM` apontando para um "sistema" falso com `credential.helper` igual a `AT/fixtures/credencial/helper-falso.js`. Esse helper grava um arquivo sentinela e devolve `username` e `password` sintéticos. O pai também tem um `GIT_CONFIG_GLOBAL` falso com um helper genérico e um `credential.http://127.0.0.1:<porta>.helper`, `GIT_CONFIG_PARAMETERS` com outro helper, `GH_TOKEN`, `GITHUB_TOKEN`, `GCM_*` e `GIT_ASKPASS`. O `.git/config` do repositório tem `http.http://127.0.0.1:<porta>/.extraHeader` com um `Authorization` sintético. O `git push` roda com `execFile` assíncrono (ou o servidor `node:http` em processo filho), nunca síncrono, com timeout de 10 s no `execFile`; no Windows o helper falso vai como `!node "<caminho>"`, com aspas, porque o caminho do repositório tem espaço e acento (R3-03). Controle: o `git push` com o ambiente do pai faz o servidor receber `Authorization` e grava a sentinela. Com `ambienteDoFilho()` (as duas camadas): o `git push` termina com código ≠ 0 em até 10 s, com stdin fechado e sem pergunta; o servidor não recebe nenhuma requisição; não há sentinela. Só com `neutralizarCredencial()`, o servidor pode receber requisições, mas nenhuma com `Authorization`, e não há sentinela. Só com `negarDestinoDePush()`, o servidor não recebe nenhuma requisição. As duas camadas são provadas cada uma sozinha.
    - **C2 (SSH):** um remoto `ssh://git@127.0.0.1:<porta fechada>/r.git`. O pai tem `GIT_SSH_COMMAND` e o repositório tem `core.sshCommand`, os dois apontando para `AT/fixtures/credencial/ssh-falso.js`, que grava uma sentinela; o pai também tem `SSH_AUTH_SOCK`, `GIT_SSH` e `SSH_ASKPASS`. Controle: o push do pai chama o `ssh-falso`. Com `ambienteDoFilho()`: código ≠ 0, nenhuma sentinela e o ambiente sem `SSH_AUTH_SOCK`, `GIT_SSH` nem `SSH_ASKPASS`. O mesmo vale para `git push ssh://...` com a URL escrita na hora.
    - **C3 (configuração efetiva):** com `ambienteDoFilho()`, no worktree, `git config --get-all credential.helper` e `git config --get-urlmatch credential.helper http://127.0.0.1:<porta>` voltam vazios. Também com o pai igual ao `process.env` real do executor do teste e o `HOME` real, `git config --show-origin --get-all credential.helper` volta vazio. Isso prova, na própria máquina, que o `manager` do Git for Windows, o `osxkeychain` ou o `libsecret` foram ignorados.
    - **C4 (`gh`):** o filho não tem `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` nem `GITHUB_ENTERPRISE_TOKEN`. O `GH_CONFIG_DIR` existe, está vazio, é recriado vazio se o teste o sujar antes de um novo início e não é o do pai nem o padrão do usuário. O `AT/fixtures/credencial/gh-falso.js`, que reproduz a ordem documentada de busca de token do `gh` (variáveis, depois `hosts.yml` no `GH_CONFIG_DIR`), diz "logado" com o pai e "não logado" com o filho. Se houver `gh` real no PATH, um caso extra roda `gh auth status` com o filho e espera código ≠ 0; sem `gh`, o caso fica pulado e registrado como lacuna para a T090.
    - **C5 (o agente continua trabalhando):** com `ambienteDoFilho()`, `git add` e `git commit` no worktree funcionam, com autor igual à identidade do pai; `git status`, `git diff` e `git log` saem com 0; `core.autocrlf` efetivo é o do pai; o `gitconfig-agente` não contém `credential`, `url.`, `http.`, `sshCommand`, `askPass`, `remote.` nem `include`.
    - **C6 (falha fechada):** com `git --version` injetado como 2.30, `iniciar` recusa com erro `contrato` e não chama o `spawn` do agente.
    - **C7 (herança de configuração por variável):** `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_0` e `GIT_CONFIG_VALUE_0` do pai, com um helper, não aparecem no filho; o `GIT_CONFIG_COUNT` do filho é só o do harness.
    - **C8 (configuração local que o ambiente não zera, R3-01):** (i) a leitura da configuração efetiva injetada devolve um `credential.*` helper ou `http.*.extraHeader` não zerado: `iniciar` recusa com erro `contrato`, cita só o nome da chave (nunca o valor) e não chama `spawn`; (ii) `remote.<nome>.url` ou `remote.<nome>.pushurl` com userinfo contendo senha ou token: `iniciar` recusa da mesma forma (falha fechada, decisão delegada de segurança por padrão; não é risco aceito); (iii) `url.<x>.pushInsteadOf` ou `insteadOf` local de prefixo mais longo: o push com `ambienteDoFilho()` continua falhando, sem cabeçalho `Authorization`.
  - **Aceite:** teste verde para o `claude-code` e o `credencial-filho.test.js` verde no Windows (máquina do dono) e no Linux (CI); os outros três adaptadores entram nas T061 a T063 reaproveitando `ambienteDoFilho()`; o que não fecha por ambiente está no ADR-0007.
  - **Depende de:** T011, T012, T013, T034.
- [ ] T061 [P] [engenheiro-claude] Adaptador `codex.js` (`codex exec`, `--json` em JSON Lines, `codex exec resume`) · RF-116, RF-129, RNF-107
  - **Teste vermelho:** `AT/adaptadores.contrato.test.js` (parametrizado com `codex`): quatro categorias e argv esperado; perfil restrito com sandbox que nega rede e push (ou a negação equivalente confirmada na T011); `iniciar` e `retomar` entregam ao filho exatamente o ambiente de `ambienteDoFilho()` nos dois perfis (o comportamento já está provado pelo `credencial-filho.test.js` da T060), sem `OPENAI_API_KEY` salvo chave escolhida.
  - **Aceite:** teste verde; fixture de cota marcada `sintetica` quando não houver real.
  - **Depende de:** T060.
- [ ] T062 [P] [engenheiro-claude] Adaptador `antigravity.js` (`agy -p`) com timeout por tarefa e transporte PTY como alternativa · RF-116, RF-129, RNF-107, risco `agy -p` travar
  - **Teste vermelho:** `AT/adaptadores.contrato.test.js` (parametrizado com `antigravity`): quatro categorias; silêncio acima do timeout classifica `desconhecido`; `iniciar` e `retomar` entregam ao filho exatamente o ambiente de `ambienteDoFilho()` nos dois perfis, mesmo com o pai tendo `GH_TOKEN`, `GITHUB_TOKEN`, `GCM_*`, `SSH_AUTH_SOCK` e helper de credencial (espião no `spawn` e no transporte PTY); se a T011 marcou `sem_flag`, essa é a barreira (o `credencial-filho.test.js` da T060 prova o comportamento), e o teste confere que a fixture está marcada e que o vetor está listado no ADR-0007; ambiente sem `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` e `GOOGLE_API_KEY`.
  - **Aceite:** teste verde.
  - **Depende de:** T060.
- [ ] T063 [P] [engenheiro-claude] Adaptador `copilot.js` (`-p`, `--allow-tool` para escopo, `--resume=<id>`; `--allow-all-tools` só com perfil amplo) · RF-116, RF-129, RNF-107, D-089
  - **Teste vermelho:** `AT/adaptadores.contrato.test.js` (parametrizado com `copilot`): quatro categorias; perfil restrito usa `--allow-tool` com escopo e nunca `--allow-all-tools`, e o argv traz `--deny-tool` para `git push`, `git remote` e `gh` (ou a negação equivalente da T011); o `--allow-tool` não cobre `git -c`, `env`, `ssh` nem `git` genérico; o servidor MCP do GitHub embutido no CLI fica desligado no perfil restrito (flag da T011; sem ela, ADR-0007); `iniciar` e `retomar` entregam exatamente o ambiente de `ambienteDoFilho()` nos dois perfis, sem chaves de API.
  - **Aceite:** teste verde.
  - **Depende de:** T060.
- [ ] T064 [engenheiro-claude] `A/executor.js`: um agente de execução por projeto, worktree `harness/<tarefa>` sob `<SDD_HARNESS_HOME>`, retentativas de `transitorio` (2, recuo crescente), alterações do agente em caminhos do harness revertidas e auditadas (`edicao_fora_da_api`); o agente nunca faz push · RF-118 (base), RF-129, RNF-107, D-088, D-089, ADR-0006
  - **Teste vermelho:** `AT/executor.test.js`: a tarefa roda em `harness/<tarefa>`; dois agentes no mesmo projeto não coexistem; edição de `.harness/` pelo agente é revertida e auditada; `transitorio` retenta 2 vezes e depois entrega. **Separação agente × harness (R2-03):** o executor recebe por injeção dois executores distintos, o `rodarAgente` (adaptador, com `ambienteDoFilho()`) e o `gitHarness` (processo pai). O assert vale só para o lado do agente: nenhuma permissão concedida ao agente (lista de permissão do adaptador) cobre `push`, `remote` ou `gh`, e nenhuma chamada git feita pelo executor em nome do agente (com o ambiente do filho) tem `push` no argv. `push` só pode aparecer nas listas de negação do agente e, a partir da T074, no `gitHarness` do passo pós-conclusão. O teste da T074 não precisa mudar este assert.
  - **Aceite:** teste verde; erro de caminho longo no Windows traz a sugestão `core.longpaths`.
  - **Depende de:** T035, T060.
- [ ] T065 [engenheiro-claude] `A/maquina-troca.js`: passos `handoff → commit → marcar_indisponivel → iniciar_proximo → avisar`, idempotentes e retomáveis; commit no branch `harness/<tarefa>` com trailer de idempotência, sem push · RF-118, RNF-109, D-084, D-085
  - **Teste vermelho:** `AT/maquina-troca.test.js`: ordem dos passos; queda simulada após cada passo retoma do seguinte sem duplicar commit (trailer) nem iniciar dois agentes; handoff acima de 200 linhas resumido antes de gravar.
  - **Aceite:** teste verde.
  - **Depende de:** T064.
- [ ] T066 [engenheiro-claude] Seleção do próximo agente: pula não selecionado, indisponível e o que acabou de esgotar; nenhum disponível leva a `bloqueada` e `resultado: "parado"`; erro não classificado como cota não troca (H4.d) · RF-119, H4.c, H4.d
  - **Teste vermelho:** `AT/maquina-troca.test.js`: os quatro casos de seleção; saída `desconhecido` não dispara troca.
  - **Aceite:** teste verde.
  - **Depende de:** T065.
- [ ] T067 [engenheiro-claude] Aviso de troca e redirecionamento: evento em até 5 s do relógio injetado com anterior, próximo, tarefa e motivo; mudar responsável de tarefa em andamento chama `parar()`, grava handoff e audita `redirecionamento` · RF-120, RF-121, H5.c
  - **Teste vermelho:** `AT/maquina-troca.test.js` e `AT/eventos.test.js` (parte do barramento interno): evento emitido dentro de 5 s; redirecionamento chama `parar()` e grava a linha de auditoria.
  - **Aceite:** teste verde.
  - **Depende de:** T066.
- [ ] T068 [engenheiro-claude] Rotas de agentes e execução (escolher agentes e ordem, delegar, redirecionar, iniciar, parar, perfil amplo por projeto com confirmação) · RF-116, RF-118, RF-121, RF-129, H4.a, RNF-103
  - **Teste vermelho:** `AT/servidor.test.js` (casos novos): só os agentes escolhidos aparecem; perfil amplo exige confirmação explícita, fica gravado no estado local e grava a linha `perfil_amplo` na auditoria (RF-129); mutação sem token recusada; `execFile` e `spawn` sempre com `shell: false`; habilitar o perfil amplo não muda o ambiente do filho (continua `ambienteDoFilho()`).
  - **Aceite:** teste verde; o texto do aviso de habilitação do perfil amplo e a exigência ou não de sandbox seguem a D-093 (MA-P9): sem sandbox na 0.9; o aviso de habilitação lista os vetores residuais do ADR-0007 e a habilitação fica auditada.
  - **Depende de:** T067, T043.

## Fase 7 · Gate de conclusão (F7)
- [ ] T070 [engenheiro-seguranca] Comandos de teste confirmados (`testes_permitidos`): lista confirmada pelo usuário, operador de shell recusado, comando novo exige confirmação, execução por `execFile` · ADR-0005, RF-124, Art. IV
  - **Teste vermelho:** `AT/gate-conclusao.test.js` (comandos): `npm test && curl ...`, `;`, `|`, `$(`, crase e redirecionamento recusados; comando fora da lista confirmada não roda; comando novo exige confirmação.
  - **Aceite:** teste verde.
  - **Depende de:** T034.
- [ ] T071 [engenheiro-claude] `A/gate-conclusao.js` (testes por código): roda os testes da tarefa no worktree, no commit avaliado; código ≠ 0 reprova sem chamar o motor · RF-124, H5.e
  - **Teste vermelho:** `AT/gate-conclusao.test.js`: teste com código ≠ 0 reprova e o motor gravado não é chamado; resultado gravado em `validacao` com o hash do commit.
  - **Aceite:** teste verde.
  - **Depende de:** T064, T070.
- [ ] T072 [engenheiro-claude] Avaliação dos critérios em sessão nova do principal: critério sem evidência reprova; validador igual ao principal vigente; no máximo 3 chamadas; principal sem cota deixa a tarefa em `em_validacao` com aviso e horário; plano alterado depois da aprovação impede concluir (H3.f) · RF-124, RNF-107, D-087
  - **Teste vermelho:** `AT/gate-conclusao.test.js`: critério sem evidência reprova; `validador` diferente do principal vigente é recusado; cota do principal esgotada mantém `em_validacao` com aviso; no máximo 3 chamadas; **aprovação inválida (hash de `spec.md` ou `plan.md` diferente do de `aprovacao.json`) mantém `em_validacao` com motivo `plano_alterado` e não grava `concluida`, mesmo com testes verdes e critérios atendidos (H3.f)**.
  - **Aceite:** teste verde.
  - **Depende de:** T051, T071.
- [ ] T073 [engenheiro-claude] Agente que grava `status: concluida` direto no arquivo da tarefa: autocorreção para `em_validacao` e auditoria `conclusao_invalida` ao ler ou ao reagir ao evento · RF-125, H5.f
  - **Teste vermelho:** `AT/tarefas.test.js` e `AT/gate-conclusao.test.js`: arquivo editado à mão com `concluida` sem `validacao` volta a `em_validacao` e dispara o gate; a CLI do pacote não grava `concluida`.
  - **Aceite:** teste verde.
  - **Depende de:** T072.
- [ ] T074 [engenheiro-seguranca] Passo pós-conclusão (RF-130, D-090 e D-092): depois de `concluida`, o harness faz **automaticamente, sem confirmação na interface**, `git push` do branch `harness/<tarefa>` e `gh pr create` com o resumo da validação; nunca merge, nunca push em outro branch, nunca `--force`; só o harness executa o passo (o agente de execução não, RF-129); a ação é registrada na auditoria como `integracao` · RF-130, RF-129, D-090, D-092, Art. IV, ADR-0006
  - **Teste vermelho:** `AT/executor.test.js` (pós-conclusão): ao gravar `concluida`, o passo dispara sozinho (nenhuma rota de confirmação é chamada); o argv do push, no `gitHarness`, é só `push <remoto> <commit avaliado>:refs/heads/harness/<tarefa>`, sem `--force`, e roda com o ambiente do pai, não com o de `ambienteDoFilho()`; nenhum argv contém `merge`; tarefa que não está `concluida` não faz push; falha do push ou do `gh` mantém a tarefa `concluida`, grava `integracao` com `resultado: "falhou"`, `retentavel: true` e `origem: "automatico"`, e emite o aviso.
  - **Teste vermelho da rota de repetir (R2-02):** `AT/servidor.test.js` e `AT/executor.test.js`, para `POST /api/tarefas/:id/integrar` (RF-130). Casos:
    - sem `X-Harness-Token`, com `Origin` estranho ou com `Host` estranho: recusada;
    - corpo com qualquer campo (por exemplo `{ branch }`): `400 validacao`;
    - tarefa não `concluida`: `409 transicao_invalida`;
    - plano alterado depois da aprovação: `409 sem_aprovacao` com `plano_alterado`;
    - ponta do branch diferente do commit avaliado: `409 transicao_invalida` com `commit_nao_validado`;
    - depois de push ok e PR falho: chama só o `gh`, e antes o `gh pr list --head harness/<tarefa> --state open`;
    - com PR aberto encontrado: reaproveita a URL sem `gh pr create`;
    - com tudo feito: `200` com `resultado: "ja_integrada"`, sem chamar `git` nem `gh`;
    - duas chamadas simultâneas: a segunda recebe `409 lock_ocupado`;
    - cada execução grava `integracao` com `origem: "repetir"`;
    - nenhuma rota de merge existe.
  - **Aceite:** teste verde; a interface mostra o aviso, o botão que chama a rota de repetir e o link do PR, sem pedir confirmação no passo automático; o merge não existe como ação do harness.
  - **Depende de:** T072, T036.

## Fase 8 · Eventos, telas e pacote (F8)
- [ ] T080 [engenheiro-claude] `A/eventos.js` e upgrade `/ws/eventos` no `A/servidor.js`: mesma autenticação da base (token na query, `Host`, `Origin`); eventos de tarefa, agente e troca · RF-128, RNF-103
  - **Teste vermelho:** `AT/eventos.test.js` e `AT/servidor.test.js`: `/ws/eventos` recusa sem token, com `Origin` estranho e com `Host` estranho; cliente autenticado recebe os eventos de tarefa, agente e troca emitidos pelos componentes.
  - **Aceite:** teste verde.
  - **Depende de:** T067.
- [ ] T081 [engenheiro-seguranca] Varredura final de rotas: toda rota nova do delta exige token em mutação; toda chamada a `execFile` e `spawn` com `shell: false` · RNF-103, RNF-107
  - **Teste vermelho:** `AT/servidor.test.js` (varredura): a lista de rotas é percorrida por reflexão do roteador e cada mutação sem token devolve 401 ou 403; uma varredura de código reprova `shell: true`.
  - **Aceite:** teste verde.
  - **Depende de:** T068, T074, T080.
- [ ] T082 [P] [desenvolvedor-site] Tela Projeto (listar, buscar, escolher GitHub, local ou novo; mostra o ativo e se tem `.harness/`) · RF-127, H6.a
  - **Teste vermelho:** `AT/app.test.js` (funções puras de `public/app.js`): estados vazio, carregando e erro da tela; navegação sem recarregar.
  - **Aceite:** teste verde; JS e CSS locais (CSP da base), tema escuro fixo, sem fonte nem script externo.
  - **Depende de:** T043, T081.
- [ ] T083 [P] [desenvolvedor-site] Tela Sessão principal (chat, indicador do modelo principal, quebrar em tarefas, revisar, aprovar e pular) · RF-127, H6.b
  - **Teste vermelho:** `AT/app.test.js`: estados vazio, carregando e erro; ação de aprovar só dispara a rota explícita.
  - **Aceite:** teste verde.
  - **Depende de:** T056, T081.
- [ ] T084 [P] [desenvolvedor-site] Tela Tarefas e agentes (tarefas por estado, responsável, critérios, último evento, handoff da tarefa ativa, avisos de troca ao vivo) · RF-127, RF-128, H6.c
  - **Teste vermelho:** `AT/app.test.js`: estados vazio, carregando e erro; evento de troca recebido atualiza a lista sem recarregar.
  - **Aceite:** teste verde.
  - **Depende de:** T068, T080.
- [ ] T085 [P] [desenvolvedor-site] Tela Memória e plano (índice da memória, abertura de cada fato, `spec.md`, `plan.md`, resultado da revisão, aprovação e desvios do contrato) · RF-127, RF-108, H6.d
  - **Teste vermelho:** `AT/app.test.js`: estados vazio, carregando e erro; desvio de contrato aparece com arquivo, campo e regra.
  - **Aceite:** teste verde.
  - **Depende de:** T036, T081.
- [ ] T086 [testador-integracao] Roteiro ponta a ponta local com motor e adaptadores gravados: projeto novo → grill → aprovação → quebra → execução → troca por cota → validação → concluída; mais o roteiro manual das quatro telas · RNF-105, RF-127 · Art. III
  - **Teste vermelho:** `AT/roteiro-ponta-a-ponta.test.js` (node:test) percorre o fluxo e afirma o estado final de `.harness/` e a auditoria; falha enquanto qualquer etapa não estiver ligada.
  - **Aceite:** teste verde offline; relatório do roteiro manual em `testing/reports/` salvo sem dado pessoal; `npm test --prefix apps/harness-ui` sem rede e sem CLIs instalados.
  - **Depende de:** T082, T083, T084, T085.
- [ ] T087 [desenvolvedor-site] Pacote: `P/scripts/build-dist.js` copia `modelos/` e `prompts/`; neutralidade do `dist/` (sem termos da pós, `D-0xx` nem "assinatura"); README com no máximo 5 passos; versão 0.9.0 em `package.json` do pacote e da app · RNF-104, RNF-105 · Art. VI, Art. VIII
  - **Teste vermelho:** `P/test/pacote.test.js` e `harness/testes/test_pacote_npm.py`: varrem `dist/**/modelos/**` e `dist/**/prompts/**` e reprovam termos da pós, `D-\d{3}` e "assinatura"; o README tem no máximo 5 passos numerados; versão `0.9.0`; `dist/` sem arquivo fora da lista de publicação.
  - **Aceite:** testes verdes; `npm pack --dry-run` lista só o esperado; a guarda reprova uma fixture com termo proibido.
  - **Depende de:** T086.

## Fase 9 · Verificação real e publicação (dependem do dono)
- [ ] T090 [DONO] Execução real: rodar o roteiro com o Claude Code como principal e pelo menos um segundo CLI instalado e logado; se possível, gravar uma cota esgotada real para trocar a fixture `sintetica` · RF-116, RF-118, RNF-107
  - **Aceite:** o dono confirma o resultado; o relatório separa falha real de lacuna de fixture sintética.
  - **Depende de:** T087.
- [ ] T091 [operador-harness] Push do branch `harness/sdd-harness-multiagente` e abertura do PR do projeto para `main`, dentro da skill `executar-tarefas` (D-047) e pelos gates de entrega (`gate_entrega.py` e `pre-push`); o merge é só do dono (D-062) e a revisão de código no PR é do CodeRabbit (D-075). Não é tarefa `[DONO]`: o dono só mergeia
  - **Aceite:** PR aberto para `main`, sem merge feito por agente; a esteira de segurança sem achado alto ou crítico; o dono é avisado de que o PR está pronto.
  - **Depende de:** T087.
- [ ] T092 [DONO] Publicação de `0.9.0` no npm (MA-P6, **pendente**: o dono ainda não decidiu; nada aqui assume o sim) · publicação é do dono
  - **Aceite:** só depois da resposta do dono à MA-P6.
  - **Depende de:** T091.

## Caminho crítico
T001 → T010 → T011 → T050 → T051 → T052 → T053 → T054 → T055 → T056 → T068 (com T060 a T067 em paralelo à F5) → T071 → T072 → T074 → T081 → T082..T085 → T086 → T087. A F2 (T020 a T024) e T012, T013 correm em paralelo com a F1; T040 a T043 correm em paralelo com a F5 e a F6; os adaptadores T061 a T063 e as quatro telas T082 a T085 são paralelos entre si.

## Cobertura requisito → tarefas → teste
| Requisito | Tarefas | Teste |
|---|---|---|
| RF-101 | T040, T043 | `projetos.test.js` |
| RF-102 | T041, T043 | `projetos.test.js` |
| RF-103 | T042, T043 | `projetos.test.js` |
| RF-104 | T031, T036 | `inicializar-harness.test.js`, `servidor.test.js` |
| RF-105 | T031 | `inicializar-harness.test.js` |
| RF-106 | T030 | `apontadores.test.js` |
| RF-107 | T032 | `memoria.test.js` |
| RF-108 | T020, T035, T036, T085 | `harness-store.test.js`, `servidor.test.js`, `app.test.js` |
| RF-109 | T052, T056 | `sessao-principal.test.js` |
| RF-110 | T053, T056 | `sessao-principal.test.js` |
| RF-111 | T053 | `sessao-principal.test.js` |
| RF-112 | T033, T036 | `plano.test.js`, `servidor.test.js` |
| RF-113 | T033 | `plano.test.js` |
| RF-114 | T054, T056 | `sessao-principal.test.js` |
| RF-115 | T034 | `tarefas.test.js` |
| RF-116 | T010, T011, T012, T060 a T063, T068, T090 | `adaptadores.contrato.test.js`, `agentes.test.js` |
| RF-117 | T055, T056 | `sessao-principal.test.js` |
| RF-118 | T064, T065, T068 | `maquina-troca.test.js`, `executor.test.js` |
| RF-119 | T066 | `maquina-troca.test.js` |
| RF-120 | T067 | `maquina-troca.test.js`, `eventos.test.js` |
| RF-121 | T067, T068 | `maquina-troca.test.js` |
| RF-122 | T050, T051 | `motor-chat.contrato.test.js` |
| RF-123 | T020, T036 | `harness-store.test.js`, `servidor.test.js` |
| RF-124 | T070, T071, T072 | `gate-conclusao.test.js` (inclui plano alterado, H3.f) |
| RF-125 | T034, T073 | `tarefas.test.js`, `gate-conclusao.test.js` |
| RF-126 | T034, T037 | `tarefas.test.js`, `cli-tarefa.test.js` |
| RF-127 | T082 a T086 | `app.test.js`, roteiro manual |
| RF-128 | T001, T080, T084 | `eventos.test.js`, `servidor.test.js` |
| RF-129 (perfil de permissão, D-089; neutralização de credencial, R2-01) | T011, T020, T060 a T064, T068 | `adaptadores.contrato.test.js`, `credencial-filho.test.js` (comportamento), `executor.test.js`, `servidor.test.js`, `harness-store.test.js` |
| RF-130 (pós-conclusão automática, D-090 e D-092; rota de repetir, R2-02) | T020, T074 | `executor.test.js`, `servidor.test.js`, `harness-store.test.js` |
| RNF-101 | T023, T024 | `segredos.test.js` |
| RNF-102 | T021, T022, T024 | `harness-store.test.js` |
| RNF-103 | T013, T036, T043, T056, T068, T074, T080, T081 | `servidor.test.js`, `perfis.test.js` |
| RNF-104 | T087 | `pacote.test.js`, `test_pacote_npm.py` |
| RNF-105 | T010, T011, T013, T050, T086, T087 (e toda a suíte) | `npm test` offline |
| RNF-106 | T035 | `auditoria.test.js` |
| RNF-107 | T051, T053, T054, T060 a T063, T064, T072, T081 | `sessao-principal.test.js`, `gate-conclusao.test.js`, `executor.test.js` |
| RNF-108 | T020, T032 | `memoria.test.js` |
| RNF-109 | T032, T037, T065 | `memoria.test.js`, `maquina-troca.test.js` |
| ADR-0005 comandos confirmados | T070 | `gate-conclusao.test.js` |
| ADR-0006 worktree | T064, T074 | `executor.test.js` |
| ADR-0007 credencial residual do agente | T011, T060 a T063, T068 | `credencial-filho.test.js`, `adaptadores.contrato.test.js` (vetor `sem_flag` listado no ADR) |
| D-090 e D-092 PR pós-conclusão | T074 | `executor.test.js` |

Histórias de usuário: H1 (T040 a T043), H2 (T031, T032, T023), H3 (T052 a T054, T033; H3.f na conclusão: T072), H4 (T060 a T068), H5 (T055, T067, T071 a T074), H6 (T082 a T085). Lacunas de cobertura: nenhuma de RF ou RNF; a lacuna conhecida é a cota esgotada real dos CLIs (fixture `sintetica` até T090) e o caso de `gh` real do `credencial-filho.test.js` (pulado sem `gh` no PATH, roda na T090); o resíduo de credencial no nível do SO está aceito no ADR-0007, com a MA-P9 respondida (D-093).
