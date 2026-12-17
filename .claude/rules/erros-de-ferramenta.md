---
paths:
  - "scripts/**/*.py"
  - "harness/**/*.py"
  - "modulos/**/src/**"
  - "plataforma/**/src/**"
  - "packages/**"
---
# Erros de ferramenta: o agente precisa saber o que fazer (D-112)

Vale para tools de servidores MCP (`isError`) e para o `tool_result` da Messages API (`is_error`), em todo componente com Claude do repositório.

## Três distinções
1. **Falha não é resultado vazio.** Falhou o acesso (timeout, serviço fora, sem permissão)? Devolva erro, e o agente decide se tenta de novo. A consulta deu certo e não achou nada? Devolva sucesso com lista vazia (`isError: false`, `resultados: []`), nunca erro.
2. **Retentativa por tipo.** Só o erro transitório se retenta (timeout, indisponível, limite de taxa). Erro de validação se corrige antes de tentar de novo. Erro de negócio ou de permissão não se retenta.
3. **Mensagem que orienta.** A mensagem diz o que corrigir ou o que aconteceu, com o nome do parâmetro e o formato esperado: "O parâmetro `data` deve estar no formato AAAA-MM-DD." Nunca só "a operação falhou".

## Contrato
Todo erro devolve:
- `isError: true` (MCP) ou `is_error: true` no `tool_result` (Messages API);
- `tipo`: `transitorio`, `validacao`, `negocio` ou `permissao`;
- `categoria`: o motivo específico (por exemplo `data_invalida`, `aula_nao_encontrada`);
- `retentavel`: verdadeiro só quando o tipo é `transitorio`;
- `mensagem`: o que fazer.

Exceção que vaza para o transporte é bug: capture e devolva no contrato.

## Conferência
`harness/erros_ferramenta.py` tem o contrato. O teste `harness/testes/test_erros_de_ferramenta.py` lê o código de `scripts/` e `harness/` e reprova erro fora do contrato. Nos projetos (`modulos/`, `plataforma/`), o teste de contrato de cada tool cobre os mesmos três pontos (skill `servidor-mcp` ou `componente-claude`).

## Observabilidade
- O hook `registrar_uso.py` grava, a cada resposta, o campo `erros_ferramenta` em `harness/uso/<sessao>.json`: chamadas, erros por `tipo` (os quatro do contrato, mais `nativa` para tool do próprio agente e `sem_contrato` para tool MCP que devolveu erro fora do contrato), as tools com mais erros (só nomes de uma lista fechada: tools nativas, `mcp__<servidor>` para os servidores do `.mcp.json` e `mcp__externo` para os demais, porque o nome vem do modelo e o registro é público) e as **retentativas indevidas** (a mesma chamada repetida depois de erro não transitório).
- `python3 harness/erros_ferramenta.py relatorio` soma todas as sessões; o painel (`scripts/uso/uso.py painel`) mostra o tile "Erros de ferramenta".
- A negação de permissão do próprio agente conta como `permissao`: repetir a mesma chamada depois dela é retentativa indevida.
- **Base SQLite por chamada** (D-115): o mesmo hook grava uma linha por chamada de ferramenta (sessão, fio, modelo, tool, servidor MCP, erro, tipo, retentativa indevida) em `<git-common-dir>/harness-observabilidade.sqlite` (ou `HARNESS_OBS_DB`), fora do repositório público. `python3 harness/observabilidade.py piores --por modelo|tool|mcp` mostra quem mais falha; `importar` refaz a base a partir dos transcripts; `sql "<SELECT>"` consulta só de leitura (visões `falhas_por_modelo`, `falhas_por_tool`, `falhas_por_mcp`, `falhas_por_tipo`).
- Sinais para agir: `sem_contrato` acima de zero pede corrigir a tool; retentativa indevida pede melhorar a mensagem de erro, porque o agente não entendeu o que corrigir. Os dois viram caso de eval do harness (D-113).
