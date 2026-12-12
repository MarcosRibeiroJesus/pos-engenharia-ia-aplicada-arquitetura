# ADR-0006: Componente Claude: saída por `tool_use`, validação, retentativa, modelo e teto

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
Dois componentes com Claude (spec): proposta de limiar (RF-007 a RF-012) e relatório pós-partida (RF-013). Ambos são extração estruturada com evidência citada, testados com respostas gravadas (Art. III, D-006).

## Decisão
- **Saída estruturada por tool local do `Converse`:** `propor_limiar` (`limiar`, `fases`, `evidencias[{partida, quadro, motivo}]`, `sem_evidencia`) e `emitir_relatorio` (`fases_com_erro`, `causas`, `evidencias`, `incerto`), com `tool_choice` forçando a tool de saída no último turno. Elas não são alvos do gateway: não executam nada.
- **Leitura pelo gateway:** as tools de leitura (`ler_varredura`, `ler_quadros`, `ler_resumo_lote`) são chamadas por MCP com SigV4; os resultados passam por `ApplyGuardrail` (`source=INPUT`) antes de entrar no contexto.
- **Loop pelo `stopReason`:** até 10 turnos; `tool_use` chama a tool; `end_turn` sem a tool de saída conta como tentativa inválida.
- **Validação e retentativa:** o validador em código (o mesmo do gate) devolve ao modelo o erro específico (citação inexistente, fora dos limites, schema) e tenta de novo, até 3 tentativas. Depois disso, a execução falha com a categoria do erro, sem resultado parcial. "Sem evidência" é válido.
- **Incerteza:** `incerto` é obrigatório quando a afirmação não tem quadro que a sustente; o validador rejeita afirmação sem evidência e sem `incerto`.
- **Calibração (5.5):** todas as propostas do dia passam por revisão humana (`doom-cli revisar`); o relatório mostra concordância e n, e a proposta só conta como ganho se vencer a linha de base nas partidas separadas (RF-011).
- **Modelo:** Claude Haiku 5.5 pelo perfil `01-doom-perfil`. A tarefa é ler uma tabela pequena e citar ids; a validação em código pega o erro, e a retentativa corrige. Trocar para um modelo maior é mudança de catálogo, medida pela concordância.
- **Teto:** 200 chamadas e 1.200.000 tokens por dia, contador atômico no DynamoDB; ao passar, falha fechada (`teto_atingido`, não retentável) e alarme.
- **Erros:** categorias do mapa de erros do contrato da plataforma (RF-011 dela), retentativa 1, 2 e 4 s só nas retentáveis.

## Alternativas rejeitadas
- **JSON em texto livre com parse:** sem garantia de forma; o `tool_use` com schema é o padrão recomendado.
- **Pedir ao modelo que verifique as próprias citações:** a verificação é determinística e fica no código.
- **Sonnet ou Opus por padrão:** custo maior sem ganho medido.
- **Message Batches:** volume de um dia não justifica a latência do lote.

## Trade-offs
Haiku pode errar mais citações, o que custa retentativas (já contadas no teto).

## Custo
Claude ≈ US$ 0,20 e guardrail ≈ US$ 0,69 no dia (plano).

## Risco
Modelo propõe sempre o ótimo da varredura (sem valor agregado). É o resultado esperado em parte; o RF-011 deixa o componente só como explicação se não houver ganho.

## Tarefas da prova exercitadas
1.1 (loop pelo `stopReason`), 2.2 (erros estruturados com categoria e retentável), 4.3 (saída via `tool_use`), 4.4 (validação e retentativa com feedback), 5.3 (propagação de erro sem resultado parcial), 5.5 (calibração contra humano), 5.6 (proveniência e incerteza).

## Curso Skilljar relacionado
*Building with the Claude API*; *Claude with Amazon Bedrock*.

## O que um arquiteto sênior faria em produção
Conjunto de avaliação versionado com casos reais rotulados, avaliação contínua (AgentCore Evaluations) antes de trocar modelo ou prompt, e limites de custo por produto no gateway de inferência.
