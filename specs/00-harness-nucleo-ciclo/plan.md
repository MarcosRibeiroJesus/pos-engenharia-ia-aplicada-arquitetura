# Plano: Harness com núcleo completo no pacote e ciclo do agente observável

- **Spec:** `specs/00-harness-nucleo-ciclo/spec.md` · **Status:** aprovado pelo dono em 2026-12-27 (D-124)

## Verificação da constituição
| Artigo | Como o plano cumpre | Risco |
|---|---|---|
| I · SDD | projeto próprio no `estado.json`; código só na fase implementar | E1 e E4 também alteram `apps/harness-ui` e `packages/sdd-harness`, que pertencem ao projeto multiagente, ainda aberto |
| II · Dono | só a MA-P6 (publicação no npm) pendente | — |
| III · Testes | gravações reais sanitizadas, contrato único para os dois motores | versão da CLI muda os eventos |
| IV · Segurança | máscara antes de gravar, só local, menor privilégio por papel | segredo em formato desconhecido |
| V · Custo | sem nuvem; teto por execução em conexão paga | — |
| VI · Operável | menu, retenção e limpeza na CLI; README em 5 passos | — |
| VII · Certificação | loop, hooks, erros estruturados e proveniência | — |
| VIII · Privacidade | dados sintéticos nos testes; build reprova termo do repositório de origem | — |

## Arquitetura
```mermaid
flowchart LR
  UI["Chat e tarefas"] --> O["Orquestrador"]
  O -->|"papel, permissões, tetos"| M{"Motor"}
  M -->|"login do usuário"| CLI["Claude Code CLI\nstream-json"]
  M -->|"chave, Bedrock ou Vertex"| SDK["Agent SDK"]
  CLI --> N["Normalizador de eventos"]
  SDK --> N
  N --> X["Máscara"]
  X --> DB[("rastreio.sqlite\nlocal, com busca textual")]
  DB --> P["Painel de IA\naba Ciclo do agente"]
```

| Componente | Local | O que faz |
|---|---|---|
| Motor CLI | `apps/harness-ui/src/motor-chat/motor-cli.js` | troca a saída `json` por `stream-json` e lê linha a linha; a interface `enviar` continua igual e ganha `aoEvento` |
| Adaptadores | `apps/harness-ui/src/adaptadores/*.js` | saída em eventos (`stream-json` ou JSONL) e repasse do modelo, hoje ignorado |
| Execução paralela | `apps/harness-ui/src/executor.js` e `rotas-execucao.js` | troca a trava de um agente por uma fila com teto de 2 por agente, somando os projetos; estado por execução, não por projeto |
| Motor SDK | `apps/harness-ciclo/src/motor-sdk.js` | novo; dependência opcional, carregada só quando o papel usa chave, Bedrock ou Vertex |
| Normalizador | `apps/harness-ciclo/src/eventos.js` | converte os dois motores para o mesmo evento |
| Máscara | `apps/harness-ciclo/src/mascara.js` | aproveita as regras já testadas de `gravar-cli.js`; guarda o texto inteiro |
| Registro | `apps/harness-ciclo/src/registro.js` | segue `contratos/rastreio.sql`; evento e conteúdo na mesma transação; grava `rastreio.sqlite`, separado do banco do painel, que hoje promete não guardar texto |
| Painel | `apps/painel-ia/src/ciclo.js` e `public/` | lê o banco só para leitura; rotas de lista, linha do tempo e busca; nova aba |
| Comando entre agentes | `apps/harness-ciclo/src/mcp.js` | servidor MCP local que fala com o harness-ui pelo token da sessão |
| Núcleo | `packages/sdd-harness/conteudo.json` e `scripts/build-dist.js` | manifesto do que entra, generalização e verificação |
| Bootstrap | `apps/harness-ui/src/workspaces.js` | instala o núcleo sem sobrescrever arquivos do usuário |

## Decisões técnicas (ADRs)
- **ADR-0001 · Uma interface, dois motores.** O Agent SDK não pode usar a assinatura, e a CLI pode, com o login do próprio usuário. Rejeitado: só SDK, que exigiria chave de todos. (1.1, 1.5)
- **ADR-0002 · Permissão definida antes da execução.** Lista de ferramentas por papel nas flags da CLI e nas opções do SDK, com hook `PreToolUse` no SDK. Rejeitado: `canUseTool` como única trava, porque ele não é chamado para ferramenta já liberada. (1.4, 1.5)
- **ADR-0003 · Banco de rastreio separado, com busca FTS5 do SQLite.** Sem dependência nova. Rejeitado: serviço externo de observabilidade, que tiraria conteúdo da máquina. (5.3, 5.6)
- **ADR-0004 · Máscara na entrada.** Rejeitado: mascarar só na tela, porque o segredo já estaria no disco. (5.6)
- **ADR-0006 · Comando por servidor MCP local.** Rejeitado: o Claude chamar as outras CLIs direto pelo Bash, que pularia permissão, registro, fila e aba. (1.2, 1.3, 2.1, 2.2)
- **ADR-0005 · Manifesto de conteúdo do pacote.** Rejeitado: lista fixa no build, que foi como o núcleo ficou de fora sem ninguém notar. (1.4, 3.6)

