# Spec: Harness com núcleo completo no pacote e ciclo do agente observável

- **Projeto:** `00-harness-nucleo-ciclo` · **Tipo:** plataforma (ferramenta local, sem infraestrutura AWS)
- **Decisões do dono:** D-118 (tudo que não é 100% específico da pós entra no pacote), D-119 (a CLI ou o Agent SDK executam o ciclo; o orquestrador controla e registra) D-120 (conteúdo mascarado, local e pesquisável), D-121 (formato imposto pelo SQLite), D-122 (Claude comanda outros agentes, com modelo por agente e em paralelo) D-123 (dados de todos os agentes, retenção indeterminada configurável) e D-124 (2 execuções por agente, quadro de execuções no painel e plano aprovado)
- **Artigos da constituição:** I, II, III, IV, V, VI, VII, VIII

## Problema e objetivo
1. O pacote leva a interface e o painel, mas não os hooks, as skills, os especialistas nem o menu.
2. O chat chama a CLI e recebe só a resposta final. O orquestrador não sabe quais ferramentas foram pedidas, executadas ou negadas, e nada disso pode ser pesquisado.

O objetivo é um pacote completo, em que cada execução do Claude feita pelo orquestrador possa ser acompanhada, pesquisada e explicada no painel de IA.

## Histórias
- **H1:** como dono, quero ver cada passo de uma execução, para saber o que o Claude pediu e o que aconteceu.
- **H2:** como dono, quero pesquisar por texto, ferramenta, modelo, erro e período, para achar uma falha sem abrir transcrições.
- **H3:** como usuário do pacote, quero o harness inteiro instalado no meu repositório sem perder a minha configuração.

## Regra de inclusão
Entra todo item do harness com algum uso fora deste repositório. Item misto entra com a parte específica removida ou transformada em configuração. Só fica fora o item sem nenhum uso fora daqui, e cada exclusão tem motivo escrito.

| Grupo | Entra | Fica fora (motivo) |
|---|---|---|
| Scripts de `harness/` | todos os `.py` de execução, `init.sh`, `agentes.json`, `harness.config.json`, `modelos/` | `estado.json`, `progresso.md`, `uso/`, `gravacoes/` (dados deste repositório; o pacote cria versões vazias) |
| Hooks | todos os de `.claude/hooks/` e `.githooks/`, com o registro equivalente ao de `.claude/settings.json` | nenhum |
| Regras | todas as de `.claude/rules/` | nenhuma |
| Skills | todas as demais, generalizadas | `plataforma-agentes` (descreve só a plataforma `00` deste repositório) e `site-projeto` (descreve só o site deste repositório) |
| Especialistas | todos os demais, generalizados; `engenheiro-ml` e `engenheiro-mcp` perdem o vínculo com um projeto | `engenheiro-visao-web` (feito só para um projeto) e `desenvolvedor-site` (feito só para o site deste repositório) |
| Evals | avaliador e casos | gravações locais |
| Uso de tokens | `scripts/uso/uso.py` | `docs/uso/` (dados) |
| MCP `pos-grafo` | busca de decisões (`buscar_decisoes`, `obter_decisao`), com nome neutro | extração de aulas e o grafo do curso |
| Workflows | `harness.yml`, `evals-harness.yml`, `seguranca.yml`, `expirar-infra.yml` e `smoke-floci.yml`, como modelos | os da plataforma `00`, `pages.yml`, `infra-conta.yml` e `painel-ia.yml` (operam só este repositório) |
| Manuais | `AGENTS.md`, constituição e templates SDD, generalizados | `CLAUDE.md` deste repositório (o pacote traz um modelo próprio) |

## Requisitos do núcleo
- **RF-201 (Manifesto de conteúdo):** um manifesto versionado classifica cada item do harness como `incluir`, `generalizar` ou `excluir`, com motivo obrigatório em `excluir`.
  - **Critério de aceite:** o teste falha se um script, hook, regra, skill, especialista, caso de eval ou workflow existir no repositório sem linha no manifesto, e se um item `incluir` ou `generalizar` não estiver no `dist/`.
- **RF-202 (Bootstrap completo):** `sdd-harness bootstrap` instala os itens do pacote no repositório de destino e ativa os hooks do git.
  - **Critério de aceite:** num repositório git vazio, depois do bootstrap, `estado.py validar` sai com código 0, `sincronizar_agentes.py` gera todos os especialistas do pacote e `gate_sdd.py` nega a edição de código de um projeto antes da fase `implementar`.
- **RF-203 (Não destruir o que existe):** nenhum arquivo do usuário é sobrescrito; em `.claude/settings.json` existente, só se acrescentam os hooks que faltam, e um `core.hooksPath` já configurado não é trocado.
  - **Critério de aceite:** rodar o bootstrap duas vezes não muda nada na segunda; com `settings.json` e hooks prévios, as chaves originais continuam iguais e o conflito é informado.
