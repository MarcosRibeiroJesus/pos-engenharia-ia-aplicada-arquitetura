# ADR-0003 · Máquina de troca idempotente com registro só de acréscimo

- **Status:** proposto · **Data:** 2026-12-11 · **Requisitos:** H4.b, H4.c, RF-118..121, RNF-106 · **Decisões do dono:** D-084 (troca automática com handoff, commit, aviso e auditoria), D-085 (commit em `harness/<tarefa>`, sem push), D-088 (um agente por vez)

## Contexto
A troca tem cinco passos com efeito colateral (gravar handoff, comitar, marcar indisponível, iniciar o próximo agente, avisar). Se o processo do harness cair no meio, retomar não pode duplicar commit nem iniciar dois agentes. A auditoria precisa ser só de acréscimo (RNF-106), mas também guardar `passos_concluidos` (RF-118).

## Decisão
1. **Registro por eventos:** cada passo concluído acrescenta uma linha ao `auditoria/trocas.jsonl` com o mesmo `id` de troca e `passos_concluidos` acumulados; a linha final traz `resultado`. A leitura reduz por `id` (última linha vence). Nada é reescrito.
2. **Idempotência por passo:**
   - `handoff`: gerado de forma determinística (tarefa, `git log`, `git diff --stat`, último resultado de testes, saída final do agente resumida) e gravado pela API do store (detector de segredos incluso); regravar o mesmo conteúdo é inofensivo.
   - `commit`: no worktree da tarefa, com trailer `Harness-Troca: <id>`; antes de comitar, procura o trailer no branch `harness/<tarefa>` e pula se já existe. Sem alterações, registra `commit: null`. Nunca faz push (D-085).
   - `marcar_indisponivel`: grava `indisponivelAte` no estado local (operação de atribuição).
   - `iniciar_proximo`: grava a intenção `{ trocaId, agente }` em `execucao.json` antes do `spawn`; na retomada, se há processo vivo com esse `trocaId`, pula; senão, inicia (o agente retoma pelo handoff, então reiniciar é seguro).
   - `avisar`: evento com `id` da troca; a interface deduplica.
3. **Seleção do próximo (RF-119):** primeiro da ordem `fallback` que está em `agentes`, `disponivel()` e sem indisponibilidade ativa, excluindo o agente que acabou de esgotar. Nenhum → tarefa `bloqueada` (`sem_agente_disponivel`), `resultado: "parado"`, aviso com o horário do primeiro retorno.
4. **Redirecionamento manual (RF-121):** mesma máquina com motivo `redirecionamento`, começando por `parar()` no agente atual.
5. **Exclusão mútua:** uma troca por projeto por vez, sob o lock do store para as escritas e uma trava em memória para o fluxo; coerente com D-088.
6. **Retomada no início:** ao abrir o projeto, trocas sem `resultado` são retomadas do passo seguinte ao último concluído.
7. **Aviso em até 5 s (RF-120):** o evento sai pelo barramento logo após a classificação, antes dos passos lentos, e de novo no passo `avisar` com o resultado.

## Alternativas rejeitadas
- **Reescrever a linha da troca com os passos atualizados:** viola o só acréscimo e perde rastro em queda durante a escrita.
- **Estado da troca só em memória:** queda perde a troca e pode deixar a tarefa sem agente nem registro.
- **Fila externa ou banco (SQLite) para a troca:** mais robusto, mas o estado deixaria de viajar com o repositório; o JSONL versionado basta para um agente por vez.
- **Decidir a troca por prompt ao modelo principal:** não determinístico; D-084 pede código.

## Trade-offs
- O arquivo cresce com linhas de progresso (até 6 por troca); aceitável, e a tela mostra só a forma reduzida.
- A idempotência por trailer depende do histórico do branch; branch apagado pelo usuário no meio da troca faz o passo recomeçar, sem dano.

## Custo
US$ 0.

## Risco
Dois processos do harness no mesmo projeto (duas instâncias da interface) → o lock do store e a intenção em `execucao.json` com pid detectam a segunda instância, que se recusa a iniciar agente (`agente_ocupado`).

## Tarefas CCAR-F exercitadas
1.3 (passagem de contexto pelo handoff), 1.4 (workflow com gate programático e parada para humano), 5.3 (propagação de erros e retomada segura), 5.2 (escalonamento quando não há agente). Curso Skilljar relacionado: Claude Code in Action; Building with the Claude API (workflows agênticos).

## O que um arquiteto sênior faria em produção
Usaria um motor de workflow durável (sagas com passos compensáveis) e uma fila com entrega exatamente uma vez por chave de idempotência, com métricas de duração e falha por passo e alarme quando uma troca ficar sem resultado além de um prazo.
