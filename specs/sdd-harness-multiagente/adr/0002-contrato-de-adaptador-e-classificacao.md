# ADR-0002 · Contrato de adaptador e classificação de erros com falha fechada

- **Status:** proposto · **Data:** 2026-12-11 · **Requisitos:** RF-116, RF-119, H4.b, H4.d, RNF-103, RNF-105 · **Decisões do dono:** D-082 (quatro adaptadores com teste de contrato), D-084 (troca automática por código), D-088 (um agente por vez)

## Contexto
Claude Code, Codex, Antigravity e Copilot têm CLIs diferentes em flags, formato de saída, retomada e mensagens de erro. A troca automática depende de reconhecer "cota esgotada" com segurança, e nenhuma fonte oficial documenta essa mensagem (NÃO VERIFICADO na spec). No Windows, CLIs instalados pelo npm são shims `.cmd`, que o Node só executa com `shell: true`.

## Decisão
1. **Interface comum** em `adaptadores/base.js`: `disponivel()`, `versao()`, `iniciar(tarefa, contexto)`, `retomar(handoff)`, `parar()`, `classificar(saida, codigo) → { categoria: "ok"|"cota_esgotada"|"auth"|"transitorio"|"desconhecido", retentavel, disponivelEm? }`. O adaptador só monta argv, interpreta saída e classifica; quem decide trocar é a máquina de troca (ADR-0003).
2. **Execução headless sem shell:** `spawn(executavel, argv, { shell: false, cwd: worktree })`. `perfis.resolverExecutavel()` prefere `.exe`; para shim `.cmd` do npm, lê o shim, acha o script de entrada e executa `process.execPath <entrada.js>`. Nunca `shell: true`.
3. **Transporte alternativo PTY** por adaptador (via `ptyFactory` da base) quando a F1 mostrar que o modo headless trava ou não existe (relato público sobre `agy -p` em subprocesso). A interface não muda.
4. **Classificação fechada:** regras por adaptador (código de saída, campos JSON, padrões de texto) derivadas de gravações. O que não casa vira `desconhecido`, que **para e avisa**, nunca troca. `auth` para e avisa. `transitorio` tem até 2 retentativas com recuo crescente (ex.: 30 s e 120 s, relógio injetado). `disponivelEm` só quando o CLI informa horário; sem ele, a máquina usa 60 minutos.
5. **Timeout por execução** (configurável): estourou, o processo é encerrado e classificado `desconhecido`.
6. **Fixtures com proveniência:** `test/fixtures/cli/<agente>/<cenario>.json` traz `origem: "real"|"sintetica"`, `versaoCli`, argv esperado, saída, código e classificação esperada. O teste de contrato exige `ok`, `cota_esgotada`, `auth` e `desconhecido` para cada agente; falta reprova. Fixture `sintetica` é permitida, mas o relatório da fase verificar a lista como lacuna até existir a gravação real.
7. **Captura contínua:** saídas classificadas como `desconhecido` em uso real ficam no estado local (`<HOME>/projetos/<id>/capturas/`, `0600`, sanitizadas) para virar fixture.
8. **Permissões do agente headless:** cada adaptador tem perfis de argv (restrito e amplo); o padrão é o restrito; o amplo só por projeto, numa ação explícita e auditada (D-089).
9. **Versão registrada:** `versao()` entra em cada linha de troca.

## Alternativas rejeitadas
- **Classificar com um modelo** ("isso parece cota esgotada?"): não determinístico, gasta cota justamente quando ela acabou, e pode trocar por engano.
- **Falha aberta (erro desconhecido troca de agente):** espalharia trabalho entre agentes por bugs que nada têm a ver com cota.
- **`shell: true` no Windows:** abre injeção de comando pelo texto da tarefa; rejeitado.
- **Só PTY para todos:** saída com sequências de terminal, classificação mais frágil; fica como alternativa.
- **Um módulo por agente sem interface comum:** sem teste de contrato único, o quarto adaptador diverge sem ninguém notar.

## Trade-offs
- A falha fechada pode parar o trabalho numa cota real com mensagem nova; preferimos parar e avisar a trocar errado.
- Manter regras por versão de CLI é trabalho contínuo, compensado pela captura automática.

## Custo
US$ 0. Retentativas limitadas a 2 por tarefa evitam laço que gasta o limite de uso.

## Risco
Fixture sintética de cota pode não refletir a mensagem real → marcada e reportada; versão do CLI na auditoria permite diagnosticar.

## Tarefas CCAR-F exercitadas
2.2 (erros estruturados com categoria e `retentavel`), 5.2 (escalonamento com limite), 5.3 (propagação de erros sem esconder falha), 1.2 (coordenador delega a executores intercambiáveis). Curso Skilljar relacionado: Claude Code in Action; Introduction to Model Context Protocol (padrão de erro estruturado e retentável).

## O que um arquiteto sênior faria em produção
Publicaria o contrato do adaptador como API estável com testes de conformidade reutilizáveis, manteria uma matriz de versões de CLI testadas no CI com gravações renovadas periodicamente e mediria a taxa de `desconhecido` por versão como alarme de regressão.
