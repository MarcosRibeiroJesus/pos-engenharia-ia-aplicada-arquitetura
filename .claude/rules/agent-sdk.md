---
paths:
  - "harness/especialistas.json"
  - "harness/harness.config.json"
  - "harness/config_agentes.py"
  - "harness/sincronizar_agentes.py"
  - "packages/sdd-harness/**"
---
# Agentes do harness com o Claude Agent SDK (D-105 a D-109)

Decididas pelo dono em sessão de perguntas (grill-me) em 16/12/2026.

- **Motor (D-105):** o harness define, em código, quais ferramentas e qual tipo de agente cada tarefa usa. O motor fica em TypeScript, no pacote `sdd-harness`, atrás da interface única do motor de chat (`enviar`, RF-122). A fonte dos papéis continua sendo `harness/especialistas.json`; não crie uma segunda lista de agentes em código.
- **Conexão por papel (D-106):** dois adaptadores.
  - `cli`: chama a CLI que o próprio usuário instalou e logou (no Claude Code, a assinatura dele). O harness nunca toca no login.
  - `api-key`, `bedrock` e `vertex`: Agent SDK. A documentação do SDK proíbe, sem aprovação da Anthropic, oferecer o login da assinatura do claude.ai em produto de terceiros; por isso o SDK nunca usa a assinatura.
  - Conexão do SDK só vale para o agente `claude-code`; Antigravity e Copilot usam a CLI deles.
- **Modelo padrão documentado (D-107):** papel sem escolha do cliente usa o `modelo` do papel em `harness/especialistas.json`, pelo nível da tarefa em `harness/agentes.json`: Opus para decidir e revisar, Sonnet no equilibrado, Haiku no mecânico. Use o apelido da família (`opus`, `sonnet`, `haiku`), nunca um id de versão.
- **Limites por papel (D-108):**
  - cada papel declara só as ferramentas da tarefa (`ferramentas`);
  - todos têm negados o `Agent` (sem subagente aninhado), push com força e `gh pr merge` (`comum.disallowedTools`);
  - teto de turnos: `comum.max_turnos`, sobrescrito por papel em `max_turnos`, gerado como `maxTurns` em `.claude/agents/`;
  - conexão que cobra por uso exige `teto_usd_execucao` (vira `maxBudgetUsd` no SDK);
  - `bypassPermissions` não é aceito.
- **Configuração do cliente (D-109):** `harness/harness.config.json`, versionado e sem segredo, com `padrao` e `papeis` (agente, modelo, conexão, teto, modo de permissão, turnos). A chave fica só no ambiente ou no secret do CI. No pacote, o `sdd-harness init` pergunta e grava esse arquivo; um arquivo local ignorado pelo git pode sobrepor por máquina.
- **Como conferir:** `python3 harness/config_agentes.py validar` (o teste `harness/testes/test_config_agentes.py` roda no CI) e `python3 harness/config_agentes.py resolver <papel>` para ver o efetivo.
