# ADR-0004: Telemetria pelo operador, schema fechado e limites do lote

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
Sem ingestão pela internet (D-099, P8=A): o operador envia o arquivo exportado com a CLI e as próprias credenciais. O arquivo sai do navegador e qualquer pessoa pode editá-lo, então é entrada não confiável (spec, E3).

## Decisão
- **Schema `telemetria-v1`:** fechado (`additionalProperties: false`), versionado, só números, enums e ids com regex; **nenhum campo de texto livre**. O mesmo arquivo valida no navegador (Ajv), na CLI e na Lambda `ValidarLote` (jsonschema).
- **Limites:** ≤ 10 MiB, ≤ 20.000 quadros, ≤ 25 detecções (confiança ≥ 0,05) e ≤ 64 rótulos por quadro. A CLI recusa antes de enviar; a Lambda recusa de novo, lendo o objeto com limite de bytes.
- **Transporte:** `PutObject` em `recebidos/` do bucket privado com a role `01-doom-operador`; `ValidarLote` move para `validados/` ou `rejeitados/`. O lote rejeitado não é processado nem vai ao Claude.
- **Ao Claude vai só derivado:** a tabela da varredura e uma amostra de até 40 quadros, por tools de leitura no gateway.

## Alternativas rejeitadas
- **API pública com identidade de convidado (04-A original):** descartada pelo dono (D-099).
- **Validar só no navegador:** a fronteira de confiança é a AWS.
- **Mandar o lote inteiro ao Claude:** custo e superfície de injeção maiores, sem ganho.

## Trade-offs
Sem texto livre, o relatório não pode citar "o que o jogador escreveu"; não há esse dado no jogo.

## Custo
S3 e Lambda: menos de US$ 0,03 por dia (plano).

## Risco
Lote forjado com gabarito falso. Mitigado pela linha de base em partidas separadas (RF-011) e pela aprovação humana com evidência.

## Tarefas da prova exercitadas
4.4 (validação estruturada antes de processar), 5.3 (erro de validação propagado como rejeição explícita, sem processamento parcial).

## Curso Skilljar relacionado
*Building with the Claude API*.

## O que um arquiteto sênior faria em produção
Ingestão autenticada com assinatura do cliente, quarentena de lotes, limites por remetente e um registro de esquema com compatibilidade verificada no CI.