## Entregas
| Entrega | Conteúdo | Pronta quando |
|---|---|---|
| **E1 · Base** | gravação real dos eventos dos quatro agentes, adaptadores em modo de eventos e com `--model`, normalizador, máscara, registro | RF-210, 212 a 215, 218 a 220, 231 e RNF-210 e 212 verdes |
| **E2 · Comando entre agentes** | servidor MCP, execução paralela no projeto e entre projetos, fila, aba por execução | RF-230, 232 a 236 e RNF-230 verdes; roteiro real com Claude comandando os agentes disponíveis |
| **E3 · Painel** | quadro de execuções por projeto, agente e modelo com tokens ou valor; aba Ciclo do agente, busca, tempo real, menu de retenção | RF-216, 217, 221, RNF-211 e 213 verdes |
| **E4 · Agent SDK** | motor SDK e contrato comum | RF-211 verde com gravações |
| **E5 · Núcleo** | manifesto, generalização, bootstrap, menu na CLI | RF-201 a 204, RNF-201 e 202 verdes |

Cada entrega é um PR a partir do `main`. O branch de integração `v0.9` precisa ser mergeado antes, porque os arquivos alterados só existem nele.

## Estratégia de testes
- **Ciclo:** gravações reais sanitizadas da CLI (sucesso, erro de ferramenta, negação, teto, interrupção). O que não puder ser provocado entra como `sintetica`.
- **Contrato do banco:** já verificado por `contratos/verificar.mjs` no Windows, com SQLite 3.51.3; vira teste da E1 e roda também no Linux.
- **SDK:** mensagens gravadas ou sintéticas marcadas. O comportamento real com chave fica sem validação, registrado no ADR-0001.
- **Máscara:** lista de segredos sintéticos, com busca no arquivo do banco, no WAL e no índice.
- **Painel:** rotas, acesso sem token negado, conteúdo com HTML exibido como texto.
- **Núcleo:** bootstrap em repositório vazio e em repositório já configurado, no Windows e no Linux.
- **Antes da E5:** corrigir os testes que já falham no Windows (banco aberto e link simbólico).
- **Matriz regra → teste:** `specs/00-harness-nucleo-ciclo/matriz.md`, na fase tarefas.

## Cloud comparativa
Não se aplica: ferramenta local, sem infraestrutura.

## Custo
- Infraestrutura: US$ 0. Não há apply nem destroy.
- Pela CLI: consome o limite da assinatura do usuário. A gravação real da E1 usa poucas execuções curtas.
- Pelo Agent SDK: cobrado por uso, com teto obrigatório por execução. O teto do SDK é uma estimativa e pode passar um pouco do valor.

## Riscos
| Risco | Efeito | Tratamento |
|---|---|---|
| Nova versão da CLI muda os eventos | passos somem | evento desconhecido é guardado como `desconhecido` e contado; teste de contrato por versão |
| Máscara não reconhece um segredo | segredo no disco local | arquivo restrito ao usuário e comando para apagar; pesa mais com retenção indeterminada |
| Terminais abertos à mão nas abas | não passam pelo orquestrador | ficam com a leitura atual de transcripts, sem conteúdo |
| O teto de turnos não aparece na ajuda da CLI 2.1.358 | loop longo na assinatura | teto de custo e de tempo da CLI; contagem de turnos pelos eventos, com encerramento |
| Antigravity no perfil restrito roda em modo de plano | pode não conseguir editar arquivos | confirmar na gravação real; se não editar, só recebe tarefa de leitura ou exige o perfil amplo |
| Vários agentes ao mesmo tempo | limite de uso acaba antes e há conflito na integração | fila com teto, worktree por tarefa e integração uma por vez |
| Banco cresce | busca lenta | tamanho do banco visível no menu, prazo opcional e teste de desempenho |

## Fontes
- https://code.claude.com/docs/en/headless (formato `stream-json`), lida em 2026-12-27
- https://code.claude.com/docs/en/agent-sdk/hooks e https://code.claude.com/docs/en/agent-sdk/typescript (hooks, `canUseTool`, tetos), lidas em parte em 2026-12-27
- https://code.claude.com/docs/en/agent-sdk/overview (login de terceiros), lida em 2026-12-27
- `claude --help` 2.1.358 e `specs/00-sdd-harness-multiagente/flags-confirmadas.md`
