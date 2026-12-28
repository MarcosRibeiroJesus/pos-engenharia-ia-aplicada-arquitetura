# Spec: harness multiagente com projeto ativo, memória `.harness/` e orquestração no navegador

- **Projeto:** `00-sdd-harness-multiagente` · **Base:** `specs/sdd-harness-npm/` (v0.8.0, branch `harness/pacote-npm-generico`) · **Versão alvo:** `0.9.0`
- **Fase:** implementar (spec corrigida nas rodadas 1 e 2 da análise, 2026-12-12; a rodada 2 fechou R2-01 a R2-04). Decisões do dono D-080 a D-093 aplicadas (MA-P1 a MA-P5, MA-P7 e MA-P8 respondidas: D-085 a D-091; gatilho do PR: D-092; MA-P9 respondida: D-093). **Segue pendente só a MA-P6 (publicação no npm).**
- **Status:** esclarecida; as ambiguidades técnicas foram decididas abaixo e a única pendência de produto é a MA-P6 (publicação); a MA-P9 foi respondida (D-093)
- **Artigos da constituição:** I, II, III, IV, V, VII, VIII

## Objetivo
Evoluir o pacote `sdd-harness` para que Claude Code, Codex, Antigravity e Copilot trabalhem no mesmo projeto, um de cada vez ou alternando, compartilhando memória, plano, tarefas e estado versionados no próprio repositório (`.harness/`). Uma sessão principal por projeto, no navegador, conversa, planeja, delega e valida.

## Decisões do dono (2026-12-11 e 2026-12-12)
| id | decisão | efeito na spec |
|---|---|---|
| D-081 | O chat da sessão principal roda o CLI do Claude Code em modo headless (`claude -p --resume`, saída JSON), com o login que já existe na máquina. Não usa chave de API. | Não há componente de chave de API no orquestrador. O teto de custo é o limite da assinatura do usuário. O motor fica atrás de uma interface, para os testes usarem respostas gravadas. |
| D-082 | O catálogo soma o Codex aos três agentes atuais: Claude Code, Codex, Antigravity e Copilot. | Um adaptador por agente (iniciar, conectar, detectar cota esgotada, retomar pelo handoff), com teste de contrato em cada um. |
| D-083 | A pasta `.harness/` vale só para os projetos geridos pelo pacote. Este repositório continua com `harness/` e o branch `memoria-compartilhada`; a migração dele fica para uma spec própria, depois. | Fora de escopo: mudar os hooks, os gates e a memória deste repositório. |
| D-084 | Quando um agente esgota a cota, a troca é automática: o harness grava o handoff, comita o trabalho, inicia o próximo agente da ordem de fallback e avisa o usuário. | A troca é decidida por código (detector e máquina de estados), não por prompt. Toda troca entra no registro de auditoria. Se nenhum agente estiver disponível, o harness para e avisa. |
| D-085 | A troca automática comita no branch de trabalho `harness/<tarefa>`, sem push (MA-P1). | H4.b e RF-118: o passo `commit` usa esse branch; a troca nunca escreve no remoto. |
| D-086 | Repositório criado pelo `gh repo create` é privado por padrão, mudável na hora (MA-P2). | RF-102, H1.c. |
| D-087 | Na 0.9, só o Claude Code pode ser o `principal` (MA-P4). | RF-123, H5.d; se a cota do principal acabar, a validação espera. |
| D-088 | Um agente de execução por vez por projeto, mais a sessão principal (MA-P5). | Fora de escopo: execução paralela; lock simples. |
| D-089 | Perfil de permissão dos agentes de execução: restrito por padrão (escrita só no worktree da tarefa; shell só para git local e testes); amplo só por projeto, por ação explícita do usuário e auditada (MA-P7). | RF-129. |
| D-090 | Depois de `concluida`, o harness faz o push do branch `harness/<tarefa>` e abre o PR com `gh pr create`; nunca faz merge (MA-P8). | RF-130; a troca automática continua sem push (D-085). |
| D-091 | A transcrição da sessão principal não entra em `.harness/` (MA-P3). | Fora de escopo; a conversa fica no estado local. |
| D-092 | O push do branch e o `gh pr create` depois de `concluida` são **automáticos**, sem confirmação na interface; o merge continua só do usuário e nunca é automático (gatilho da D-090, A-06 da análise). | RF-130; a interface mostra o aviso e o link do PR, não pede confirmação. |

## Requisitos de entrada (pedido do dono, a detalhar nesta spec)
1. **Projeto ativo:** escolher um repositório do GitHub (`gh repo list`), um projeto local registrado ou um projeto novo (com `gh repo create` opcional). Trocar de projeto preserva o estado de cada um.
2. **Memória no repositório:** `.harness/memory/` (um arquivo por fato, índice `INDEX.md`), `.harness/plan/`, `.harness/tasks/` (status, responsável com agente e modelo, critérios de aceite), `.harness/handoff.md` e `.harness/config.json` (agentes, ordem de fallback, modelos por papel). `CLAUDE.md` e `AGENTS.md` apontam para `.harness/`. Segredo nunca entra na memória; registra-se só onde ele fica.
3. **Início de projeto:** contexto e grill opcionais (uma pergunta por vez), gerando a spec e o plano em `.harness/plan/`. O modelo principal revisa, e o usuário aprova antes de implementar. Se o usuário pular as etapas, isso fica registrado.
4. **Agentes e continuidade:** o usuário escolhe os agentes e a ordem de fallback. A troca segue a D-084, e cada troca é registrada (quem, quando, motivo).
5. **Sessão principal:** conversar, planejar, replanejar, quebrar em tarefas, delegar e redirecionar a agentes e modelos. Os papéis por modelo são configuráveis (principal ou execução). Nenhuma tarefa é concluída sem a validação do modelo principal contra os critérios e os testes.
6. **Telas:** seleção e criação de projeto, sessão principal, painel de tarefas e agentes, e memória e plano.


## O que a base já entrega (não se repete aqui)
Esta spec descreve só o delta sobre a v0.8.0 (`specs/sdd-harness-npm/spec.md`). Continuam valendo, sem mudança:
- **RF-002 a RF-005 (GitHub e workspaces da base):** autenticação GitHub, listagem de repositórios, inclusão múltipla, pasta local registrada, troca do ativo e remoção sem apagar arquivos.
- **RF-006 (conexão de agentes da base):** escolha dos agentes e da forma de conexão; `agentes.json` com `0600`; chave nunca volta na API.
- **RNF-001 (segurança da base):** bind em `127.0.0.1`, validação de `Host`, `Origin` e `X-Harness-Token` em toda mutação; clone sem token na URL.
- **RNF-002 e RNF-004 (neutralidade da base):** nada da pós no pacote; o teste confere o `dist/`.
- **RNF-003 (testabilidade da base):** `git`, `gh`, cliente HTTP e `ptyFactory` injetáveis.

## Glossário
- **Projeto gerido:** repositório registrado no pacote que tem a pasta `.harness/` (D-083).
- **Sessão principal:** a conversa do usuário com o modelo principal, pelo `claude -p --resume` (D-081).
- **Modelo principal:** o par agente e modelo com papel `principal` em `.harness/config.json`. Planeja, delega e valida.
- **Agente de execução:** par agente e modelo com papel `execucao`. Executa tarefas e nunca as conclui.
- **Adaptador:** módulo que fala com o CLI de um agente (D-082).
- **Estado local:** o que só vale nesta máquina (id da sessão do `claude -p`, cota esgotada até quando, terminal aberto). Fica em `<SDD_HARNESS_HOME>/projetos/<id>/`, fora do repositório.
- **Estado versionado:** o que vale para qualquer agente em qualquer máquina. Fica em `.harness/` e entra no git.

## Histórias de usuário

