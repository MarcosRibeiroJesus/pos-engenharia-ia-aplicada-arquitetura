---
name: evolucao-do-harness
description: Mudar o próprio harness (harness/, .claude/, .githooks/, workflows do harness, templates SDD) até uma versão estável e testada (D-027). Use ao criar ou alterar scripts, hooks, gates, skills, especialistas ou modelos do harness.
---

# Evoluir o harness

O pacote npm unificado `@marcosribeirojesus/sdd-harness` (`packages/sdd-harness/`, binário `sdd-harness`) foi autorizado pelo dono na versão `0.8.0` no `npmjs.com` público (D-080, atualizando a D-027), mantendo o pacote 100% genérico sem referências à pós e com conexão GitHub multi-repositório. Novas publicações continuam exigindo decisão do dono ou disparo controlado pelo modelo OIDC `harness/modelos/publish-npm.yml`.

**Escopo do pacote (D-118):** entra tudo que não é 100% específico deste repositório. Item misto entra generalizado; exclusão exige motivo escrito. Ao criar script, hook, regra, skill ou especialista, classifique-o pela tabela "Regra de inclusão" de `specs/00-harness-nucleo-ciclo/spec.md`.

## Regras de toda mudança
1. **Teste primeiro:** em `harness/testes/test_<assunto>.py` (D-043) ou nos testes de `.claude/hooks/`. Um arquivo por assunto: use o arquivo do assunto que você está mudando, ou crie um novo, com uma docstring dizendo o assunto. O que mais de um assunto usa vai em `harness/testes/comum.py`. Nunca escreva testes no `harness/test_harness.py`, que é só o ponto de entrada. Estado compartilhado é testado em repositório git temporário.
2. **Só biblioteca padrão do Python 3** nos scripts do harness. Dependência nova precisa de ADR.
3. **Arquivo gerado nunca se edita à mão:** mude `harness/especialistas.json` e rode `python3 harness/sincronizar_agentes.py`.
4. **Núcleo genérico:** regra que só vale para a pós vai no `CLAUDE.md`, na memória compartilhada ou em skills específicas, não no código do harness.
5. **Registro:** suba a versão e escreva a mudança em `harness/VERSAO.md`, com os critérios de estabilidade afetados.
6. **CI verde** no workflow `harness.yml` antes do merge.

## Critérios de estabilidade
Estão em `harness/VERSAO.md`. Quando todos estiverem atendidos, leve ao dono a pergunta "publicar o pacote?". Nunca publique por conta própria.
