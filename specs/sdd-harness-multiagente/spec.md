# Spec: harness multiagente com projeto ativo, memória `.harness/` e orquestração no navegador

- **Projeto:** `sdd-harness-multiagente` · **Base:** `specs/sdd-harness-npm/` (v0.8.0, branch `harness/pacote-npm-generico`) · **Versão alvo:** `0.9.0`
- **Fase:** especificar (em escrita)
- **Artigos da constituição:** I, II, III, IV, V, VII, VIII

## Objetivo
Evoluir o pacote `sdd-harness` para que Claude Code, Codex, Antigravity e Copilot trabalhem no mesmo projeto, um de cada vez ou alternando, compartilhando memória, plano, tarefas e estado versionados no próprio repositório (`.harness/`). Uma sessão principal por projeto, no navegador, conversa, planeja, delega e valida.

## Decisões do dono (2026-12-11)
| id | decisão | efeito na spec |
|---|---|---|
| D-081 | O chat da sessão principal roda o CLI do Claude Code em modo headless (`claude -p --resume`, saída JSON), com o login que já existe na máquina. Não usa chave de API. | Não há componente de chave de API no orquestrador. O teto de custo é o limite da assinatura do usuário. O motor fica atrás de uma interface, para os testes usarem respostas gravadas. |
| D-082 | O catálogo soma o Codex aos três agentes atuais: Claude Code, Codex, Antigravity e Copilot. | Um adaptador por agente (iniciar, conectar, detectar cota esgotada, retomar pelo handoff), com teste de contrato em cada um. |
| D-083 | A pasta `.harness/` vale só para os projetos geridos pelo pacote. Este repositório continua com `harness/` e o branch `memoria-compartilhada`; a migração dele fica para uma spec própria, depois. | Fora de escopo: mudar os hooks, os gates e a memória deste repositório. |
| D-084 | Quando um agente esgota a cota, a troca é automática: o harness grava o handoff, comita o trabalho, inicia o próximo agente da ordem de fallback e avisa o usuário. | A troca é decidida por código (detector e máquina de estados), não por prompt. Toda troca entra no registro de auditoria. Se nenhum agente estiver disponível, o harness para e avisa. |

## Requisitos de entrada (pedido do dono, a detalhar nesta spec)
1. **Projeto ativo:** escolher um repositório do GitHub (`gh repo list`), um projeto local registrado ou um projeto novo (com `gh repo create` opcional). Trocar de projeto preserva o estado de cada um.
2. **Memória no repositório:** `.harness/memory/` (um arquivo por fato, índice `INDEX.md`), `.harness/plan/`, `.harness/tasks/` (status, responsável com agente e modelo, critérios de aceite), `.harness/handoff.md` e `.harness/config.json` (agentes, ordem de fallback, modelos por papel). `CLAUDE.md` e `AGENTS.md` apontam para `.harness/`. Segredo nunca entra na memória; registra-se só onde ele fica.
3. **Início de projeto:** contexto e grill opcionais (uma pergunta por vez), gerando a spec e o plano em `.harness/plan/`. O modelo principal revisa, e o usuário aprova antes de implementar. Se o usuário pular as etapas, isso fica registrado.
4. **Agentes e continuidade:** o usuário escolhe os agentes e a ordem de fallback. A troca segue a D-084, e cada troca é registrada (quem, quando, motivo).
5. **Sessão principal:** conversar, planejar, replanejar, quebrar em tarefas, delegar e redirecionar a agentes e modelos. Os papéis por modelo são configuráveis (principal ou execução). Nenhuma tarefa é concluída sem a validação do modelo principal contra os critérios e os testes.
6. **Telas:** seleção e criação de projeto, sessão principal, painel de tarefas e agentes, e memória e plano.

## Histórias, requisitos e critérios de aceite
[PENDENTE: escritos pelo especificador nesta fase]
