# Matriz requisito → teste (`00-sdd-harness-multiagente`)

Fase planejar: os testes abaixo são os previstos pelo plano (arquivos em `apps/harness-ui/test/` salvo indicação). A fase tarefas acrescenta a coluna da tarefa. Requisito sem teste = falha (Art. III).

| Requisito | Teste previsto | Caso que prova | Fase |
|---|---|---|---|
| RF-101 fontes normalizadas | `projetos.test.js` | API da base e `gh repo list --json` gravados devolvem a mesma lista normalizada | F4 |
| RF-102 projeto novo | `projetos.test.js` | nome inválido recusado antes de qualquer comando; `gh repo create` com `--private` por padrão e sem `--push`; nenhum token em `.git/config` nem no argv; falha remota mantém `remoto: null` | F4 |
| RF-103 estado por projeto | `projetos.test.js` | ativar A, B, A: mesmo `session_id`; hash de `.harness/` de A inalterado; pasta `0700`, arquivos `0600` (POSIX) | F4 |
| RF-104 inicialização explícita | `servidor.test.js`, `inicializar-harness.test.js` | ativar projeto sem `.harness/` não cria nada; só a rota com `confirmar: true` cria | F3 |
| RF-105 estrutura | `inicializar-harness.test.js` | todos os arquivos do contrato e `.gitignore` com `.lock` e `tmp/` | F3 |
| RF-106 apontadores | `apontadores.test.js` | inicializar duas vezes gera o mesmo arquivo; fora do bloco intacto byte a byte (LF e CRLF) | F3 |
| RF-107 fato de memória | `memoria.test.js` | fato e linha do `INDEX.md` na mesma operação; `substitui` arquiva o antigo | F3 |
| RF-108 leitura consistente | `harness-store.test.js`, `servidor.test.js` | arquivo fora do contrato gera desvio `{ arquivo, campo, regra }` em `GET /api/harness` | F2/F3 |
| RF-109 contexto | `sessao-principal.test.js` | caminho fora do repositório (`..`, absoluto, link simbólico) recusado | F5 |
| RF-110 grill | `sessao-principal.test.js` | com motor gravado, a 2ª pergunta só sai depois de responder ou pular a 1ª; `grill.md` em ordem | F5 |
| RF-111 artefatos | `sessao-principal.test.js` | `plan/spec.md` e `plan/plan.md` gravados pela API do store | F5 |
| RF-112 aprovação | `plano.test.js`, `servidor.test.js` | só a rota explícita grava; SHA-256 corretos | F3 |
| RF-113 pulos | `plano.test.js` | pular contexto, grill e ambos registra `etapas_puladas` com data | F3 |
| RF-114 revisão | `sessao-principal.test.js` | saída fora do esquema refeita até 2 vezes com o erro no prompt; depois `falhou` e aprovação registra `revisao: "falhou"` | F5 |
| RF-115 gate de início | `tarefas.test.js` | sem aprovação ou com hash diferente, `pendente → em_andamento` recusado (`sem_aprovacao`) | F3 |
| RF-116 adaptadores | `adaptadores.contrato.test.js` | os quatro adaptadores com `ok`, `cota_esgotada`, `auth`, `desconhecido`; faltar um reprova; argv sem shell | F1/F6 |
| RF-117 tarefas pelo principal | `sessao-principal.test.js` | proposta inválida no esquema não é gravada e volta em `recusadas` | F5 |
| RF-118 máquina de troca | `maquina-troca.test.js` | ordem dos passos; queda simulada após cada passo retoma do seguinte sem duplicar commit (trailer) nem iniciar dois agentes | F6 |
| RF-119 seleção do próximo | `maquina-troca.test.js` | pula não selecionado, indisponível e o que acabou de esgotar; nenhum → `bloqueada` e `resultado: "parado"` | F6 |
| RF-120 aviso | `maquina-troca.test.js`, `eventos.test.js` | evento emitido em até 5 s do relógio injetado após a classificação, com anterior, próximo, tarefa e motivo | F6 |
| RF-121 redirecionamento | `maquina-troca.test.js` | mudar responsável de tarefa em andamento chama `parar()`, grava handoff e audita `redirecionamento` | F6 |
| RF-122 motor do chat | `motor-chat.contrato.test.js` | 2º envio usa o `session_id` do 1º; `--json-schema` com esquema; filho sem `ANTHROPIC_API_KEY` mesmo com ela no pai; fila serial por projeto | F5 |
| RF-123 papéis | `harness-store.test.js` (esquema), `servidor.test.js` | config sem principal, com dois principais ou com principal fora do Claude Code recusada | F3 |
| RF-124 gate de conclusão | `gate-conclusao.test.js` | teste com código ≠ 0 reprova sem chamar o motor; critério sem evidência reprova; comando fora da lista confirmada não roda; validador = principal vigente | F7 |
| RF-125 autocorreção | `tarefas.test.js` | `concluida` sem validação volta a `em_validacao` e audita `conclusao_invalida` | F3 |
| RF-126 mudanças pela API | `tarefas.test.js`, `packages/sdd-harness/test/cli-tarefa.test.js` | transição fora da tabela recusada; CLI não grava `concluida` | F3 |
| RF-127 quatro telas | `app.test.js` (funções puras de `public/app.js`), roteiro manual da fase verificar | estados vazio, carregando e erro em cada tela; navegação sem recarregar | F8 |
| RF-128 eventos ao vivo | `eventos.test.js`, `servidor.test.js` | `/ws/eventos` recusa sem token, com `Origin` ou `Host` estranho; recebe eventos de tarefa, agente e troca | F8 |
| RNF-101 segredos | `segredos.test.js` | um exemplo sintético por padrão recusado; nenhum arquivo nem temporário no disco; `env:`/`cofre:` aceitos | F2 |
| RNF-102 atômico e lock | `harness-store.test.js` | dois processos concorrentes: JSON final válido e igual a uma versão; leitor nunca vê parcial; lock velho com pid morto tomado e auditado; `lock_ocupado` após 10 s | F2 |
| RNF-103 segurança herdada | `servidor.test.js`, `perfis.test.js` | toda rota nova exige token em mutação; `execFile`/`spawn` com `shell: false`; shim `.cmd` resolvido para `node <entrada.js>` | F8/F6 |
| RNF-104 neutralidade | `packages/sdd-harness/test/pacote.test.js`, `harness/testes/test_pacote_npm.py` | `dist/` (inclusive `modelos/` e `prompts/`) sem termos da pós, `D-0xx` nem "assinatura" | F8 |
| RNF-105 testes offline | toda a suíte | `npm test` sem rede e sem CLIs instalados (CI sem os binários) | todas |
| RNF-106 auditoria só de acréscimo | `auditoria.test.js` | reescrita recusada; arquivo com menos linhas que no `HEAD` vira desvio | F3 |
| RNF-107 custo | `sessao-principal.test.js`, `gate-conclusao.test.js`, `executor.test.js` | no máximo 3 chamadas por operação estruturada; 2 retentativas de transitório; nenhuma chamada sem ação ou evento | F5/F6/F7 |
| RNF-108 proveniência | `memoria.test.js` | fato sem `fonte` ou `data` recusado; fato do modelo com `certeza: inferido` | F3 |
| RNF-109 tamanho de contexto | `memoria.test.js`, `maquina-troca.test.js` | uma linha por fato no índice; handoff acima de 200 linhas recusado ou resumido antes de gravar | F3/F6 |
| ADR-0005 comandos confirmados | `gate-conclusao.test.js` | operador de shell recusado; comando novo exige confirmação | F7 |
| ADR-0006 worktree | `executor.test.js` | tarefa roda em `harness/<tarefa>`; alterações do agente em caminhos do harness revertidas e auditadas | F6 |
