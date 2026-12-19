# Matriz requisito → teste (`00-sdd-harness-multiagente`)

Fase planejar: os testes abaixo são os previstos pelo plano (arquivos em `apps/harness-ui/test/` salvo indicação). A coluna Tarefas (fase tarefas) liga cada requisito às tarefas de `tasks.md`. Requisito sem teste = falha (Art. III).

| Requisito | Teste previsto | Caso que prova | Tarefas | Fase |
|---|---|---|---|---|
| RF-101 fontes normalizadas | `projetos.test.js` | API da base e `gh repo list --json` gravados devolvem a mesma lista normalizada | T040, T043 | F4 |
| RF-102 projeto novo | `projetos.test.js` | nome inválido recusado antes de qualquer comando; `gh repo create` com `--private` por padrão e sem `--push`; nenhum token em `.git/config` nem no argv; falha remota mantém `remoto: null` | T041, T043 | F4 |
| RF-103 estado por projeto | `projetos.test.js` | ativar A, B, A: mesmo `session_id`; hash de `.harness/` de A inalterado; pasta `0700`, arquivos `0600` (POSIX) | T042, T043 | F4 |
| RF-104 inicialização explícita | `servidor.test.js`, `inicializar-harness.test.js` | ativar projeto sem `.harness/` não cria nada; só a rota com `confirmar: true` cria | T031, T036 | F3 |
| RF-105 estrutura | `inicializar-harness.test.js` | todos os arquivos do contrato e `.gitignore` com `.lock` e `tmp/` | T031 | F3 |
| RF-106 apontadores | `apontadores.test.js` | inicializar duas vezes gera o mesmo arquivo; fora do bloco intacto byte a byte (LF e CRLF) | T030 | F3 |
| RF-107 fato de memória | `memoria.test.js` | fato e linha do `INDEX.md` na mesma operação; `substitui` arquiva o antigo | T032 | F3 |
| RF-108 leitura consistente | `harness-store.test.js`, `servidor.test.js` | arquivo fora do contrato gera desvio `{ arquivo, campo, regra }` em `GET /api/harness` | T020, T035, T036, T085 | F2/F3 |
| RF-109 contexto | `sessao-principal.test.js` | caminho fora do repositório (`..`, absoluto, link simbólico) recusado | T052, T056 | F5 |
| RF-110 grill | `sessao-principal.test.js` | com motor gravado, a 2ª pergunta só sai depois de responder ou pular a 1ª; `grill.md` em ordem | T053, T056 | F5 |
| RF-111 artefatos | `sessao-principal.test.js` | `plan/spec.md` e `plan/plan.md` gravados pela API do store | T053 | F5 |
| RF-112 aprovação | `plano.test.js`, `servidor.test.js` | só a rota explícita grava; SHA-256 corretos | T033, T036 | F3 |
| RF-113 pulos | `plano.test.js` | pular contexto, grill e ambos registra `etapas_puladas` com data | T033 | F3 |
| RF-114 revisão | `sessao-principal.test.js` | saída fora do esquema refeita até 2 vezes com o erro no prompt; depois `falhou` e aprovação registra `revisao: "falhou"` | T054, T056 | F5 |
| RF-115 gate de início | `tarefas.test.js` | sem aprovação ou com hash diferente, `pendente → em_andamento` recusado (`sem_aprovacao`) | T034 | F3 |
| RF-116 adaptadores | `adaptadores.contrato.test.js` | os quatro adaptadores com `ok`, `cota_esgotada`, `auth`, `desconhecido`; faltar um reprova; argv sem shell | T010-T012, T060-T063, T068, T090 | F1/F6 |
| RF-117 tarefas pelo principal | `sessao-principal.test.js` | proposta inválida no esquema não é gravada e volta em `recusadas` | T055, T056 | F5 |
| RF-118 máquina de troca | `maquina-troca.test.js` | ordem dos passos; queda simulada após cada passo retoma do seguinte sem duplicar commit (trailer) nem iniciar dois agentes | T064, T065, T068 | F6 |
| RF-119 seleção do próximo | `maquina-troca.test.js` | pula não selecionado, indisponível e o que acabou de esgotar; nenhum → `bloqueada` e `resultado: "parado"` | T066 | F6 |
| RF-120 aviso | `maquina-troca.test.js`, `eventos.test.js` | evento emitido em até 5 s do relógio injetado após a classificação, com anterior, próximo, tarefa e motivo | T067 | F6 |
| RF-121 redirecionamento | `maquina-troca.test.js` | mudar responsável de tarefa em andamento chama `parar()`, grava handoff e audita `redirecionamento` | T067, T068 | F6 |
| RF-122 motor do chat | `motor-chat.contrato.test.js` | 2º envio usa o `session_id` do 1º; `--json-schema` com esquema; filho sem `ANTHROPIC_API_KEY` mesmo com ela no pai; fila serial por projeto | T050, T051 | F5 |
| RF-123 papéis | `harness-store.test.js` (esquema), `servidor.test.js` | config sem principal, com dois principais ou com principal fora do Claude Code recusada | T020, T036 | F3 |
| RF-124 gate de conclusão | `gate-conclusao.test.js` | teste com código ≠ 0 reprova sem chamar o motor; critério sem evidência reprova; comando fora da lista confirmada não roda; validador = principal vigente; aprovação com hash diferente mantém `em_validacao` (`plano_alterado`, H3.f) | T070-T072 | F7 |
| RF-125 autocorreção | `tarefas.test.js` | `concluida` sem validação volta a `em_validacao` e audita `conclusao_invalida` | T034, T073 | F3 |
| RF-126 mudanças pela API | `tarefas.test.js`, `packages/sdd-harness/test/cli-tarefa.test.js` | transição fora da tabela recusada; CLI não grava `concluida` | T034, T037 | F3 |
| RF-127 quatro telas | `app.test.js` (funções puras de `public/app.js`), roteiro manual da fase verificar | estados vazio, carregando e erro em cada tela; navegação sem recarregar | T082-T086 | F8 |
| RF-128 eventos ao vivo | `eventos.test.js`, `servidor.test.js` | `/ws/eventos` recusa sem token, com `Origin` ou `Host` estranho; recebe eventos de tarefa, agente e troca | T001, T080, T084 | F8 |
| RF-129 perfil de permissão (D-089) e neutralização de credencial (R2-01) | `adaptadores.contrato.test.js`, `credencial-filho.test.js`, `executor.test.js`, `servidor.test.js` | lista de permissão do restrito sem `push`, `remote`, `gh`, `git -c`, `env` nem `ssh`, e negação de `git push`, `git remote` e `gh`; MCP do usuário desligado no restrito; `--allow-all-tools` só com perfil amplo habilitado e auditado (`perfil_amplo`); **comportamento**, com o git real e controle positivo: com `ambienteDoFilho()` o push HTTP e SSH para `127.0.0.1` falha sem pergunta, o servidor não recebe `Authorization`, o helper e o `ssh` falsos não são chamados, `credential.helper` efetivo vazio (inclusive com a configuração real da máquina), `gh` sem login e commit local funcionando; git abaixo de 2.32 recusa iniciar; cada adaptador entrega ao filho exatamente `ambienteDoFilho()`; o agente nunca tem `push` em permissão concedida | T011, T020, T060-T064, T068 | F6 |
| RF-130 pós-conclusão automática (D-090, D-092) e rota de repetir (R2-02) | `executor.test.js`, `servidor.test.js`, `harness-store.test.js` | push só do refspec `<commit avaliado>:refs/heads/harness/<tarefa>`, com o ambiente do pai, sem `--force`, sem `merge`; dispara sozinho depois de `concluida`; falha mantém `concluida` e audita `integracao` retentável; `POST /api/tarefas/:id/integrar` exige token, recusa corpo, tarefa não `concluida`, plano alterado e commit não validado, retoma do passo que falhou, reaproveita PR aberto, devolve `ja_integrada` sem chamar nada e dá `409 lock_ocupado` na chamada simultânea | T020, T036, T074 | F7 |
| RNF-101 segredos | `segredos.test.js` | um exemplo sintético por padrão recusado; nenhum arquivo nem temporário no disco; `env:`/`cofre:` aceitos | T023, T024 | F2 |
| RNF-102 atômico e lock | `harness-store.test.js` | dois processos concorrentes: JSON final válido e igual a uma versão; leitor nunca vê parcial; lock velho com pid morto tomado e auditado; `lock_ocupado` após 10 s | T021, T022, T024 | F2 |
| RNF-103 segurança herdada | `servidor.test.js`, `perfis.test.js` | toda rota nova exige token em mutação; `execFile`/`spawn` com `shell: false`; shim `.cmd` resolvido para `node <entrada.js>` | T013, T036, T043, T056, T068, T074, T080, T081 | F8/F6/F7 |
| RNF-104 neutralidade | `packages/sdd-harness/test/pacote.test.js`, `harness/testes/test_pacote_npm.py` | `dist/` (inclusive `modelos/` e `prompts/`) sem termos da pós, `D-0xx` nem "assinatura" | T087 | F8 |
| RNF-105 testes offline | toda a suíte | `npm test` sem rede e sem CLIs instalados (CI sem os binários) | T010, T011, T013, T050, T086, T087 | todas |
| RNF-106 auditoria só de acréscimo | `auditoria.test.js` | reescrita recusada; arquivo com menos linhas que no `HEAD` vira desvio | T035 | F3 |
| RNF-107 custo | `sessao-principal.test.js`, `gate-conclusao.test.js`, `executor.test.js` | no máximo 3 chamadas por operação estruturada; 2 retentativas de transitório; nenhuma chamada sem ação ou evento; filho dos quatro adaptadores sem `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY` e equivalentes (salvo conexão por chave escolhida) | T051, T053, T054, T060-T064, T072, T081 | F5/F6/F7 |
| RNF-108 proveniência | `memoria.test.js` | fato sem `fonte` ou `data` recusado; fato do modelo com `certeza: inferido` | T020, T032 | F3 |
| RNF-109 tamanho de contexto | `memoria.test.js`, `maquina-troca.test.js` | uma linha por fato no índice; handoff acima de 200 linhas recusado ou resumido antes de gravar | T032, T037, T065 | F3/F6 |
| ADR-0005 comandos confirmados | `gate-conclusao.test.js` | operador de shell recusado; comando novo exige confirmação | T070 | F7 |
| ADR-0006 worktree | `executor.test.js` | tarefa roda em `harness/<tarefa>`; alterações do agente em caminhos do harness revertidas e auditadas | T064, T074 | F6 |
| ADR-0007 credencial residual do agente | `credencial-filho.test.js`, `adaptadores.contrato.test.js` | o que fecha por ambiente é provado por comportamento; o vetor `sem_flag` e os vetores do perfil amplo que não fecham por ambiente estão listados no ADR (risco aceito, MA-P9 respondida (D-093)) | T011, T060-T063, T068 | F6 |