### H1 · Projeto ativo (requisito de entrada 1)
Como usuário, quero escolher o projeto em que a sessão principal e os agentes vão trabalhar, para que todo o trabalho fique no repositório certo.
- **H1.a (repositório do GitHub):** dado que o GitHub está conectado (RF-002 da base), quando abro a tela de projeto, então vejo a lista de repositórios da minha conta e das organizações, com os já registrados marcados; ao escolher um não clonado, ele é clonado pelo fluxo da base (RF-004) e vira o ativo.
- **H1.b (local registrado):** dado um diretório git já registrado, quando o escolho, então ele vira o ativo sem clone nem rede.
- **H1.c (projeto novo):** quando informo um nome válido, então o harness cria a pasta em `<SDD_HARNESS_HOME>/workspaces/local/<nome>`, roda `git init`, cria `.harness/` (H2) e registra o projeto; se eu marcar "criar no GitHub", o repositório remoto é criado com visibilidade privada por padrão, mudável pelo usuário na hora (D-086) e configurado como `origin`, sem token na URL.
- **H1.d (troca preserva estado):** dado o projeto A com sessão principal aberta e tarefas em andamento, quando ativo o projeto B e depois volto ao A, então a sessão principal do A retoma a mesma conversa (mesmo `session_id`), o painel de tarefas mostra o mesmo estado e nenhum arquivo do A mudou durante a troca.
- **H1.e (projeto sem `.harness/`):** dado um repositório registrado sem `.harness/`, quando o ativo, então a interface oferece "inicializar `.harness/`" e não cria nada sem a minha confirmação.

### H2 · Memória no repositório (requisito de entrada 2)
Como usuário que alterna agentes, quero memória, plano, tarefas e passagem versionados no próprio repositório, para que qualquer agente retome sem depender da conversa de outro.
- **H2.a:** quando inicializo `.harness/`, então são criados os arquivos do contrato (seção "Contrato de `.harness/`") e o `CLAUDE.md` e o `AGENTS.md` do projeto ganham um bloco delimitado que aponta para `.harness/`; se os arquivos já existem, só o bloco é acrescentado, e o resto fica intacto byte a byte.
- **H2.b:** quando a sessão principal ou um agente registra um fato, então é criado um arquivo em `.harness/memory/` e o `INDEX.md` ganha a linha correspondente na mesma operação.
- **H2.c (segredo):** quando qualquer escrita em `.harness/` contém um valor que casa com o detector de segredos (RNF-101), então a escrita é recusada, nada é gravado e o erro diz para registrar só onde o segredo fica (por exemplo, "variável `X` no ambiente" ou "gerenciador de senhas").

### H3 · Início de projeto com contexto e grill (requisito de entrada 3)
Como usuário começando um projeto, quero, se eu quiser, dar contexto e ser entrevistado uma pergunta por vez, para que spec e plano reflitam o que eu quero antes de qualquer código.
- **H3.a (contexto):** quando escolho "dar contexto", então posso colar texto e indicar arquivos do repositório; o conteúdo vira entrada da sessão principal e um fato de memória com a origem.
- **H3.b (grill):** quando escolho "grill", então a sessão principal faz uma pergunta por vez, cada uma com o porquê e, quando houver, opções com tradeoff; a próxima só aparece depois da minha resposta ou de eu pular aquela pergunta.
- **H3.c (artefatos):** ao fim, a sessão principal gera `.harness/plan/spec.md` e `.harness/plan/plan.md` e os revisa contra o checklist do RF-114; o resultado fica em `.harness/plan/revisao.json`.
- **H3.d (aprovação):** dado o plano revisado, quando o aprovo, então `.harness/plan/aprovacao.json` registra quem, quando e o hash de `spec.md` e `plan.md`; sem aprovação válida, nenhuma tarefa passa para `em_andamento`.
- **H3.e (pulo):** quando pulo contexto, grill ou ambos, então o pulo fica em `aprovacao.json` (`etapas_puladas`, com data) e aparece na tela de memória e plano; pular não dispensa a aprovação do plano.
- **H3.f (plano alterado):** quando `spec.md` ou `plan.md` muda depois da aprovação, então a aprovação deixa de valer (hash diferente); tarefas pendentes esperam nova aprovação, e as em andamento terminam, mas não podem ser concluídas até lá.

### H4 · Agentes e continuidade (requisito de entrada 4)
Como usuário, quero escolher os agentes e a ordem de fallback, para que o trabalho continue quando a cota de um acabar.
- **H4.a:** quando escolho os agentes (subconjunto de Claude Code, Codex, Antigravity e Copilot), então só eles aparecem na ordem de fallback, que posso reordenar; a ordem fica em `.harness/config.json`.
- **H4.b (troca automática, D-084):** dado o agente X executando a tarefa T, quando o adaptador de X classifica a saída como `cota_esgotada`, então, nesta ordem: o harness grava `.harness/handoff.md`; comita o trabalho de T no branch da tarefa `harness/<tarefa>`, sem push (D-085); marca X indisponível no estado local até o horário informado pelo CLI ou, sem horário, por 60 minutos; inicia o próximo agente disponível da ordem com o prompt de retomada pelo handoff; registra a troca em `.harness/auditoria/trocas.jsonl`; e me avisa na interface.
- **H4.c (sem agente):** quando nenhum agente da ordem está disponível, então a tarefa fica `bloqueada` com motivo `sem_agente_disponivel`, nenhum agente é iniciado, a troca é registrada com `resultado: "parado"` e o aviso diz quando o primeiro agente volta.
- **H4.d (erro que não é cota):** quando a saída não é reconhecida como cota esgotada, então não há troca automática: erro transitório tem até 2 novas tentativas com espera crescente; erro de autenticação ou desconhecido para a tarefa e me avisa.

### H5 · Sessão principal e gate de conclusão (requisito de entrada 5)
Como usuário, quero conversar com o modelo principal para planejar, quebrar em tarefas, delegar e redirecionar, para coordenar vários agentes de um lugar só.
- **H5.a (conversa):** quando envio uma mensagem, então ela vai ao motor do chat (D-081) com o `session_id` do projeto ativo, e a resposta aparece na tela; a primeira mensagem do projeto cria a sessão e guarda o `session_id` no estado local.
- **H5.b (tarefas):** quando peço para quebrar o plano, então a sessão principal propõe tarefas no formato estruturado do contrato (RF-117); elas só entram em `.harness/tasks/` depois de passar pela validação de esquema.
- **H5.c (delegar e redirecionar):** quando delego T a um agente e modelo, ou mudo o responsável, então o responsável fica registrado na tarefa e, se T estava `em_andamento`, o agente anterior recebe o pedido de parar, o handoff é gravado e a troca entra na auditoria com motivo `redirecionamento`.
- **H5.d (papéis):** quando configuro os papéis, então escolho qual par agente e modelo é o `principal` (na 0.9, só o Claude Code pode ser `principal`, D-087) e quais são de `execucao`, por tipo de tarefa.
- **H5.e (gate):** dado T em `em_validacao`, quando o harness roda os testes declarados em T e o modelo principal avalia cada critério de aceite, então T só vira `concluida` se todos os comandos de teste saírem com código 0 e todos os critérios estiverem `atendido: true` com evidência; senão T vira `reprovada`, com o motivo, e volta ao responsável.
- **H5.f (agente não conclui):** quando um agente de execução grava `status: concluida` direto no arquivo da tarefa, então, na próxima leitura, o harness detecta que falta o bloco de validação válido, devolve a tarefa a `em_validacao` e registra o evento na auditoria.

### H6 · Telas (requisito de entrada 6)
Como usuário, quero quatro telas, para operar tudo pelo navegador.
- **H6.a (projeto):** listar, buscar e escolher projeto (GitHub, local, novo); mostra o ativo e se ele tem `.harness/`.
- **H6.b (sessão principal):** chat com o histórico da sessão, indicador do modelo principal, ações "quebrar em tarefas" e "delegar", e o fluxo de contexto e grill (H3).
- **H6.c (tarefas e agentes):** tarefas agrupadas por estado, com responsável (agente e modelo), critérios e último resultado de validação; agentes com estado (conectado, executando, cota esgotada até, desconectado), ordem de fallback editável e as últimas trocas.
- **H6.d (memória e plano):** índice da memória com abertura de cada fato, `spec.md`, `plan.md`, resultado da revisão, estado da aprovação, etapas puladas, desvios do contrato (RF-108) e o handoff atual.
- **Critério comum:** cada tela funciona com o servidor e os motores injetados com respostas gravadas (RNF-105), sem rede.

