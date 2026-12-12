# ADR-0008: Cobertura do Floci e lacunas do emulador

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
A integração roda no Floci só com o projeto completo (Art. III). A CLI `floci` não está instalada nesta máquina. Evidências usadas: [lista de serviços](https://floci.io/floci/services/) e [página de Step Functions](https://floci.io/floci/services/step-functions/) do Floci (vistas em busca em 2026-12-12), o ADR-0009 da plataforma (2026-11-19) e o ADR-0008 da D02 (2026-11-21), que listam S3, Lambda, DynamoDB, Step Functions, SNS, KMS, IAM, STS, CloudWatch, X-Ray, Budgets, SSM, Bedrock Runtime (stub) e AgentCore (plano de controle).

## Decisão
- **No Floci:** S3, Lambda, Step Functions com o fluxo completo (validação, varredura, proponente e relator com `modo_llm = gravado`, gate, espera e aprovação simulada), DynamoDB, SSM, KMS, CloudWatch e IAM; alvos registrados no gateway (plano de controle).
- **Fora do Floci, com evidência na documentação do emulador:** guardrail, perfil de inferência, Cedar e invocação MCP do gateway. A prova fica no `terraform test` com mock e na demonstração (DM). A variável de separação da parte não emulada do `registro-produto` (T038 da plataforma) desliga esses recursos no root de teste.
- **A confirmar na primeira tarefa de integração:** `.waitForTaskToken` e `SendTaskSuccess` no Floci (`floci aws services` e a documentação). Se faltar, a lacuna entra no relatório com evidência e o DM-03 prova o fluxo na AWS real.
- **Nunca alterar código correto para agradar o emulador.**

## Alternativas rejeitadas
- **Mock próprio do gateway e do Cedar no Floci:** provaria o mock, não o serviço.

## Trade-offs
A integração não prova a política nem o guardrail; isso fica na demonstração.

## Custo
Zero (local).

## Risco
Diferença de semântica do task token no emulador (R3 do plano).

## Tarefas da prova exercitadas
3.6 (CI com integração), 5.6 (lacunas com evidência).

## Curso Skilljar relacionado
*Claude Code in Action*.

## O que um arquiteto sênior faria em produção
Ambiente efêmero real por PR para os serviços sem emulação, com destroy automático e orçamento.
