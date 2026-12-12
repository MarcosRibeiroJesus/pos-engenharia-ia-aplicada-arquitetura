# ADR-0004 · Formato e concorrência de `.harness/`: lock, escrita atômica, detector de segredos e contrato validado

- **Status:** proposto · **Data:** 2026-12-11 · **Requisitos:** H2, RF-104..108, RNF-101, RNF-102, RNF-104, RNF-106, RNF-108, RNF-109 · **Decisões do dono:** D-083 (`.harness/` só nos projetos do pacote), D-088 (um agente de execução por vez)

## Contexto
`.harness/` é escrito pela interface, pelo CLI chamado pelos agentes e pela máquina de troca, possivelmente ao mesmo tempo. É versionado, pode ir para um remoto público e é lido por agentes de famílias diferentes. Precisa ser íntegro, sem segredo e barato de carregar no contexto.

## Decisão
1. **Uma porta de escrita:** `harness-store.escrever(relativo, conteudo)` é o único caminho para o disco. Ordem: resolver o caminho e exigir que fique dentro de `.harness/` → detector de segredos → validação do contrato → lock → escrita atômica. Falha em qualquer etapa não deixa arquivo, nem temporário.
2. **Lock:** `.harness/.lock` criado com `open(..., 'wx')` contendo `{ pid, dono, criadoEm }`. Espera até 10 s com recuo; depois `lock_ocupado` retentável. Lock com mais de 120 s **e** pid inexistente (`process.kill(pid, 0)`) é tomado, com evento `lock_tomado` na auditoria. Um único lock por projeto (grão grosso), suficiente com um agente por vez.
3. **Escrita atômica:** temporário em `.harness/tmp/` (mesmo volume), `fsync`, `rename`; no Windows, até 5 retentativas curtas de `rename` em `EPERM`/`EBUSY`. Leitores não pegam lock: o `rename` garante que nunca veem arquivo parcial.
4. **Detector de segredos:** padrões dos provedores (Anthropic, OpenAI, Google, GitHub clássico, fine-grained e OAuth, chave de acesso AWS, PEM) e campos JSON cujo nome contém `token`, `secret`, `senha`, `password` ou `apikey` com valor que não começa por `env:` ou `cofre:`. Achado recusa a escrita inteira com `segredo_detectado` e a orientação de registrar só onde o segredo fica. Os padrões ficam numa tabela testada com um exemplo sintético de cada.
5. **Contrato validado por esquema próprio:** esquemas JSON em `esquemas/` e um validador de subconjunto (`type`, `required`, `properties`, `additionalProperties`, `enum`, `pattern`, `items`, `minItems`, `minLength`, `const`). Um teste reprova esquema que use palavra-chave fora do subconjunto. Os mesmos esquemas vão para o `--json-schema` do motor.
6. **Formatos:** um arquivo por fato e por tarefa (menos conflito de merge, leitura seletiva); índices `INDEX.md` de uma linha por item, regenerados na mesma operação sob lock; handoff de no máximo 200 linhas; fatos com `fonte`, `data`, `certeza` obrigatórios.
7. **`.harness/.gitignore`** exclui `.lock` e `tmp/`.
8. **Apontadores:** bloco delimitado em `CLAUDE.md` e `AGENTS.md`, substituído de forma idempotente; o resto do arquivo preservado byte a byte (inclusive `CRLF`). O bloco orienta (ler índice e handoff, usar o CLI para status, nenhum segredo); a garantia vem dos gates em código (ADR-0005).
9. **Validação na leitura (RF-108):** abrir o projeto e ler tarefa validam contra o contrato; desvios (arquivo, campo, regra) vão para a tela, sem corrigir em silêncio, exceto a autocorreção prevista no RF-125.
10. **Neutralidade:** modelos e textos do bloco ficam em `modelos/harness/`, cobertos pela guarda do `build-dist.js`.

## Alternativas rejeitadas
- **Biblioteca de validação (ex.: Ajv) ou de lock (ex.: proper-lockfile):** maduras, mas somam dependência de runtime num pacote público; o subconjunto necessário é pequeno e testável.
- **SQLite para o estado:** íntegro e concorrente, mas binário, não legível por agentes e ruim de versionar.
- **Lock por arquivo (grão fino):** mais concorrência, que a 0.9 não precisa (D-088), e risco de deadlock em operações que tocam índice e item.
- **Redigir (mascarar) o segredo e gravar o resto:** esconde o problema e grava contexto truncado; a spec pede recusa.
- **Um arquivo único de tarefas:** conflito de merge entre máquinas e carga de contexto maior.

## Trade-offs
- Lock grosso serializa escritas; em troca, simplicidade e ausência de deadlock.
- Validador próprio exige manutenção, limitada pelo teste que trava o subconjunto.
- Detector por padrão tem falsos negativos; o bloco recomenda varredura de segredos na esteira do projeto do usuário.

## Custo
US$ 0.

## Risco
Falso positivo do detector bloqueia texto legítimo (ex.: exemplo de formato de token) → mensagem diz qual padrão casou e em que linha; referência `env:`/`cofre:` é o caminho recomendado.

## Tarefas CCAR-F exercitadas
5.1 (preservação de contexto: índice curto, um item por arquivo, handoff limitado), 5.6 (proveniência e incerteza nos fatos), 3.1 (hierarquia de `CLAUDE.md`/`AGENTS.md` apontando para a memória), 1.4 (regra crítica como código). Curso Skilljar relacionado: Claude Code in Action (memória e `CLAUDE.md`).

## O que um arquiteto sênior faria em produção
Manteria o contrato versionado (`versao` no `config.json`) com migrações testadas, rodaria a varredura de segredos também em pre-commit e na esteira, e mediria o tamanho do índice e do handoff para impor limites de contexto.