## Requisitos funcionais (delta)

### Projeto ativo
- **RF-101 (fontes de projeto):** o sistema DEVE oferecer três fontes, normalizadas no mesmo formato `{ id, origem: "github" | "local" | "novo", caminho, remoto?, temHarness }`: (a) repositórios do GitHub pela listagem da base (RF-003) ou, quando a conexão é pelo `gh`, por `gh repo list` com saída JSON; (b) diretórios locais registrados (RF-004 da base); (c) projeto novo (RF-102).
  - **Aceite:** com os executores injetados, as duas formas da fonte (a) devolvem a mesma lista normalizada para respostas gravadas equivalentes.
- **RF-102 (projeto novo):** DEVE criar o projeto com nome que casa com `^[A-Za-z0-9_.-]{1,100}$`, `git init`, `.harness/` e registro; com a opção GitHub marcada, DEVE criar o remoto por `gh repo create` e configurar `origin` sem credencial na URL. Falha na criação remota não desfaz o projeto local: ele fica registrado com `remoto: null` e o erro é mostrado.
  - **Aceite:** nome inválido é recusado antes de qualquer comando; teste confere que nenhum token aparece em `.git/config` nem nos argumentos passados ao `git`.
- **RF-103 (estado por projeto):** o estado local de cada projeto DEVE ficar em `<SDD_HARNESS_HOME>/projetos/<id>/` (pasta `0700`, arquivos `0600`), com ao menos `sessao.json` (`session_id` do motor do chat) e `agentes-estado.json` (indisponibilidade por cota). A troca de projeto DEVE só mudar o `ativoId` da base e não DEVE escrever no repositório.
  - **Aceite:** teste ativa A, B e A e confere o mesmo `session_id` e o hash dos arquivos de `.harness/` do A inalterado.
- **RF-104 (inicialização explícita):** `.harness/` só DEVE ser criado por ação do usuário (H1.e) ou na criação de projeto novo.

### Memória `.harness/`
- **RF-105 (estrutura):** a inicialização DEVE criar a estrutura do contrato, com `.harness/.gitignore` que exclui `.lock` e `tmp/`.
- **RF-106 (apontadores):** DEVE acrescentar a `CLAUDE.md` e `AGENTS.md` um bloco entre `<!-- sdd-harness:inicio -->` e `<!-- sdd-harness:fim -->` que manda ler `.harness/memory/INDEX.md`, `.harness/handoff.md` e a tarefa em andamento, e resume as regras (só o modelo principal conclui; status muda pelo CLI do pacote; nenhum segredo em `.harness/`). Reexecutar substitui só o bloco.
  - **Aceite:** inicializar duas vezes produz o mesmo arquivo; o conteúdo fora do bloco é preservado.
- **RF-107 (fato de memória):** cada fato DEVE ser um arquivo `memory/<slug>.md` com os campos do contrato; criar, mudar ou arquivar um fato DEVE atualizar o `INDEX.md` na mesma operação, sob lock (RNF-102).
- **RF-108 (leitura consistente):** o sistema DEVE validar `.harness/` contra o contrato ao abrir o projeto e a cada leitura de tarefa, e mostrar na tela de memória e plano cada desvio (arquivo, campo, regra).

### Início de projeto
- **RF-109 (contexto opcional):** DEVE aceitar texto e caminhos dentro do repositório (caminho fora dele é recusado) como entrada da sessão principal.
- **RF-110 (grill):** DEVE apresentar uma pergunta por vez, vinda da sessão principal em formato estruturado (`{ pergunta, porque, opcoes?: [{ rotulo, tradeoff }] }`); respostas e pulos ficam em `.harness/plan/grill.md`, na ordem.
  - **Aceite:** com respostas gravadas, a segunda pergunta não aparece antes de a primeira ser respondida ou pulada.
- **RF-111 (artefatos do plano):** DEVE gravar `plan/spec.md` e `plan/plan.md` gerados pela sessão principal.
- **RF-112 (aprovação):** DEVE gravar `plan/aprovacao.json` só por ação explícita do usuário na interface, com o SHA-256 de `spec.md` e `plan.md`.
- **RF-113 (pulos):** DEVE registrar `etapas_puladas` (`contexto`, `grill`) com data, inclusive quando as duas são puladas.
- **RF-114 (revisão pelo principal):** antes da aprovação, a sessão principal DEVE revisar spec e plano com um checklist fixo e explícito (cada requisito tem critério verificável; cada tarefa prevista aponta para um requisito; riscos e fora de escopo existem; nenhum segredo) e devolver `{ itens: [{ regra, ok, observacao }] }` validado por esquema. Saída inválida é refeita até 2 vezes com o erro de validação no prompt; se persistir, a revisão fica `falhou` e é mostrada ao usuário, que ainda pode aprovar (a aprovação registra `revisao: "falhou"`).
- **RF-115 (gate de início):** nenhuma tarefa DEVE passar a `em_andamento` sem `aprovacao.json` cujos hashes conferem com os arquivos atuais.

### Agentes e fallback
- **RF-116 (adaptadores):** cada agente (Claude Code, Codex, Antigravity, Copilot) DEVE ter um adaptador com a mesma interface: `disponivel()` (CLI instalado e conectado), `iniciar(tarefa, contexto)`, `retomar(handoff)`, `parar()` e `classificar(saida, codigo)`, que devolve `{ categoria: "ok" | "cota_esgotada" | "auth" | "transitorio" | "desconhecido", retentavel, disponivelEm? }`.
  - **Aceite:** um teste de contrato único roda contra os quatro adaptadores com saídas gravadas de cada CLI, com ao menos um caso de cota esgotada por agente; adaptador sem esse caso gravado reprova o teste.
- **RF-117 (tarefas pelo principal):** tarefas propostas pela sessão principal DEVEM vir em saída estruturada (`--json-schema` do motor, D-081) e passar no esquema do contrato antes de gravadas.
- **RF-118 (máquina de troca, D-084):** a troca DEVE ser executada por código, na ordem de H4.b, e ser idempotente: se o processo cair no meio, ao reabrir o harness retoma do último passo concluído registrado em `auditoria/trocas.jsonl` (`passos_concluidos`).
- **RF-119 (seleção do próximo):** o próximo agente DEVE ser o primeiro da ordem que está selecionado, `disponivel()` e sem indisponibilidade ativa no estado local; o agente que acabou de esgotar nunca é escolhido na mesma troca.
- **RF-120 (aviso):** toda troca e toda parada DEVEM gerar aviso na interface em até 5 segundos depois da classificação, com agente anterior, próximo (ou "nenhum"), tarefa e motivo.
- **RF-121 (redirecionamento manual):** mudar o responsável de uma tarefa em andamento DEVE passar pela mesma máquina de troca, com motivo `redirecionamento`.

### Sessão principal e gate
- **RF-122 (motor do chat atrás de interface):** a sessão principal DEVE falar com o motor por uma interface `enviar({ sessionId?, mensagem, esquema? }) → { sessionId, texto, estruturado?, erro? }`. A implementação real usa `claude -p` com `--output-format json`, `--resume <session_id>` a partir da segunda mensagem e `--json-schema` quando houver esquema; nenhuma chave de API é lida ou exigida (D-081).
  - **Aceite:** com motor gravado, o segundo envio usa o `session_id` devolvido pelo primeiro; o processo do motor não recebe `ANTHROPIC_API_KEY` injetada pelo harness.