- **RF-204 (Menu na CLI):** `sdd-harness configurar` abre o menu de `configuracao.py` no repositório ativo; os gates da constituição continuam travados.
  - **Critério de aceite:** o comando troca o modo de execução num repositório criado pelo bootstrap e recusa desligar `gate_sdd` e `gate_execucao`.
- **RNF-201 (Neutralidade ampliada):** a verificação do build também reprova nome do dono em texto de regra, disciplina, aula, nome dos projetos deste repositório e link de sessão. O campo `author`, a licença e o nome do pacote são exceções declaradas.
  - **Critério de aceite:** uma fixture com cada termo proibido reprova o build, e o `dist/` real passa.
- **RNF-202 (Funciona sem este repositório):** nenhum hook ou script do pacote depende do branch de memória, de variável ou de serviço externo para não travar.
  - **Critério de aceite:** num repositório sem remoto, os hooks terminam sem exceção em Windows e Linux.

## Requisitos do ciclo
Responsabilidade do orquestrador, pela D-119: iniciar, limitar, autorizar, acompanhar, registrar e encerrar. A execução da ferramenta é da CLI ou do Agent SDK.

| Passo pedido pelo dono | Quem executa | O que o orquestrador faz |
|---|---|---|
| Envio das mensagens | orquestrador envia ao motor | registra mensagem, modelo e sessão |
| Pedido de ferramenta | Claude | identifica, liga ao id da chamada e registra |
| Execução da ferramenta | CLI ou Agent SDK | define antes o que é permitido e registra a negação |
| Retorno do resultado | CLI ou Agent SDK | registra resultado, duração e erro |
| Histórico | CLI ou Agent SDK, na sessão retomável | guarda a sessão e a cópia mascarada |
| Continuação até concluir | CLI ou Agent SDK | aplica os tetos e registra o motivo do fim |

- **RF-210 (Eventos do ciclo):** o motor entrega os passos enquanto a execução acontece. **Aceite:** uma gravação real com duas ferramentas gera, em ordem, mensagem, pedido, resultado e fim, cada resultado ligado ao seu pedido.
- **RF-211 (Dois motores, um formato):** a CLI (login do próprio usuário) e o Agent SDK (chave, Bedrock ou Vertex) produzem os mesmos eventos. **Aceite:** o mesmo teste de contrato passa nos dois.
- **RF-212 (Permissão e tetos):** ferramentas, turnos e custo seguem o papel (D-108, limites por papel). **Aceite:** ferramenta fora da lista não executa e aparece como negada; o teto de custo ou de tempo encerra a execução com o motivo.
- **RF-213 (Fim explícito):** o fim vem do evento final do motor, nunca do texto da resposta. **Aceite:** processo morto no meio vira `interrompida`, nunca `concluída`.
- **RF-214 (Retomada):** a sessão retomada continua a mesma linha do tempo. **Aceite:** duas execuções da mesma sessão aparecem ligadas.
- **RF-215 (Registro):** cada passo guarda execução, ordem, sessão, projeto, tarefa, papel, modelo, ferramenta, servidor MCP, duração, tokens, custo, erro e conteúdo mascarado. Valor não informado pelo motor fica `nao-medido`.
- **RF-218 (Formato imposto pelo banco):** o contrato é `contratos/rastreio.sql`; tipo, lista de valores, campo obrigatório por passo, ordem, ligação entre pedido e resultado e imutabilidade são recusados pelo SQLite, não só pelo código. **Aceite:** `contratos/verificar.mjs` passa com todos os exemplos de `contratos/exemplos.json`, válidos e inválidos, no Windows e no Linux.
- **RF-219 (Nada some):** linha que não cumpre o contrato vai mascarada para `quarentena`, com o motivo, e é contada no painel. Evento desconhecido, mas legível, entra como `desconhecido`. **Aceite:** linhas recebidas = eventos + quarentena + ignoradas por regra escrita.
- **RF-220 (Todo agente pelo mesmo contrato):** Claude Code, Copilot, Antigravity e Codex gravam nas mesmas tabelas, com todos os passos e o conteúdo inteiro que a CLI de cada um expõe. O que a CLI não expõe aparece como `nao-medido`. **Aceite:** cada agente tem gravação real no contrato; sem ela, o painel marca o agente como não verificado.
- **RF-216 (Busca):** texto sem diferenciar acentos, combinado com filtros de período, projeto, ferramenta, modelo, situação e tipo de erro. **Aceite:** busca em 100 mil eventos sintéticos responde em até 500 ms na máquina de teste.
- **RF-217 (Painel):** aba "Ciclo do agente" com execuções, linha do tempo, detalhe do passo, busca e indicadores. **Aceite:** uma execução em andamento aparece sem recarregar a página, em até 5 s.
- **RF-221 (Quadro de execuções):** o painel mostra, por projeto, as tarefas em execução e na fila, com agente, modelo, tempo decorrido e tokens ou valor usado até o momento. **Aceite:** com tarefas de dois projetos e três agentes, cada linha mostra o projeto, o agente e o modelo certos e se atualiza em até 5 s; agente que só informa o uso no fim aparece como "aguardando medição", e o que não informa, como `nao-medido`. Valor em dólar de assinatura leva o rótulo "equivalente de API".
- **RNF-210 (Máscara antes de gravar):** o segredo é mascarado antes de chegar ao disco. **Aceite:** nenhum segredo de uma lista sintética aparece nos arquivos do banco, inclusive no índice de busca.
- **RNF-211 (Só local):** o conteúdo só é servido em `127.0.0.1`, com token da sessão, e nunca entra no git nem em relatório exportado.
- **RNF-212 (Registro não derruba a execução):** falha ao gravar não interrompe o Claude; o painel mostra que há passos perdidos.
- **RNF-213 (Retenção):** padrão indeterminado: nada é apagado. O menu do harness-ui permite definir um prazo; antes de aplicar, mostra quanto será apagado e pede confirmação. Os metadados ficam. **Aceite:** sem prazo, nenhuma linha é apagada; com prazo, só o conteúdo vencido sai, também da busca.

