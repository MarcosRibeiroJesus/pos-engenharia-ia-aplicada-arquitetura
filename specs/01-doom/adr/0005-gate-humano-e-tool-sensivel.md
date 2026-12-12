# ADR-0005: Gate humano com task token e tool `sensivel` no gateway

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
RF-008 e RF-009: só a proposta aprovada por um humano grava o limiar vigente, sem endpoint público. RNF-009: consumo completo da plataforma, com Cedar em `ENFORCE`, em que tool `sensivel` não tem `permit` para agentes.

## Decisão
- **Gate programático** em Lambda própria, depois do agente e independente dele: limites [0,10; 0,90], citações existentes no lote, evidência não vazia. Reprovou: `Fail`. `sem_evidencia`: termina sem aprovação.
- **Espera humana:** estado `.waitForTaskToken` (Step Functions Standard), token gravado no DynamoDB com a proposta (padrão do AWS Compute Blog citado no ADR-0001), `TimeoutSeconds` de 6 h. A métrica `AprovacaoPendente` dispara alarme no tópico da plataforma.
- **Aplicação pelo gateway:** o dono, com `01-doom-aprovacao`, chama `aplicar_limiar(proposta_id)` pelo AgentCore Gateway. O Cedar gerado pelo `registro-produto` só tem `permit` dessa role para essa tool. O alvo `01-doom-aplicacao` (Lambda com a única permissão `ssm:PutParameter` no vigente) confere o estado com escrita condicional, grava o parâmetro e chama `SendTaskSuccess`. Rejeitar: `SendTaskFailure`.
- **Duas Lambdas-alvo:** leitura e aplicação separadas, uma role por função.

## Alternativas rejeitadas
- **Aprovação só por `SendTaskSuccess` e escrita pela própria máquina de estados:** funciona, mas a regra "o agente não grava" fica só no IAM; com a tool `sensivel`, ela fica também na política avaliada pelo serviço e aparece nas métricas de decisão.
- **Aprovação por link de e-mail:** exige endpoint público.
- **O agente propõe e grava, com o humano revisando depois:** inverte o gate.

## Trade-offs
Dois passos (tool e callback) em vez de um; a escrita condicional no DynamoDB evita aplicar duas vezes ou aplicar proposta expirada. **Separação de funções no lab:** se o mesmo principal operar e aprovar (D01-P13, opção A), a separação fica só entre roles.

## Custo
Centavos: transições do Step Functions e uma invocação; a espera não custa.

## Risco
Floci sem `.waitForTaskToken` (R3 do plano) e sem invocação MCP: provado na demonstração (DM-03).

## Tarefas da prova exercitadas
1.4 (gate programático e handoff para humano), 2.1 (interface da tool com argumento mínimo, só o id da proposta), 2.3 (cada agente vê só as tools dele), 5.2 (escalonamento ao humano com contexto: proposta e evidências).

## Curso Skilljar relacionado
*Introduction to Model Context Protocol*; *Claude with Amazon Bedrock*.

## O que um arquiteto sênior faria em produção
Principais distintos para operar e aprovar, aprovação com dois revisores para mudanças fora de uma faixa, trilha de auditoria imutável e expiração automática de propostas.