- **RF-123 (papéis):** `config.json` DEVE ter exatamente um `principal` e zero ou mais `execucao`, cada um com agente e modelo; configuração sem principal é recusada.
- **RF-124 (gate de conclusão):** a transição `em_validacao → concluida` DEVE exigir, gravado na tarefa: (a) cada comando de `testes` rodado pelo harness (não pelo modelo), com código de saída 0, saída resumida e o commit avaliado; (b) a avaliação estruturada do modelo principal com `atendido: true` e `evidencia` não vazia para cada critério; (c) o autor da validação com papel `principal` na configuração vigente; (d) a aprovação do plano (`aprovacao.json`) ainda válida, com os hashes iguais aos de `spec.md` e `plan.md` atuais (H3.f). Com a aprovação inválida a tarefa fica `em_validacao` e o motivo é `plano_alterado`.
- **RF-125 (autocorreção do estado):** tarefa `concluida` sem validação que satisfaça o RF-124 DEVE voltar a `em_validacao`, com evento `conclusao_invalida` na auditoria.
- **RF-126 (mudanças de estado pela API):** a interface e o CLI do pacote (`sdd-harness tarefa <id> <ação>`) DEVEM ser o único caminho que muda `status`, com verificação das transições; o bloco do RF-106 instrui os agentes a usar esse comando em vez de editar o arquivo.

### Permissão dos agentes e integração do branch
- **RF-129 (perfil de permissão, D-089):** todo agente de execução DEVE rodar com o perfil `restrito` por padrão: escrita só no worktree da tarefa e shell só para comandos locais de `git` (sem `push`, sem `remote` de escrita) e para os comandos de teste confirmados (ADR-0005); `gh` nunca. O perfil `amplo` só vale para o projeto em que o usuário o habilita por ação explícita na interface (rota autenticada com confirmação); a habilitação é gravada no estado local e auditada (evento `perfil_amplo` em `auditoria/trocas.jsonl`, com quem, quando e projeto). O harness DEVE impedir que o agente de execução publique, com três barreiras independentes, cada uma testada sozinha:
  - **(a) Permissão do CLI (quando existir, confirmada na T011):** no perfil restrito, o shell é uma **lista de permissão** de subcomandos locais (`git status`, `git diff`, `git log`, `git show`, `git add`, `git commit`, `git restore`, `git switch` dentro do worktree, mais os comandos de teste confirmados); nunca `git:*` genérico, `git -c`, `git --config-env`, `env`, `ssh`, `scp` nem `gh`. Além disso, a lista de negação traz `git push`, `git remote` e `gh`. Servidores MCP do usuário ou embutidos no CLI (por exemplo o servidor do GitHub embutido no Copilot CLI, ou servidores MCP do escopo do usuário no Claude Code) ficam desligados no perfil restrito, pela flag confirmada na T011; sem essa flag, o vetor entra no ADR-0007.
  - **(b) Neutralização de credencial pelo ambiente do filho (`ambienteDoFilho()`), em todo perfil e em todo agente.** O filho NÃO herda a configuração de git do pai nem as credenciais dele; o harness monta o ambiente assim:
    1. **Remove** `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, `GIT_ASKPASS`, `SSH_ASKPASS`, `SSH_AUTH_SOCK`, `GIT_SSH`, `GIT_SSH_VARIANT`, todo `GCM_*`, `GIT_CONFIG`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT` e todo `GIT_CONFIG_KEY_*`/`GIT_CONFIG_VALUE_*` herdados, e toda variável cujo nome contenha `TOKEN`, `SECRET`, `PASSWORD` ou `API_KEY` (sem diferenciar maiúsculas), além das chaves do RNF-107. A exceção é a chave de API escolhida pelo usuário (RF-006 da base), que entra depois, vinda do `agentes.json`.
    2. **Desliga a configuração de sistema e a global:** `GIT_CONFIG_NOSYSTEM=1` e `GIT_CONFIG_GLOBAL=<SDD_HARNESS_HOME>/git/gitconfig-agente`. Esse arquivo é gerado a cada início, sem helper nem segredo, com uma lista fechada de chaves copiadas da configuração efetiva do pai no repositório: `user.name`, `user.email`, `core.autocrlf`, `core.eol`, `core.longpaths`, `core.symlinks` e `init.defaultBranch`. Nunca copia `credential.*`, `url.*`, `http.*`, `core.sshCommand`, `core.askPass`, `remote.*` nem `include*`.
    3. **Sobrepõe a configuração local do repositório** (que o filho continua lendo) no nível de linha de comando, por `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`. Valor vazio zera a lista: `credential.helper=` vazio; `credential.<url>.helper=` vazio e `http.<url>.extraHeader=` vazio para cada URL de remoto do repositório (lida pelo pai); `http.extraHeader=` vazio; `core.askPass=` vazio; `core.sshCommand=false`. Se a configuração local tiver uma chave `credential.*` ou `http.*.extraHeader` que a sobreposição não consiga zerar (o caso C8 da T060 prova), ou se `remote.<nome>.url` ou `remote.<nome>.pushurl` trouxer credencial embutida (userinfo com senha ou token), o adaptador não inicia o agente e devolve `contrato` com o nome da chave, sem o valor (falha fechada, decisão técnica delegada).
    4. **Sem pergunta e sem SSH:** `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never` e `GIT_SSH_COMMAND=false` (que tem precedência sobre `core.sshCommand` e `GIT_SSH`).
    5. **`gh` sem login:** `GH_CONFIG_DIR=<SDD_HARNESS_HOME>/gh-vazio/`, recriado vazio a cada início.
    6. **Push sem destino:** `url.harness-push-negado://.pushInsteadOf` com os valores `https://`, `http://`, `ssh://`, `git@` e `git://`, no mesmo `GIT_CONFIG_COUNT`. Um `git push` para remoto com esses prefixos, ou para uma URL escrita na hora, é reescrito para um protocolo sem helper e falha antes de abrir conexão, sem tocar no `.git/config` do usuário. O `pushInsteadOf` não vale para `remote.<nome>.pushurl` explícito; nesse caso a barreira é o item 3; URL com credencial embutida é recusada no início (C8).
    7. **Versão mínima:** `GIT_CONFIG_GLOBAL` exige git 2.32 ou mais novo (e `GIT_CONFIG_COUNT`, 2.31). Com git mais antigo, o adaptador NÃO inicia o agente e devolve erro `contrato` com a versão encontrada (falha fechada, nunca degrada para a remoção simples de variáveis).
  - **(c) O que o agente continua fazendo:** commit local no worktree (com a identidade copiada), `git status`, `git diff`, `git log` e os comandos de teste confirmados. O push legítimo do RF-130 é do harness, no processo pai, com o ambiente normal; ele nunca usa `ambienteDoFilho()`.
  - **Por sistema operacional:** no Windows (Git for Windows), `GIT_CONFIG_NOSYSTEM` ignora o `credential.helper=manager` do `etc\gitconfig` da instalação e o `%PROGRAMDATA%\Git\config`, e o `GIT_SSH_COMMAND` roda pelo `sh` que acompanha o Git for Windows. O agente SSH do Windows usa o pipe `\\.\pipe\openssh-ssh-agent`, sem `SSH_AUTH_SOCK`, por isso remover a variável não basta: a barreira para o git é o `GIT_SSH_COMMAND=false` mais a reescrita do item 6. No macOS, o `credential.helper=osxkeychain` do gitconfig de sistema do Xcode ou do Homebrew é ignorado pelo `GIT_CONFIG_NOSYSTEM`, e o `SSH_AUTH_SOCK` do launchd é removido. No Linux, os helpers `store`, `cache` e `libsecret` vêm do gitconfig global, substituído pelo `GIT_CONFIG_GLOBAL`, e o `SSH_AUTH_SOCK` é removido.
  - **Risco residual aceito ([ADR-0007](adr/0007-credencial-residual-do-agente.md)):** as barreiras (a) e (b) fecham o caminho implícito (o agente que só roda `git push` ou `gh pr create`, inclusive por prompt injection), mas não um agente que, no perfil amplo ou no Antigravity `sem_flag`, contorna o ambiente de propósito. Ele pode recolocar o helper por `git -c`, ler o cofre de credenciais do SO, que pertence ao mesmo usuário, usar a chave de `~/.ssh` com `ssh -i` ou ler `~/.git-credentials` e o `hosts.yml` do `gh`. Fechar isso exige isolar o agente no nível do SO (outro usuário, sandbox ou contêiner); na 0.9 o dono aceitou o resíduo com aviso na habilitação do perfil amplo (D-093), e o isolamento fica para uma spec seguinte.
  - **Aceite:** (1) o teste de contrato confere, por agente, que o perfil restrito usa a lista de permissão sem `push`, `remote`, `gh`, `git -c` nem `env`, que a lista de negação traz `git push`, `git remote` e `gh`, e que `--allow-all-tools` e equivalentes só aparecem com o perfil amplo habilitado e auditado; (2) o teste de **comportamento** `credencial-filho.test.js` prova, com o git real, remotos locais em `127.0.0.1` e um helper de credencial falso que no pai entrega a credencial (controle positivo obrigatório), que com `ambienteDoFilho()` o `git push` HTTP e SSH falha sem pergunta, o servidor não recebe `Authorization`, o helper e o `ssh` falsos não são chamados, `git config --get-all credential.helper` volta vazio (inclusive com a configuração real da máquina), o `gh` não acha login e o commit local continua funcionando; (3) cada adaptador, nos dois perfis, entrega ao filho exatamente o ambiente de `ambienteDoFilho()`.