## Comando entre agentes (prioridade do dono, D-122)
Hoje não existe: `sdd-harness tarefa iniciar` só muda o status, a execução parte do navegador, roda sem aba, aceita um agente por vez por projeto e não repassa o modelo escolhido à CLI.
- **RF-230 (Delegar pela CLI do Claude):** um servidor MCP local do harness oferece ao Claude listar agentes e modelos, delegar, acompanhar, ler o resultado e parar. **Aceite:** o Claude inicia uma tarefa em outro agente e recebe o resultado estruturado.
- **RF-231 (Escolha de agente e modelo):** cada delegação informa agente e modelo, e a CLI do agente recebe esse modelo. Sem modelo informado, vale o do papel. **Aceite:** o comando montado de cada um dos quatro agentes contém o modelo pedido; modelo recusado pela CLI volta como erro de validação, sem troca silenciosa.
- **RF-232 (Paralelo no mesmo projeto):** cada tarefa roda no próprio worktree e branch. **Aceite:** Claude, Copilot e Antigravity executam ao mesmo tempo no mesmo projeto sem alterar o worktree um do outro.
- **RF-233 (Paralelo entre projetos):** trocar o projeto ativo na tela não para as execuções dos outros. **Aceite:** tarefas de dois projetos rodam juntas, cada registro no seu projeto.
- **RF-234 (Aba por execução):** cada execução tem aba própria, com agente, modelo, passos ao vivo e botão de parar.
- **RF-235 (Contexto compartilhado):** o agente recebe a tarefa e os fatos de `.harness/memory/`; só o harness grava na memória. **Aceite:** execuções simultâneas não perdem nem sobrescrevem fatos.
- **RF-236 (Fila e teto):** cada agente de código executa no máximo 2 tarefas ao mesmo tempo, somando todos os projetos; acima disso, a tarefa espera em fila visível. O teto é configurável por agente no menu. A conversa principal do Claude não conta. **Aceite:** a terceira tarefa do mesmo agente espera, enquanto uma tarefa de outro agente começa.
- **RNF-230 (Sem escalada):** agente delegado não delega, e a delegação não amplia a permissão definida pelo usuário.

## Fora do escopo
- Executar ferramentas em código próprio pela API de mensagens (opção não escolhida na D-119).
- Usar a assinatura do claude.ai pelo Agent SDK.
- Enviar o registro a serviço externo.

## Perguntas ao dono
| id | pergunta | bloqueia | opções | recomendação |
|---|---|---|---|---|
| NC-P1 | Retenção | — | — | Respondida (D-123): indeterminada, configurável no menu |
| NC-P2 | Agentes com ciclo detalhado | — | — | Respondida (D-123): todos |
| NC-P3 | Ordem das entregas | — | — | Respondida (D-124): E1 a E5, na ordem do plano |
| NC-P4 | Agentes em paralelo | — | — | Respondida (D-122): permitidos, no mesmo projeto e entre projetos |
| NC-P5 | Execuções simultâneas | — | — | Respondida (D-124): 2 por agente de código, mudável no menu |
| MA-P6 | Quando publicar no npm? | só a publicação | após tudo / após a primeira entrega / adiar | após tudo |
