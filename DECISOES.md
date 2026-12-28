# Memória compartilhada: estado atual

Lido no início da sessão e quando muda; prevalece sobre briefings e branches. Porquês em `HISTORICO.md` (ids D-xxx). Teto: 8 KB (`harness/memoria.py auditar`, D-079).

## Projetos

| Disciplina | Arquitetura AWS | IA aplicada | Cloud comparativa | Teto (custo de 1 dia) |
|---|---|---|---|---|
| D01 Fundamentos | Recomendação de e-commerce (PR #1), em desenvolvimento (D-064) | Doom 04-C (D-059: YOLO em TF.js num Web Worker + calibrador com gate humano); ver delta D-098 | GCP | calcular no plano |
| D02 APIs de IA generativa | Assistente de agendamento completo: emendar plano para consumo completo da plataforma (D-074, opção B do ADR-0003) | pendente (100% alinhado às aulas, D-074) | GCP | US$ 0,85 por dia (D-070) |
| D03 MCP | MCP de regras do CDB com liquidez diária; consumo 100% da plataforma (D-074); plano e análise aprovados (D-073, PR #46), fase implementar | pendente (100% alinhado às aulas, D-074) | Azure | US$ 0,50 por dia (D-073) |
| D04 Agentes autônomos | adiada | adiada | — | — |

## Regras ativas

### Delta ativo (ainda não absorvido no `main`)
- **sdd-harness v0.9** (D-081 a D-093, `specs/00-sdd-harness-multiagente/`): chat por `claude -p --resume`, sem chave de API; principal só Claude Code (D-087); `.harness/` só nos projetos do pacote; troca automática comita em `harness/<tarefa>` sem push (D-085); repo novo privado (D-086); perfil restrito por padrão (D-089, D-093); PR após concluída (D-090, D-092); sem transcrição versionada (D-091).
- **Sem pedir ok** (D-095, D-100): decisão vai à memória no mesmo turno; projeto definido segue sem "posso continuar?"; PR só com 100% do plano, TDD e review (D-101).
- **Grafo de decisões** (D-103, D-104): porquê das decisões pelo MCP `pos-grafo`, sem ler o histórico inteiro.
- **Agent SDK por papel** (D-105 a D-109): SDK só com chave, Bedrock ou Vertex; assinatura só pela CLI do usuário → `.claude/rules/agent-sdk.md`.
- **Caches** (D-110, D-111): não troque modelo, MCP ou plugin no meio da tarefa; testes por `harness/cache_testes.py rodar`; tarefa delegada com `--sem-cache`; Floci, rede e AWS direto.
- **Erros, evals, economia e observabilidade** (D-112, D-113, D-114, D-115): só erro transitório é retentável; modelo real nos evals só quando skill ou prompt mudar → `.claude/rules/erros-de-ferramenta.md`.
- **Manifesto dos subagentes** (D-117): `manifesto.py contexto` em todo briefing; após crash, `manifesto.py retomar` (PR #92).
- **security-audit antes de PR** (D-102): diff review da skill da Cloudflare no HEAD (branch `harness/regra-security-audit`).
- **Código em modelo econômico** (D-094): Sonnet (mecânico em Haiku); Opus só em plano, segurança e review pedido pelo dono.
- **Pacote npm `@marcosribeirojesus/sdd-harness`** (D-080): leva tudo que não é 100% específico da pós (D-118).
- **00-harness-nucleo-ciclo** (`specs/00-harness-nucleo-ciclo/`, plano aprovado, D-124): Claude comanda outros agentes em paralelo, no projeto e entre projetos, com modelo por agente e 2 execuções por agente (D-122, substitui a D-088); ciclo na CLI ou no Agent SDK, registrado pelo orquestrador (D-119); dados de todos os agentes, mascarados, locais e pesquisáveis no painel (D-120, D-123), sem prazo de retenção por padrão; formato imposto pelo SQLite (D-121).
- **01-doom** (D-078, D-098, D-099): Jev + Astra adiado (P1=C); port no repo (P2); YOLO oficial no build (P3); Claude via plataforma (P5=B); pixels + estado do motor (P7); zerar 1 fase, navegação completa; **sem hospedagem AWS, só repo/Pages (P6)**; operador envia telemetria (P8=A); Guardrail base (P9=A).
- **Sessões agora** (D-097, exceção à D-066): D03 + plano do Doom; recomendação depois.
- **D01 (recomendação, PR #1; D-031, D-051 a D-057, D-074):** tag `project` `01-recomendacao`; lote sintético (2 jobs Glue + XGBoost pequeno); MWAA em janela de 2–3 h; guardrail sem tópicos extras; publicar página, post AWS e relatório; Bedrock via `registro-produto`; alvo + política Cedar no gateway; teto US$ 7,10/dia com destroy em cascata.
- **D02 (assistente de agendamento):** emendar `plan.md` para a opção B, consumo 100% da plataforma (D-070, D-074); Budgets diário (D-021); permissions boundary após P00-P2 (T210, D02-P6) e troca de `PowerUserAccess` no 1º deploy real (T211, D02-P7), ambas pendentes.
- **00-plataforma-agentes (T032):** conferir que `bedrock:InvokeModel` cobre Converse (`bedrock:Converse` não existe no IAM); sem `Principal "*"` nem `*`/`?` em conta (D-044, ADR-0014).

### Já aplicadas no `main` (índice — detalhes em `AGENTS.md`, `CLAUDE.md`, `specs/` e `HISTORICO.md`)
- **Specs no `main`:** `00-plataforma-agentes` (`D-034`/`D-035`/`D-038`–`D-040`, US$ 1,20/dia, tag sem 48h, Transaction Search, alarmes) → `specs/00-plataforma-agentes/`; `02-assistente-agendamento` (`D-048`/`D-070`, US$ 0,85/dia, 400k tok, Langfuse Hobby sintético) → `specs/02-assistente-agendamento/`; `03-mcp-regras-cdb` (`D-011`/`D-071`–`D-074`, HTTP stateless `2026-07-28` + lane `2025-11-25`, regras JSON, `consultar_aplicacoes_cliente`, `leitura_publica` v1.x, US$ 0,50/dia, 300k tok, legendas U04–U08 na IA aplicada) → `specs/03-mcp-regras-cdb/`.
- **Privacidade e dono:** `D-001` (privacidade), `D-004`/`D-014` (dono vs. delegadas), `D-006` (Claude gravado), `D-009`/`D-074` (1 arq. AWS 100% plataforma + 1 IA aplicada 100% aula), `D-036`/`D-041`/`D-050` (boa prática, pergunta no chat, código com nome), `D-069` (sem link de sessão) → `AGENTS.md` §2 e `CLAUDE.md`.
- **SDD, agentes e CI:** `D-016`–`D-019`/`D-026` (SDD, `AGENTS.md`, cota, especialistas), `D-025` (`Aplicado em:` + `auditar`), `D-027` (`VERSAO.md`), `D-030` (`novo_projeto.py`), `D-033`/`D-055` (`aprovar-plano` e disparos até `planejar`), `D-043` (`test_<assunto>.py`), `D-045`/`D-046` (orquestrador e escrita segura), `D-047`/`D-075` (`executar-tarefas` + CodeRabbit), `D-049` (marketplaces), `D-060`/`D-064` (pausa), `D-077` (DAST ZAP após 3 respostas) → `AGENTS.md` §3–8, `CLAUDE.md` e `seguranca.yml`.
- **Git, tokens e FinOps:** `D-002`/`D-028`/`D-058`/`D-067` (Opus/Sonnet/Haiku, Pro, `rtk` + `headroom` local), `D-012`/`D-013` (vars/secrets e `FLOCI_IMAGE`), `D-015`/`D-076` (gate de memória, 4h e 230k), `D-032`/`D-061` (branch mergeado/defasado), `D-062`/`D-068` (GCP D04–D07, rodada paga US$ 20, merge do dono), `D-063`/`D-065`/`D-066` (Terraform nuvem, âncoras AWS, 1 sessão por vez D02→D03→D01), `D-021`–`D-024` (demo 1 dia, Budgets diário e US$ 20/mês, `prazo_horas` 6h/24h, `aws-lab-destroy`), `D-029`/`D-031`/`D-037` (ABAC, tags, página da plataforma) → `AGENTS.md` §4–9 e `CLAUDE.md`.

## Pendências (aguardando o Marcos; não trate como decidido)
- sdd-harness v0.9: MA-P6 (publicar a 0.9.0 no npm).
- Conversa de orquestração: o Marcos respondeu "Outra conversa"; o id dela ainda não foi informado, então nenhuma gravação de orquestração sai até o id (sem id ainda).
- Níveis de risco da revisão (D-075): 4 níveis aprovados em princípio; falta definir como aplicar cada nível ao CodeRabbit. Pendente até o Marcos decidir.
- Medição automática do transcript para o reinício da orquestração em 230 mil tokens (D-076): pendente de construção.
- SonarQube (D-075): depois, com a conta e o token criados pelo Marcos.
- D02: a 2ª pergunta da sessão D02 não foi localizada; o dono a dispensou em 2026-11-21, sem decisão (ver D-070).
- Configuração da conta do Marcos para o destroy automático (D-024):
  - criar o ambiente `aws-lab-destroy` sem aprovação e restrito ao `main`;
  - incluir o subject `repo:<dono>/<repo>:environment:aws-lab-destroy` na confiança OIDC da role de deploy na AWS.
- Projetos de IA aplicada da D02 e da D03.
- Revisores de IA na esteira: o Marcos escolheu a assinatura (D-028). Falta ele criar o secret com o token da assinatura (`claude setup-token`). Conta AWS com OIDC: criar quando o primeiro produto estiver pronto (P00-P2).
- Configurações do GitHub ainda abertas: ruleset do `main`. Já feitas pelo Marcos: variável `FLOCI_IMAGE`, secret `INFRACOST_API_KEY`, Dependency graph e proteção do branch `memoria-compartilhada`. Use `vars.FLOCI_IMAGE` e não escreva `floci/floci:latest` nos workflows (D-012, D-013).
- Merges: até o #20, mais o #12 (painel) e o #19 (Dependabot), já mergeados. O #21 (actions dos modelos) também foi mergeado. Falta o PR da D-033 (delegação dentro do plano aprovado). O #1 (D01) voltou a andar (D-064); os PRs de opções #2 a #8 continuam rascunho. Abertos para revisão: #38 (gate de branch defasado, D-061) e #39 (pausa e Doom, D-059 e D-060).