- **RF-130 (pós-conclusão, D-090 e D-092):** depois de a tarefa gravar `concluida` com validação satisfeita (RF-124), o harness DEVE, automaticamente e sem confirmação na interface, (a) fazer `git push <remoto> <commit avaliado>:refs/heads/harness/<tarefa>`, publicando só o commit que passou pelo gate (RF-124) e só no branch da tarefa (nunca outro branch, nunca `--force`), e (b) abrir o PR com `gh pr create` para o branch de origem, com o resumo da validação no corpo. NUNCA DEVE fazer merge, nem automático nem por rota. Tarefa que não está `concluida` não dispara o passo. Falha de push ou de `gh pr create` NÃO desfaz `concluida`: a tarefa continua `concluida`, o erro é retentável, a interface mostra o aviso (com o erro e o botão de repetir o passo) e o evento é gravado na auditoria (`tipo: "integracao"`, RNF-106). Só o harness executa este passo, no processo pai e com o ambiente normal; o agente de execução nunca (RF-129).
  - **Repetir a integração:** `POST /api/tarefas/:id/integrar`, sem corpo (ou `{}`; qualquer campo é recusado com `validacao`, para que ninguém escolha branch, remoto ou commit pela rota). Segue o RNF-103: `Host` e `Origin` locais e `X-Harness-Token` obrigatório. Antes de agir, reconfere tudo o que o passo automático exige: a tarefa está `concluida` (senão `409 transicao_invalida`); a validação satisfaz o RF-124 **agora**, com a aprovação do plano ainda válida (senão `409 sem_aprovacao`, com `detalhes: ["plano_alterado"]`, H3.f); e a ponta do branch `harness/<tarefa>` é o commit avaliado (senão `409 transicao_invalida`, com `detalhes: ["commit_nao_validado"]`). **Idempotência:** o harness guarda na tarefa o estado de cada passo (`integracao: { push, pr, urlPr? }`) e a repetição retoma do passo que falhou. Push já feito não se repete; antes do `gh pr create`, o harness procura um PR aberto do mesmo branch (`gh pr list --head harness/<tarefa> --state open --json url`) e reaproveita o link. Com tudo feito, devolve `200` sem executar nada. Duas chamadas simultâneas para a mesma tarefa: a segunda recebe `409 lock_ocupado`, retentável. Resposta: `{ passo: "push" | "pr" | "nenhum", resultado: "ok" | "falhou" | "ja_integrada", urlPr?, erro? }`. Cada execução grava a linha `integracao` com `origem: "repetir"` (a automática grava `origem: "automatico"`).
  - **Aceite:** com `git` e `gh` injetados, o argv do push contém só o refspec `<commit avaliado>:refs/heads/harness/<tarefa>` e nenhum `--force`; o push do harness roda com o ambiente do pai, não com o de `ambienteDoFilho()`; nenhum argv contém `merge`; sem `concluida` não há push; falha do `gh` mantém `concluida`, grava `integracao` com `resultado: "falhou"` e `retentavel: true`, e emite o aviso; o passo automático roda sem nenhuma rota de confirmação; a rota de repetir recusa sem token, com corpo não vazio, com tarefa não `concluida`, com o plano alterado e com o commit diferente do avaliado; repetida depois de push ok e PR falho, ela chama só o `gh`; repetida com tudo feito, não chama nem `git` nem `gh`.

### Telas
- **RF-127 (quatro telas):** DEVE haver as telas de H6, navegáveis sem recarregar a página, cada uma com estado vazio, carregando e erro.
- **RF-128 (eventos ao vivo):** mudanças de tarefa, de agente e trocas DEVEM chegar à interface pelo canal ao vivo `/ws/eventos`, um caminho novo no mesmo servidor, com a mesma autenticação do WebSocket da base (o existente é por aba de terminal).

## Requisitos não funcionais (delta)
- **RNF-101 (nenhum segredo em `.harness/`, Art. IV):** toda escrita em `.harness/` DEVE passar por um detector antes de ir ao disco. Ele cobre pelo menos: chaves de API da Anthropic, OpenAI e Google; tokens do GitHub (clássico, fine-grained e OAuth); chaves de acesso da AWS; blocos de chave privada PEM; e campos JSON cujo nome contenha `token`, `secret`, `senha`, `password` ou `apikey` com valor que não seja uma referência (`env:NOME`, `cofre:descricao`). Achado bloqueia a escrita inteira.
  - **Aceite:** teste com um exemplo sintético de cada padrão confere a recusa e que nenhum arquivo, nem temporário, ficou no disco.
- **RNF-102 (escrita atômica e concorrência):** toda escrita em `.harness/` DEVE ser atômica (arquivo temporário em `.harness/tmp/` e renomeação no mesmo volume) e feita sob o lock `.harness/.lock`, criado de forma exclusiva com `{ pid, dono, criadoEm }`. Lock com mais de 120 segundos e processo inexistente é abandonado e pode ser tomado, com evento na auditoria. Quem não obtém o lock em 10 segundos falha com erro `lock_ocupado`, retentável.
  - **Aceite:** dois escritores concorrentes no mesmo arquivo terminam com um JSON válido igual a uma das duas versões, nunca uma mistura; leitura durante a escrita nunca vê arquivo parcial.
- **RNF-103 (segurança herdada, Art. IV):** toda rota nova segue o RNF-001 da base (localhost, `Host`, `Origin`, `X-Harness-Token`); CLIs de agentes, `gh` e `git` são chamados com `execFile` e lista de argumentos, sem shell; caminhos recebidos são resolvidos e precisam estar dentro do projeto ativo.
- **RNF-104 (neutralidade do pacote, Art. VIII):** os modelos de `.harness/`, o bloco de `CLAUDE.md`/`AGENTS.md` e os prompts embutidos não DEVEM citar o curso, a pós, este repositório nem ids de decisão `D-0xx`; o teste do `dist/` da base (RNF-004) passa a cobrir esses arquivos.
- **RNF-105 (testabilidade offline, Art. III):** `gh`, `git`, os quatro CLIs de agentes, o motor do chat, o relógio e o gerador de ids DEVEM ser injetáveis; a suíte inteira roda sem rede e sem os CLIs instalados, com respostas gravadas em `test/fixtures/` (saídas sintéticas, sem dado real de conta).
- **RNF-106 (auditoria só de acréscimo):** `auditoria/trocas.jsonl` só recebe linhas novas; o sistema DEVE recusar reescrever ou apagar linhas e DEVE apontar como desvio (RF-108) um arquivo com menos linhas que no último commit.
- **RNF-107 (custo, Art. V):** nenhum custo de API: o motor usa o login do CLI (D-081) e os agentes, os logins da base. Isso vale também para os adaptadores dos agentes de execução: o processo filho NÃO DEVE receber `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `OPENAI_API_KEY` nem equivalentes (por exemplo `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `COPILOT_*` de token), salvo quando o usuário escolheu a conexão por chave de API para aquele agente (RF-006 da base); nesse caso a variável vem do `agentes.json` da base, nunca do ambiente do pai, e o custo de API fica por conta da escolha explícita dele. O harness não chama o motor em laço sem ação do usuário ou evento de tarefa: no máximo 2 retentativas por chamada de validação, revisão ou geração de tarefas. Não há infraestrutura em nuvem neste projeto; `teto_diario_usd` não se aplica.
- **RNF-108 (proveniência, Art. VIII):** fato de memória sem `fonte` e `data` é recusado; fato inferido pelo modelo leva `certeza: inferido`.
- **RNF-109 (tamanho de contexto):** o `INDEX.md` tem uma linha por fato, para os agentes carregarem o índice e abrirem só o necessário; o handoff tem no máximo 200 linhas.

