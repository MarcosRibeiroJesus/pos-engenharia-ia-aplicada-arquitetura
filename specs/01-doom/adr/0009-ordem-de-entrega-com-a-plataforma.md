# ADR-0009: Ordem de entrega em relação à `00-plataforma-agentes`

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
A parte AWS consome a plataforma pelo módulo `registro-produto` (RNF-009), que ainda não existe: a plataforma está na fase implementar com 15 de 63 tarefas, e o módulo é a fase 3 dela (T030 a T038), com a dependência de prazo na fase 4 (T040 a T043).

## Decisão
- **Bloco A (sem AWS):** port, build, worker, agente, telemetria, varredura e Playwright.
- **Bloco B (Claude com respostas gravadas):** proponente, relator, gate e validação; cliente MCP copiado do agente de exemplo da plataforma.
- **Bloco C (Terraform do Doom):** só depois de T030 a T038 e T040 a T043 da plataforma no `main`; nenhuma cópia do módulo.
- **Bloco D (Floci e demonstração):** depois do C e com a plataforma verde nos próprios testes.
- As tarefas do Bloco C citam os ids da plataforma de que dependem, e a fase analisar confere.

## Alternativas rejeitadas
- **Copiar o módulo para o Doom:** duas versões da governança; quebra a ADR-0006 da plataforma e o gate de recursos brutos.
- **Bedrock direto até a plataforma ficar pronta:** descartado pelo dono (P5=B).

## Trade-offs
A demonstração com Claude depende do calendário da plataforma; o jogo no Pages não.

## Custo
Nenhum.

## Risco
Atraso da plataforma (R7). Os blocos A e B cobrem a maior parte do trabalho.

## Tarefas da prova exercitadas
1.6 (decomposição em blocos com dependências explícitas), 5.3 (dependência tratada como pré-condição, não como falha silenciosa).

## Curso Skilljar relacionado
*Claude Code in Action*.

## O que um arquiteto sênior faria em produção
Contrato da plataforma versionado com ambiente de homologação próprio, para os produtos integrarem contra uma versão estável antes da produção.
