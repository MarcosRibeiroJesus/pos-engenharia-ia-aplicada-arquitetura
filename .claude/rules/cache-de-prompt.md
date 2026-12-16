---
paths:
  - "harness/especialistas.json"
  - "harness/sincronizar_agentes.py"
  - ".claude/settings.json"
  - ".claude/hooks/**"
  - ".claude/skills/**"
  - "packages/sdd-harness/**"
---
# Cache de prompt no harness (D-110)

O cache é automático no Claude Code e no Agent SDK: a requisição reaproveita o prefixo já processado, na ordem ferramentas → prompt de sistema → contexto do projeto → conversa. Uma mudança em qualquer ponto do prefixo refaz tudo o que vem depois. O trabalho do harness é manter o prefixo estável.

- **Hooks:** injetam texto como mensagem, no fim da conversa, e só o que mudou (regra 5 do `AGENTS.md` §9). Nunca reescrevem `CLAUDE.md`, regras ou skills durante uma sessão para passar informação.
- **Skills e comandos:** `model:` no frontmatter só com `context: fork`. Sem o fork, a skill troca o modelo da conversa principal e a próxima requisição relê tudo sem cache.
- **`.claude/settings.json`:** não desligue o cache (`DISABLE_PROMPT_CACHING*`) nem force 5 minutos (`FORCE_PROMPT_CACHING_5M`). Servidor MCP e plugin com MCP entram no início da sessão, não no meio de uma tarefa.
- **Especialistas:** o TTL do subagente é 5 minutos. Papel cujos comandos passam disso declara `cache_ttl: 1h` no catálogo; o gerador escreve `experimental.cacheTtl`. Na assinatura, o Claude Code ignora o `1h` quando a conta já está em créditos de uso.
- **Motor do Agent SDK (`sdd-harness`):** opções estáveis por papel durante a execução (mesmo modelo, mesmas ferramentas, mesmo prompt de sistema); o que muda por tarefa vai no prompt, depois do prefixo. Em execuções automatizadas em várias máquinas, tire a memória automática do prompt de sistema (documentação do SDK, "improve prompt caching across users and machines"). Com chave de API ou Bedrock, o TTL padrão é 5 minutos: use `promptCacheTtl: "1h"` só em papel com pausas longas, e leia `cache_read_input_tokens` e `cache_creation_input_tokens` no resultado.
- **Conferência:** `python3 -m unittest harness/test_harness.py` (teste `test_cache_de_prompt.py`) e o acerto do cache no `uso.py painel`.