## Contrato de `.harness/`
Formato e campos obrigatórios. A implementação (parser, esquemas) fica para o plano.

```
.harness/
  config.json
  handoff.md
  memory/INDEX.md
  memory/<slug>.md
  plan/spec.md · plan/plan.md · plan/grill.md · plan/revisao.json · plan/aprovacao.json
  tasks/INDEX.md
  tasks/<id>.json
  auditoria/trocas.jsonl
  .gitignore            (exclui .lock e tmp/)
```

### `config.json`
| campo | tipo | regra |
|---|---|---|
| `versao` | inteiro | `1` |
| `agentes` | lista de ids | subconjunto de `claude-code`, `codex`, `antigravity`, `copilot` |
| `fallback` | lista de ids | permutação de `agentes`; não vazia |
| `papeis.principal` | `{ agente, modelo }` | exatamente um (RF-123); só o Claude Code na 0.9 (D-087) |
| `papeis.execucao` | lista de `{ agente, modelo, tipos? }` | `tipos`: tipos de tarefa atendidos; ausente = todos |
| `testes_padrao` | lista de comandos | usada quando a tarefa não declara `testes` |
| `testes_permitidos` | lista de comandos | opcional; comandos de teste que o usuário confirmou e que o gate de conclusão pode rodar (ADR-0005); ausente = só `testes_padrao` e os `testes` declarados pela tarefa e confirmados |
| `segredos` | lista de `{ nome, onde }` | só o local (`env:NOME`, `cofre:descricao`), nunca o valor |

Credenciais, `session_id` e indisponibilidade por cota ficam fora daqui (estado local), porque são da máquina e da conta, não do projeto.

### `memory/<slug>.md` e `memory/INDEX.md`
- `slug`: `^[a-z0-9-]{3,60}$`, único.
- Cabeçalho de linhas `chave: valor` (sem aninhamento), seguido do texto: `titulo`, `tipo` (`decisao` | `fato` | `restricao` | `preferencia` | `contexto`), `fonte` (usuário, arquivo ou agente), `data` (ISO 8601), `autor` (`agente/modelo` ou `usuario`), `certeza` (`confirmado` | `inferido`), `status` (`ativo` | `arquivado`), `substitui` (opcional, slug).
- Um fato por arquivo. Mudar uma decisão cria um fato novo com `substitui` e arquiva o antigo, para preservar o histórico.
- `INDEX.md`: uma linha por fato ativo, `- [titulo](slug.md) · tipo · data · resumo de uma linha`; arquivados numa seção separada.

### `plan/`
- `spec.md` e `plan.md`: texto livre gerado pela sessão principal.
- `grill.md`: lista ordenada de `{ pergunta, resposta | "pulada", data }`.
- `revisao.json`: `{ data, revisor: { agente, modelo }, resultado: "ok" | "com_achados" | "falhou", itens: [{ regra, ok, observacao }] }`.
- `aprovacao.json`: `{ aprovadoPor: "usuario", data, hashSpec, hashPlano, revisao, etapas_puladas: [{ etapa: "contexto" | "grill", data }] }`. Hash diferente dos arquivos atuais = sem aprovação (H3.f).

### `tasks/<id>.json`
| campo | regra |
|---|---|
| `id` | `^T-[0-9]{3,5}$` |
| `titulo`, `descricao` | não vazios |
| `tipo` | texto curto em kebab (casa com `papeis.execucao[].tipos`) |
| `requisito` | referência ao requisito do plano |
| `criterios` | lista não vazia de `{ id, texto }`, cada texto verificável |
| `testes` | lista de comandos; ausente herda `testes_padrao`; lista final vazia = a tarefa não pode ser concluída |
| `responsavel` | `{ agente, modelo }` ou `null` |
| `status` | estado da tabela abaixo |
| `historico` | lista só de acréscimo de `{ de, para, por, data, motivo }` |
| `validacao` | obrigatório em `concluida`: `{ commit, testes: [{ comando, codigo, resumo }], criterios: [{ id, atendido, evidencia }], validador: { agente, modelo }, data }` |
| `bloqueio` | obrigatório em `bloqueada`: `{ motivo, desde }` |
| `integracao` | opcional, só em `concluida`: `{ push: "ok" \| "falhou" \| null, pr: "ok" \| "falhou" \| null, urlPr?: string }` |

**Estados e transições permitidas** (qualquer outra é recusada):

| de | para | quem | condição |
|---|---|---|---|
| `pendente` | `em_andamento` | harness, ao iniciar o agente | aprovação válida (RF-115) e `responsavel` definido |
| `em_andamento` | `em_validacao` | agente de execução ou harness | trabalho comitado |
| `em_andamento` | `pendente` | harness | troca de agente ou redirecionamento, com handoff gravado |
| `em_andamento` | `bloqueada` | harness ou agente | motivo informado |
| `bloqueada` | `pendente` | usuário ou principal | motivo resolvido |
| `em_validacao` | `concluida` | só o principal | RF-124 satisfeito |
| `em_validacao` | `reprovada` | principal, ou harness quando um teste falha | motivo por critério ou teste |
| `reprovada` | `em_andamento` | harness | mesmo responsável ou outro |
| `concluida` | `em_validacao` | harness | só pela autocorreção (RF-125) |
| qualquer, exceto `concluida` | `cancelada` | usuário ou principal | motivo |

`tasks/INDEX.md` é derivado (uma linha por tarefa: id, título, status, responsável) e regenerado a cada mudança.

### `handoff.md`
Seções obrigatórias, nesta ordem: `Projeto e branch` (com último commit); `Tarefa` (id e status); `De` e `Para` (agente e modelo, ou `a definir`); `Motivo` (`cota_esgotada` | `redirecionamento` | `manual` | `fim_de_sessao`); `Feito e testado`; `Falta`; `Arquivos tocados`; `Comandos de teste e último resultado`; `Decisões aplicadas` (slugs da memória); `Perguntas abertas`; `Data`. Há um handoff só por tarefa, no branch `harness/<tarefa>` (worktree da tarefa, ADR-0006); a tela mostra o da tarefa ativa. O anterior fica no histórico do git. Máximo de 200 linhas (RNF-109).

