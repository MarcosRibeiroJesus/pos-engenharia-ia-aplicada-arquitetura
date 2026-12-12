# ADR-0006 · Worktree por tarefa e plano de controle no checkout principal

- **Status:** proposto · **Data:** 2026-12-11 · **Requisitos:** H1.d, H4.b, H5.f, RF-103, RF-118, RF-125, RF-126 · **Decisões do dono:** D-085 (commit da troca em `harness/<tarefa>`, sem push), D-088 (um agente de execução por vez)

## Contexto
D-085 pôs o commit da troca no branch `harness/<tarefa>`. Se o agente trabalhasse no checkout do usuário, o harness teria de trocar o branch dele (`git switch`), atrapalhando quem está editando e misturando o estado de tarefas diferentes em branches diferentes. Ao mesmo tempo, o estado das tarefas, a auditoria e a configuração precisam de uma cópia única e oficial.

## Decisão
1. **Trabalho da tarefa em worktree:** `git worktree add <SDD_HARNESS_HOME>/projetos/<id>/worktrees/<tarefa> -b harness/<tarefa> <HEAD do usuário>` ao iniciar a tarefa (reaproveitado se já existe). O agente roda ali; commits da troca e do envio para validação ficam nesse branch, sem push.
2. **Plano de controle no checkout principal:** `.harness/` do caminho registrado do projeto é a cópia oficial de `config`, `memory`, `plan`, `tasks` e `auditoria`. O CLI chamado de dentro de um worktree acha o checkout principal por `git rev-parse --git-common-dir` e escreve lá, sob o lock único (ADR-0004).
3. **Handoff com a tarefa:** `.harness/handoff.md` é gravado no worktree da tarefa e entra no commit da troca, viajando com o branch; o próximo agente o lê ali. A tela mostra o handoff da tarefa ativa.
4. **Sem commit automático no branch do usuário:** mudanças do plano de controle ficam como alterações não comitadas no checkout principal; a interface mostra e oferece "comitar `.harness/`" como ação explícita.
5. **Caminhos do harness no worktree são somente leitura para o agente:** antes de cada commit no worktree, alterações em `.harness/tasks/`, `.harness/auditoria/`, `.harness/plan/aprovacao.json` e `.harness/config.json` são revertidas e auditadas (`edicao_fora_da_api`).
6. **Limpeza:** o worktree é removido (`git worktree remove`) quando a tarefa é `cancelada`, ou após a integração do branch, que é feita por PR aberto pelo harness com `gh pr create` depois de `concluida` (D-090); o worktree sai quando o PR é mergeado ou fechado. O branch nunca é apagado pelo harness.

## Alternativas rejeitadas
- **`git switch` no checkout do usuário:** muda o branch sob os pés de quem edita e exige árvore limpa.
- **Plano de controle replicado em cada branch:** o estado das tarefas divergiria por branch e se perderia ao trocar.
- **Branch órfão dedicado ao estado (como uma memória compartilhada):** isolado, mas exige commit e sincronização constantes e foge do contrato da spec (`.harness/` no repositório).
- **Comitar o plano de controle automaticamente no branch do usuário:** escreve no branch dele sem ação dele, contra o espírito da D-085.

## Trade-offs
- Mais um diretório por tarefa (espaço em disco; caminho longo no Windows mitigado por ficar sob `<SDD_HARNESS_HOME>`).
- O plano de controle depende de o usuário comitar para ser versionado de fato; a tela lembra.
- Prepara o caminho para paralelismo futuro, que a 0.9 não usa (D-088).

## Custo
US$ 0.

## Risco
Usuário apaga o worktree ou o branch à mão → o executor detecta (`git worktree list`), marca a tarefa `bloqueada` com motivo e não recria sem ação.

## Tarefas CCAR-F exercitadas
1.2 (coordenador e subagentes com isolamento de trabalho), 1.6 (uma tarefa, um branch, um escopo), 5.1 (estado oficial único e handoff junto do trabalho). Curso Skilljar relacionado: Claude Code in Action (worktrees e sessões paralelas).

## O que um arquiteto sênior faria em produção
Rodaria cada worktree num ambiente isolado (contêiner) com credenciais mínimas, integraria por pull request com revisão e CI, e coletaria lixo de branches e worktrees por política de idade.