### `auditoria/trocas.jsonl`
Uma linha JSON por troca ou parada: `{ id, tipo: "troca", data, tarefa, de: { agente, modelo }, para: { agente, modelo } | null, motivo, categoria_detectada, versao_cli, disponivelEm?, commit?, passos_concluidos, resultado: "trocado" | "parado" | "falhou", erro? }`. `passos_concluidos` usa os nomes `handoff`, `commit`, `marcar_indisponivel`, `iniciar_proximo`, `avisar`. O mesmo arquivo recebe os eventos `tipo: "conclusao_invalida"` (RF-125), `tipo: "lock_tomado"` (RNF-102), `tipo: "perfil_amplo"` (RF-129: `{ id, tipo, data, projeto, habilitadoPor, acao: "habilitar" | "desabilitar" }`) e `tipo: "integracao"` (RF-130: `{ id, tipo, data, tarefa, branch, passo: "push" | "pr", origem: "automatico" | "repetir", commit, resultado: "ok" | "falhou", urlPr?, retentavel?, erro? }`). A troca admite linhas de progresso com o mesmo `id`: a última linha de cada `id` vence na leitura, e as anteriores permanecem (RNF-106; ADR-0003). O evento `tipo: "edicao_fora_da_api"` (`{ id, tipo, data, arquivo, detectadoPor }`) registra alteração de `.harness/` feita fora da API do harness (ADR-0006). Os eventos `troca`, `conclusao_invalida`, `lock_tomado`, `perfil_amplo` e `integracao` compõem o esquema da T020.

## Esclarecimentos técnicos decididos (delegados)
| ambiguidade | decisão | porquê (boa prática) |
|---|---|---|
| Como garantir que só o principal conclui | Transição validada por código (RF-124) e autocorreção na leitura (RF-125); o bloco do `AGENTS.md` só orienta | **Gate programático em vez de instrução no prompt:** a regra crítica vira código que reprova. Evita confiar que o agente obedece a um texto (1.4 workflows com gates). |
| Quem roda os testes do gate | O harness roda os comandos e lê o código de saída; o modelo avalia só os critérios | **Verificação determinística antes do julgamento do modelo:** o modelo não declara verde o que falhou (4.4 validação, 5.5 revisão humana e calibração). |
| Quem valida o trabalho | O principal, em instância separada da que executou | **Revisão por instância independente:** quem escreveu não revisa o próprio trabalho (4.6 revisão multi-instância). |
| Formato da saída do principal (tarefas, revisão, grill, validação) | Saída estruturada com esquema (`--json-schema`), validação e até 2 retentativas com o erro no prompt | **Saída estruturada validada com retentativa guiada pelo erro.** Evita parsear texto livre (3.6 CI com `-p`, 4.3 saída estruturada, 4.4 retentativa). |
| Como detectar cota | Classificador por adaptador com saídas gravadas; o que não é reconhecido vira `desconhecido` e para, sem trocar | **Erros estruturados com categoria e falha fechada:** troca indevida espalharia trabalho entre agentes sem motivo (2.2 erros estruturados, 5.3 propagação de erros). |
| Onde ficam o `session_id` e a cota esgotada | Estado local em `<SDD_HARNESS_HOME>/projetos/<id>/`, fora do git | São da máquina e da conta; versionar geraria conflito entre máquinas (1.7 sessões). |
| Tarefas num arquivo ou em vários | Um JSON por tarefa, com índice derivado | Menos conflito de merge entre agentes, validação por esquema, índice curto que preserva contexto (5.1 preservação de contexto). |
| Fato de memória | Um arquivo por fato (pedido do dono) com `fonte`, `data` e `certeza` | **Proveniência e incerteza explícitas**; o índice evita carregar toda a memória (5.6 proveniência). |
| Troca interrompida no meio | Passos registrados e retomada idempotente | Uma queda não pode duplicar commit nem iniciar dois agentes (5.3 propagação de erros). |
| Erro transitório | Até 2 retentativas com espera crescente, depois para e avisa | **Escalonamento com limite:** evita laço que gasta cota (5.2 escalonamento). |
| Lock | Arquivo de criação exclusiva, prazo de 120 s, tomada auditada | Sem serviço extra, funciona em Windows, macOS e Linux; o prazo evita lock eterno após queda. |
| Indisponibilidade sem horário informado | 60 minutos, ajustável pelo usuário na tela de agentes | Valor conservador que evita voltar ao agente esgotado em segundos; não muda produto nem custo. |
| Fonte da lista do GitHub | Reusa a API da base e, com conexão `gh`, o `gh repo list`, ambos normalizados | Reuso do que já está testado; uma forma normalizada para a tela. |

## Componente Claude e tarefas da prova
O modelo principal (Claude Code headless, D-081) conversa, faz o grill, gera spec e plano, revisa, quebra em tarefas e valida; os agentes executam. Testes: o motor do chat e os quatro CLIs são trocados por respostas gravadas (RNF-105), incluindo resposta fora do esquema (para a retentativa), cota esgotada de cada agente, erro de autenticação e erro desconhecido.

Tarefas CCAR-F exercitadas:
- 1.2 (coordenador e subagentes): o principal coordena os agentes de execução.
- 1.3 (passagem de contexto): handoff e prompt de retomada.
- 1.4 (gates e handoff para humano): aprovação do plano, gate de conclusão, parada sem agente.
- 1.6 (decomposição de tarefas): quebra do plano em tarefas com critérios.
- 1.7 (sessões e `--resume`): uma sessão principal por projeto.
- 2.2 (erros estruturados): classificação dos adaptadores.
- 3.1 (hierarquia de CLAUDE.md): apontadores em `CLAUDE.md` e `AGENTS.md`.
- 3.6 (Claude Code com `-p` e `--json-schema`): motor do chat.
- 4.1 (critérios explícitos): checklist da revisão e critérios por tarefa.
- 4.3 e 4.4 (saída estruturada, validação e retentativa).
- 4.6 (revisão multi-instância): validação pelo principal.
- 5.1 (preservação de contexto): memória por fato, índice curto, handoff.
- 5.2 e 5.3 (escalonamento e propagação de erros): retentativas limitadas, parada e aviso.
- 5.6 (proveniência e incerteza): `fonte`, `data` e `certeza` nos fatos.

## Fontes dos CLIs (consultadas em 2026-12-11)
| afirmação | fonte | certeza |
|---|---|---|
| `claude -p` com `--output-format json` devolve `result` e `session_id`; `--resume <id>` retoma a conversa; `--json-schema` devolve `structured_output` | Claude Code, "Run Claude Code programmatically" e "CLI reference" (https://code.claude.com/docs/en/headless, https://code.claude.com/docs/en/cli-reference) | confirmado na busca; flags exatas reconferidas no plano |
| `codex exec` roda sem interface; `--json` emite eventos em JSON Lines; `codex exec resume <SESSION_ID>` ou `--last` retoma; usa as credenciais salvas do CLI | OpenAI, "Non-interactive mode" (https://developers.openai.com/codex/noninteractive) | confirmado na busca |
| Texto ou código de saída de cota esgotada de cada CLI | nenhuma fonte oficial encontrada | NÃO VERIFICADO: o plano grava saídas de cada CLI antes de escrever os classificadores |
| Modo não interativo e retomada do Antigravity CLI e do Copilot CLI | não consultado nesta fase | NÃO VERIFICADO |
| `gh repo list` com saída JSON e `gh repo create` com visibilidade | manual do GitHub CLI, não consultado nesta fase | NÃO VERIFICADO |

## Fora de escopo
- Migrar este repositório para `.harness/`, ou mudar os hooks, gates e memória dele (D-083).
- Chave de API no orquestrador ou cobrança por uso de API (D-081).
- Dois agentes de execução ao mesmo tempo no mesmo projeto: na 0.9, um por vez, mais a sessão principal (D-088).
- Sincronizar `.harness/` entre máquinas além do git normal; `pull` e o merge continuam do usuário. A troca automática não faz push (D-085); o único push do harness é o do passo pós-conclusão do branch `harness/<tarefa>` (RF-130, D-090 e D-092), e o merge nunca é feito pelo harness.
- Agentes além dos quatro do catálogo (D-082); um novo exige spec própria.
- Guardar a transcrição da sessão principal em `.harness/`: a conversa fica só no estado local; a memória guarda fatos e decisões com fonte (D-091).
- Publicação da 0.9.0 no npm [PENDENTE: MA-P6].
- Notificação fora do navegador (celular, e-mail).

## Riscos
| risco | efeito | mitigação |
|---|---|---|
| A mensagem de cota muda numa versão nova de um CLI | troca não acontece ou acontece por engano | classificação fechada (`desconhecido` para e avisa); teste de contrato com saídas gravadas; versão do CLI registrada na auditoria |
| Agente edita `.harness/` fora da API | estado incoerente, conclusão sem validação | validação a cada leitura (RF-108) e autocorreção (RF-125) |
| Repositório público com `.harness/` | exposição do contexto do projeto | detector de segredos (RNF-101); aviso na inicialização quando o remoto é público |
| Falso negativo do detector de segredos | segredo versionado | padrões dos provedores e campos nomeados; o bloco do `AGENTS.md` recomenda gitleaks na esteira do projeto |
| A cota do principal acaba | nada é planejado nem concluído | tarefas ficam em `em_validacao`, com aviso e horário de retorno; sem principal alternativo na 0.9 (D-087) |
| Conflito de merge em `.harness/` entre máquinas | arquivo inválido | um arquivo por tarefa e por fato; a validação aponta o arquivo |
| Lock abandonado após queda | escrita travada | prazo de 120 s com tomada auditada |
| Mudança no `--resume` ou no `--json-schema` | sessão principal quebra | motor atrás de interface (RF-122) e teste de contrato do motor com respostas gravadas |
| Agente de execução publica com a credencial do usuário (helper do sistema, cofre do SO, chave SSH, login do `gh`) | push ou PR sem passar pelo gate de conclusão | três barreiras do RF-129 (lista de permissão, `ambienteDoFilho()` com teste de comportamento, push reescrito para destino inválido); o resíduo, com o agente contornando o ambiente de propósito no perfil amplo ou no Antigravity `sem_flag`, fica aceito no [ADR-0007](adr/0007-credencial-residual-do-agente.md), aceito na 0.9 com aviso (D-093) |

## Decisões do dono que esta spec usa
D-080 (pacote público genérico, base v0.8.0), D-081 (chat pelo `claude -p --resume`), D-082 (quatro agentes com adaptador), D-083 (`.harness/` só nos projetos do pacote), D-084 (fallback automático e auditado), D-085 (troca no branch `harness/<tarefa>` sem push), D-086 (repositório novo privado), D-087 (principal só Claude Code), D-088 (um agente por vez), D-089 (perfil restrito por padrão, amplo por projeto e auditado), D-090 (push do branch e PR depois de `concluida`, nunca merge), D-091 (transcrição fora de `.harness/`), D-092 (push e PR automáticos, sem confirmação), D-093 (MA-P9: resíduo do perfil amplo aceito na 0.9, com aviso).

## Perguntas ao dono
| id | pergunta | bloqueia | opções | recomendação |
|---|---|---|---|---|
| MA-P1 · **Respondida (D-085):** (b) branch `harness/<tarefa>`, sem push | Na troca automática (D-084), em que branch o harness comita, e ele faz push? | RF-118 (passo `commit`), H4.b | (a) commit no branch atual, sem push: simples, mas outra máquina não vê o trabalho; (b) commit num branch de trabalho do harness (`harness/<tarefa>`), sem push: protege o branch principal, deixa branches para limpar; (c) como (b), com push: continuidade entre máquinas, mas escreve no remoto do usuário sem ação dele | (b): não toca o branch principal e não escreve no remoto sem ação do usuário |
| MA-P2 · **Respondida (D-086):** (a) privado por padrão | Visibilidade padrão do repositório criado pelo `gh repo create` | RF-102, H1.c | (a) privado por padrão, mudável na hora: seguro, um clique a mais para quem quer público; (b) sem padrão, o usuário sempre escolhe: explícito, um passo a mais; (c) público por padrão: rápido, risco de expor `.harness/` | (a): nada público por padrão (Art. IV) |
| MA-P3 · **Respondida (D-091):** (a) não | A transcrição da sessão principal entra em `.harness/` (versionada)? | H5.a, RNF-101 | (a) não: só fatos e decisões viram memória, a conversa fica no CLI local; menos risco, perde o texto completo; (b) sim, resumida por sessão: rastro legível, mais tokens e risco de dado sensível; (c) sim, completa: tudo versionado, maior risco e repositório pesado | (a): a memória por fato preserva o que importa sem versionar a conversa |
| MA-P4 · **Respondida (D-087):** (a) só Claude Code na 0.9 | O papel `principal` pode ser de outro agente além do Claude Code? | RF-123, H5.d, risco "cota do principal" | (a) só Claude Code na 0.9, coerente com D-081; se a cota acabar, a validação espera; (b) qualquer agente, com motor de chat por adaptador: continuidade total, escopo bem maior; (c) Claude Code principal e um segundo par como "reserva" só para validar: meio-termo, exige validação por outro CLI | (a): mantém o escopo da 0.9 e a D-081; a reserva pode vir numa spec seguinte |
| MA-P5 · **Respondida (D-088):** (a) um por vez | Na 0.9, mais de um agente de execução pode trabalhar ao mesmo tempo no mesmo projeto? | fora de escopo, RNF-102, tela de agentes | (a) não, um por vez por projeto, mais a sessão principal: simples, sem conflito de arquivos; (b) sim, em worktrees separados: mais rápido, exige isolamento e merge | (a): o pedido fala em "um de cada vez ou alternando", e o lock fica simples |
| MA-P7 · **Respondida (D-089):** perfil restrito por padrão, amplo por projeto e auditado | Qual perfil de permissão os agentes de execução têm por padrão? | RF-129, T060 a T063 | (a) restrito por padrão e amplo só por projeto, com ação explícita e auditoria; (b) sempre amplo; (c) sempre restrito | (a): menor privilégio (Art. IV) sem travar projetos que precisam de mais |
| MA-P8 · **Respondida (D-090, gatilho em D-092):** push do branch da tarefa e `gh pr create` depois de `concluida`, automáticos, nunca merge | O harness integra o trabalho concluído? | RF-130, T074 | (a) só comita no branch da tarefa; (b) push e PR depois de `concluida`, nunca merge; (c) também faz o merge | (b): o merge continua do usuário |
| MA-P6 | A 0.9.0 será publicada no npm ao fim do projeto? | só a fase publicar | (a) sim, pelo workflow OIDC da base; (b) só depois de uso local por um período; (c) decidir na fase verificar | (c): a spec e o plano não dependem disso |
| MA-P9 · **Respondida (D-093):** (a) aceitar na 0.9 com o ADR-0007 e aviso na habilitação do perfil amplo | No perfil amplo (e no Antigravity sem flag de negação), o agente de execução roda com o mesmo usuário do SO e pode, de propósito, alcançar o cofre de credenciais, as chaves de `~/.ssh` e o login do `gh`. A 0.9 aceita esse resíduo ou exige isolamento no nível do SO? | T068 (rota e aviso do perfil amplo); nenhuma tarefa antes dela | (a) aceitar na 0.9 com o ADR-0007: as barreiras do RF-129 valem, e a tela de habilitação do perfil amplo mostra o aviso com os vetores restantes; sem escopo novo, mas o perfil amplo continua confiando no agente; (b) perfil amplo só dentro de sandbox ou contêiner sem acesso ao home do usuário (Docker, sandbox do SO ou outro usuário): fecha o resíduo, mas exige Docker ou configuração por SO, aumenta o escopo da 0.9 e quebra o login dos CLIs dentro do sandbox; (c) tirar o perfil amplo da 0.9 e deixar só o restrito: fecha o resíduo do perfil amplo sem escopo novo, mas muda a D-089 e trava projetos que precisam de mais permissão (o Antigravity `sem_flag` continua no ADR-0007) | (a): é a boa prática de defesa em profundidade com risco residual explícito, mantém a D-089 e deixa a (b) para uma spec seguinte, com medição de uso real |

## Próximo passo
Todas as perguntas foram respondidas (D-085 a D-093), exceto a MA-P6 (publicação no npm), que só bloqueia a fase publicar (T092); a MA-P9 foi respondida (D-093: risco residual aceito na 0.9, com aviso). A spec segue com o `tasks.md` corrigido para a reanálise focada (rodada 3, autorizada pelo dono só para R2-01 a R2-04).
