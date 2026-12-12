# Plano: Doom com detecção YOLO no navegador

- **Spec:** `specs/01-doom/spec.md` (esclarecida, sem pendências) · **Status:** rascunho, aguardando aprovação do dono (D-033)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5), em plan mode, sem chamada à AWS e sem código
- **Decisões do dono aplicadas:** D-059 (opção 04-C, Doom com Freedoom e rótulos do motor; o ajuste do YOLO entra no plano), D-060 (Doom único projeto da D01 por ora), D-074 (IA aplicada fiel à aula; consumo completo da plataforma), D-078 (Jev + Astra com provider plugável, adiado pela D-098), D-094 (código em Sonnet; plano em Opus), D-097 (nesta rodada o Doom escreve só texto), D-098 (P1=C, P2, P3=A, P4, P5=B, P6 "só repositório/Pages", P7, zerar uma fase), D-099 (P8=A telemetria pelo operador, P9=A Guardrail só com a base)
- **ADRs:** `specs/01-doom/adr/`. A pasta do projeto (`modulos/01-fundamentos-ia-llms/ia-aplicada/`) é bloqueada pelo gate SDD antes da fase implementar; a primeira tarefa de implementar move os ADRs para `modulos/01-fundamentos-ia-llms/ia-aplicada/adr/` e deixa redirecionamentos (mesmo padrão da plataforma e da D03). Observação: a pasta do projeto no `harness/estado.json` é `ia-aplicada/` (projeto de IA aplicada), não `unidades/04-*/`.

## Resumo
- **Duas metades, uma fronteira.** O jogo, o worker com o YOLO e o agente rodam só no navegador, servidos pelo repositório ou pelo GitHub Pages (D-098). A AWS recebe só o que o operador envia com a própria CLI (D-099) e roda só a parte com Claude: calibração do limiar com gate humano e relatório pós-partida.
- **Agente sem aprendizado por reforço.** O agente é código determinístico: mira pelo detector (pixels) e navega pelo estado do motor (posição, vida, mapa), com as duas fontes declaradas por ação (RF-019). Os rótulos do motor (onde cada monstro aparece na tela) vão só para a telemetria, como gabarito, e nunca para a decisão.
- **Consumo completo da plataforma** pelo módulo `registro-produto` (RNF-009): dois alvos Lambda no gateway, três roles (dois agentes e a aprovação), Cedar em `ENFORCE` gerado do catálogo, Guardrail só com a base (P9=A), perfil de inferência do produto, parâmetro do contrato v1 e alarmes no tópico da plataforma.
- **A única escrita do limiar vigente é uma tool `sensivel` no gateway,** que o Cedar libera só para a role de aprovação. O agente que propõe não consegue gravar, nem se a proposta vier de injeção.
- **Valores fixados aqui (valem com a aprovação do plano):** fase Freedoom Phase 1 E1M1 em dificuldade 3; N = 10 execuções por semente, meta de conclusão ≥ 80%; lote de telemetria ≤ 10 MiB, ≤ 20.000 quadros e ≤ 25 detecções por quadro; latência-alvo p50 ≤ 100 ms e p95 ≤ 200 ms por quadro na máquina de referência; teto de 200 chamadas e 1.200.000 tokens de Claude por dia.
- **Teto diário proposto: US$ 1,20** (estimativa de US$ 1,06), só da parte AWS do Doom. Com a plataforma no ar no mesmo dia (US$ 1,20, D-038), a demonstração custa até US$ 2,40. **Não gravei `teto_diario_usd` no `harness/estado.json`:** o valor é decisão do dono e só vale com a aprovação do plano; a orquestração grava depois do "sim" (a fase `tarefas` exige o campo).
- **Perguntas ao dono:** quatro (D01-P10 a D01-P13), no fim. Duas bloqueiam o detector: onde roda o ajuste fino do YOLO e qual modelo/licença.

## Verificação da constituição
| Artigo | Como o plano cumpre | Risco |
|---|---|---|
| I · SDD | Spec esclarecida e este plano; `tasks.md` só depois da aprovação (D-033). ADRs em `specs/01-doom/adr/` até implementar, porque o gate bloqueia a pasta do projeto | nenhum |
| II · Decisões do dono | Nada de escopo, produto, orçamento ou publicação assumido. Ajuste fino do YOLO (onde roda), modelo e licença, âncora da parte AWS e o principal humano das roles viram D01-P10 a D01-P13. O teto é calculado e proposto, não gravado | Detector depende de D01-P10 e D01-P11 |
| III · Testes primeiro | Matriz regra → teste abaixo, 100% dos RF e RNF desta rodada. Playwright no jogo e no worker; Vitest no TS; pytest no calibrador e nas Lambdas; respostas gravadas no Claude; `terraform test` com mock; Floci só com o projeto completo | Medição de conclusão (H1b) é lenta no CI: roda em modo lockstep e em workflow manual (ADR-0007) |
| IV · Segurança por padrão | Nenhum endpoint público na AWS (TT-N01 reprova API Gateway, URL de função, identity pool e bucket público); S3, DynamoDB, SSM `SecureString` e logs com KMS do cliente; TLS obrigatório por `aws:SecureTransport`; uma role por função; tool `sensivel` só para a aprovação; telemetria com schema fechado e sem texto livre; build sem credencial e CSP sem origem externa (TB-01, TB-02) | Role de deploy única na conta (risco residual da D-029, igual à plataforma) |
| V · Custo consciente | Só cobrança por uso: sem NAT, VPC, endpoint de interface ou cluster. Teto proposto de US$ 1,20 por dia no Budgets diário do produto, README e Infracost; teto programático de chamadas e tokens no agente; apply com prazo (padrão 6 h, limitado à plataforma − 1 h) e destroy por workflow com `confirm_stack` e verificação de sobras | Guardrail é 65% do dia: o tamanho da amostra de quadros enviada ao Claude é limitado no código (ADR-0006) |
| VI · Operável e replicável | Tags `project=01-doom`, `module` em kebab e `managed-by=terraform` pelo `default_tags` e `local.tags`, testadas pelo `harness/modelos/tags.tftest.hcl`; nomes com prefixo `01-doom-` (exceções da API do Cedar `p01_doom_*`, ADR-0006 da plataforma); 6 alarmes no tópico da plataforma; state remoto com lock; README com até 5 passos (RNF-008) | GitHub Pages não é recurso AWS e fica fora das tags (spec, RNF-003) |
| VII · Lente da certificação | Dois componentes com Claude (proposta de limiar e relatório) exercitam 1.4, 2.1, 2.2, 2.3, 4.3, 4.4, 5.2, 5.5 e 5.6; ADRs com ids e curso Skilljar | nenhum |
| VIII · Proveniência e privacidade | Licenças com fonte e data no ADR-0002, com o que não pude abrir marcado **NÃO VERIFICADO**; nenhum material do curso (as notas da unidade estão vazias neste worktree; uso só o resumo próprio do `OPCOES.md`); dados sintéticos | Licenças não verificadas no arquivo oficial bloqueiam a publicação até a conferência (tarefa de verificação) |

## Fidelidade à aula (D-074)
Fonte: o resumo próprio da unidade 04 em `modulos/01-fundamentos-ia-llms/OPCOES.md` (os números vieram de legendas automáticas e estão marcados como "a conferir" lá; a spec já os trata só como ideia, D01-P4).

| O que a aula mostra (resumo próprio) | Como o plano segue | Acréscimo declarado |
|---|---|---|
| Detector YOLO pronto, convertido para TF.js, com arquivo de rótulos | Worker carrega um YOLO em TF.js baixado no build (P3=A) | Ajuste fino com rótulos do motor (D-059), fora da aula; onde roda é D01-P10 |
| Thread principal só captura o canvas e envia ao worker | Mesmo pipeline (RF-002) | nenhum |
| Worker redimensiona, normaliza, infere, filtra por confiança e classe, converte coordenadas, devolve o centro | Mesmo pipeline (RF-003); o limiar vem da configuração (RF-004) | Limiar calibrado e aprovado (04-C) |
| Centro da caixa move a mira e dispara | Mira horizontal pelo centro (o Doom tem mira vertical automática) | Navegação pelo estado do motor para zerar a fase (D-098, P7) |
| Desafio final: fazer outro jogo jogar sozinho | Doom com Freedoom | — |

## Arquitetura

### Visão geral
```
 NAVEGADOR (GitHub Pages ou clone local; sem credencial, CSP só mesma origem)
 +--------------------------------------------------------------------------------+
 | thread principal: port Chocolate Doom (WASM) + Freedoom                         |
 |   canvas --(ImageBitmap)--> Web Worker: YOLO TF.js (WebGL) -> detecções         |
 |   estado do motor (posição, vida, mapa) ---+                                    |
 |   agente determinístico <-- detecções -----+--> ações (mirar, atirar, andar,    |
 |   (fontes declaradas por ação, RF-019)          usar porta/chave) -> motor       |
 |   rótulos do motor (vissprites) ---> SÓ telemetria (gabarito), nunca decisão    |
 |   config/limiar.json (versionado) ---> limiar vigente da partida                |
 |   fim da partida -> telemetria-v1.json (download local, sem rede)              |
 +--------------------------------------------------------------------------------+
                 | operador: doom-cli enviar (credenciais próprias, role 01-doom-operador)
                 v
 AWS (state 01-doom; nenhum endpoint público)
 +--------------------------------------------------------------------------------+
 | S3 01-doom-telemetria-* (KMS, privado, TLS) <- PutObject recebidos/            |
 | doom-cli calibrar|relatar -> StartExecution                                    |
 | Step Functions 01-doom-calibracao (Standard):                                  |
 |   ValidarLote (Lambda) -> Varredura (Lambda, determinística)                    |
 |   -> Proponente (Lambda, role 01-doom-agente-proponente)                        |
 |        Converse (perfil 01-doom-perfil + guardrail 01-doom-guardrail)          |
 |        tools via AgentCore Gateway (SigV4) -> alvo 01-doom-leitura             |
 |   -> Gate (Lambda: limites, citações, evidência)                               |
 |   -> AguardarAprovacao (.waitForTaskToken; token no DynamoDB; métrica)          |
 |        dono: doom-cli aprovar (role 01-doom-aprovacao)                          |
 |          -> gateway tool aplicar_limiar (Cedar: só aprovação) -> alvo           |
 |             01-doom-aplicacao -> SSM SecureString /01-doom/limiar/vigente      |
 |             -> SendTaskSuccess                                                 |
 | Step Functions 01-doom-relatorio: ValidarLote -> Relator (Lambda, Claude) -> S3 |
 | DynamoDB 01-doom-propostas (propostas, tokens, revisões humanas)               |
 | 6 alarmes -> tópico SNS da plataforma; Budgets diário (tag project=01-doom)    |
 +--------------------------------------------------------------------------------+
                 | operador: doom-cli exportar-limiar | baixar-relatorio
                 v
 PR no repositório: config/limiar.json (cita proposta aprovada) e relatorios/*.json
```
**Ordem do dia:** apply da plataforma → apply do Doom (registra alvos e Cedar) → partidas no navegador e export → `doom-cli enviar` → `calibrar` e `relatar` → aprovação humana → evidências (workflow da plataforma) → destroy do Doom → destroy da plataforma. O jogo no Pages continua funcionando com tudo destruído (H4).

### Navegador (sem AWS, D-098)
| Componente | Escolha | Por que | Alternativa rejeitada | Fonte |
|---|---|---|---|---|
| Port de Doom | Chocolate Doom compilado para WebAssembly (base: fork `cloudflare/doom-wasm`), no repositório com GPL e aviso de modificação (P2) | Port fiel ao motor original, já compilado para o navegador por um projeto público; C pequeno de modificar para expor estado e rótulos | PrBoom+/dsda em WASM: mais recursos que o necessário e build maior; ViZDoom: descartado pela D-059 | [cloudflare/doom-wasm](https://github.com/cloudflare/doom-wasm) e [Chocolate Doom](https://github.com/chocolate-doom/chocolate-doom) (licença no ADR-0002) |
| Assets | Freedoom Phase 1 (`freedoom1.wad`), baixado no build com hash fixo | Único conteúdo livre compatível; nenhum WAD original (RF-001) | IWAD shareware: licença não permite redistribuir | [Freedoom](https://freedoom.github.io/) |
| Detector | YOLO "nano" em TF.js, entrada configurável (padrão 640), ajustado com rótulos do motor | Fiel à aula; nano cabe no orçamento de latência; modelo e licença dependem de D01-P11 | Inferência no servidor (04-B): fora de escopo | ADR-0002 |
| Runtime | TensorFlow.js com backend WebGL e fallback WASM | Fiel à aula | ONNX Runtime Web: fora da aula | [tfjs](https://github.com/tensorflow/tfjs) |
| Agente | TypeScript, determinístico, decide a cada 4 tics (≈ 8,75 decisões/s) | Sem RL (fora da aula); testável e auditável por ação | LLM multimodal jogando: fora de escopo | ADR-0007 |

**Mudanças no port (C, GPL):** (1) exportar por tic a posição, o ângulo, a vida, as chaves e o setor do jogador; (2) exportar os vissprites de monstros vivos já recortados pelo renderizador, com a caixa na tela, que são os rótulos do motor (a oclusão por parede já sai do recorte); (3) detectar a saída da fase (fim de nível) e expor como evento; (4) modo lockstep: o motor só avança o próximo bloco de tics depois da decisão do agente (determinismo para medir, ADR-0007); (5) aceitar a semente e as entradas só pela API do agente, e registrar cada entrada com a origem (RF-017).

**Navegação:** o agente lê a geometria do mapa do próprio WAD (vértices, linhas e setores) no carregamento, monta um grafo de navegação por setores e usa A* até a linha de saída, com subobjetivos para chaves e portas (linhas com especial de porta e trava). Mira e disparo vêm só do detector.

**Telemetria (RF-005, ADR-0004):** `telemetria-v1.schema.json`, schema fechado (`additionalProperties: false`), só números, enums e ids com regex; nenhum campo de texto livre. Por quadro: detecções com confiança ≥ 0,05 (até 25, as de maior confiança), disparo, resultado, rótulos do motor (até 64) e a fase da partida (início, meio, fim: terços do tempo). O mesmo arquivo de schema valida no navegador (Ajv), na CLI e na Lambda (jsonschema).

**Limites do lote (fixados aqui):** ≤ 10 MiB, ≤ 20.000 quadros, ≤ 25 detecções e ≤ 64 rótulos por quadro. Conta: uma partida de E1M1 cabe em até 10 minutos de jogo ≈ 5.250 decisões; a ~1,8 KB por quadro dá ~9,5 MB no pior caso, e o teto de 20.000 quadros cobre partidas mais longas com detecções esparsas. A CLI recusa antes de enviar; a Lambda recusa de novo (fronteira de confiança).

### Parte AWS
Fontes consultadas em 2026-12-12, salvo indicação. Floci: lista de serviços em [floci.io/floci/services](https://floci.io/floci/services/) e página de [Step Functions](https://floci.io/floci/services/step-functions/) vistas por busca nesta sessão, mais as evidências já registradas na plataforma (ADR-0009 dela, 2026-11-19) e na D02 (ADR-0008, 2026-11-21). A CLI `floci` não está instalada nesta máquina; a primeira tarefa de integração roda `floci aws services` e atualiza o ADR-0008.

| Serviço | Papel | Por que este | Alternativa rejeitada | Fonte oficial da AWS | Floci |
|---|---|---|---|---|---|
| Amazon S3 | lotes de telemetria (`recebidos/`, `validados/`, `rejeitados/`) e relatórios | entrada pelo operador com IAM, sem endpoint próprio; cobrado por uso | DynamoDB para o lote inteiro: item limitado a 400 KB | [Blocking public access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html) | emulado |
| AWS Step Functions (Standard) | fluxos de calibração e de relatório; espera humana com `.waitForTaskToken` | espera de até 1 ano sem custo por hora; histórico auditável por execução | Lambda com polling: custo e complexidade; Express: não suporta `.waitForTaskToken` | [Wait for a callback with task token](https://docs.aws.amazon.com/step-functions/latest/dg/connect-to-resource.html#connect-wait-token); [Integrating callbacks and external systems](https://aws.amazon.com/blogs/compute/integrating-aws-step-functions-callbacks-and-external-systems) | listado; suporte a `.waitForTaskToken` a confirmar (R3) |
| AWS Lambda (Python, arm64) | validar lote, varredura, proponente, relator, gate, e os dois alvos do gateway | sob demanda, sem VPC (sem NAT) | contêiner sempre ligado: custo fixo | [Lambda pricing](https://aws.amazon.com/lambda/pricing/) | emulado |
| Amazon DynamoDB (sob demanda) | propostas, task tokens, decisões e revisões humanas (RF-012) | sem custo ocioso; condição de escrita para estado da proposta | SSM para estado: sem escrita condicional | [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/) | emulado |
| SSM Parameter Store (`SecureString`, padrão) | limiar vigente com histórico de versões (RF-009, RF-010) | gratuito, versionado, cifrado com a chave do produto | tabela própria: refaz o histórico | [Parameter tiers](https://docs.aws.amazon.com/systems-manager/latest/userguide/parameter-store-advanced-parameters.html) | emulado |
| AWS KMS (chave do cliente) | S3, DynamoDB, SSM, logs | política de chave restringe decifrar às roles que leem telemetria; mesmo padrão da plataforma e da D03 | chaves gerenciadas `aws/*`: não restringem por role na política da chave | [KMS pricing](https://aws.amazon.com/kms/pricing/) | emulado |
| Bedrock (Claude Haiku 5.5, perfil `01-doom-perfil`) | proposta e relatório via `Converse` com `tool_use` | extração estruturada curta com validação em código; o mais barato da família (ADR-0006) | Sonnet/Opus: custo maior sem ganho medido para tabela + amostra | [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/); [inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-create.html) | Bedrock Runtime emulado como stub: testes com respostas gravadas; perfil fora (ADR-0009 da plataforma) |
| Bedrock Guardrails (`01-doom-guardrail`, base, P9=A) | em toda chamada e em `ApplyGuardrail` nos resultados de tool | imposto por IAM pela plataforma | filtro próprio | [Guardrails components](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-components.html) | fora de escopo: TT e DM |
| AgentCore Gateway + Policy (da plataforma) | alvos `01-doom-leitura` e `01-doom-aplicacao`; Cedar em `ENFORCE` | a gravação do limiar fica fora do alcance do agente por política avaliada pelo serviço (ADR-0005) | autorização no código da Lambda: a injeção pode contornar | [Gateway with Policy](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/use-gateway-with-policy.html) | plano de controle; sem invocação MCP; Policy não documentado (ADR-0009 da plataforma) |
| CloudWatch (logs, métricas EMF, alarmes) e X-Ray | logs com KMS e retenção de 7 dias; 5 métricas; 6 alarmes; traces | componentes críticos do RNF-003 | dashboard sem alarme | [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) | emulado (métrica única) |
| AWS Budgets | orçamento diário do produto, filtro `user:project = 01-doom` | gratuito, avisa no dia | só o mensal | [Budgets pricing](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/) | emulado |
| IAM | `01-doom-operador`, roles das Lambdas, roles do módulo | sem custo | — | [IAM](https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html) | emulado |

**Fora, de propósito:** API Gateway, URL de função, Cognito, CloudFront, S3 de site (D-098, D-099), VPC e NAT.

### Catálogo do `registro-produto` (state `01-doom`)
- **chave:** `01-doom` · **modelo de origem do perfil:** Claude Haiku 5.5 (id exato confirmado no `terraform init`/página de modelos antes do primeiro apply) · **tópicos negados:** nenhum (P9=A).
- **Agentes:** `relatorio` e `proponente`, ambos assumidos por `lambda.amazonaws.com`.
- **Aprovação:** `01-doom-aprovacao`, assumida só pelo principal humano do dono (variável `principal_dono_arn`, sem padrão; valor do dono, D01-P13).
- **Alvos e tools:**

| Alvo | Tool | Classes | Quem pode chamar |
|---|---|---|---|
| `01-doom-leitura` | `ler_resumo_lote(lote_id)` | `conteudo_nao_confiavel` | `relatorio` |
| `01-doom-leitura` | `ler_quadros(lote_id, ids[≤40])` | `conteudo_nao_confiavel` | `relatorio`, `proponente` |
| `01-doom-leitura` | `ler_varredura(execucao_id)` | `conteudo_nao_confiavel` | `proponente` |
| `01-doom-aplicacao` | `aplicar_limiar(proposta_id)` | `sensivel` | só a aprovação |

- **Tríade letal:** nenhum agente tem `dado_privado` (telemetria sintética de jogo) nem `canal_saida` (o relatório volta ao S3 e só sai do ambiente por PR humano). O validador de plan do módulo prova (TT-R05).
- As tools de saída estruturada (`propor_limiar`, `emitir_relatorio`) são locais ao `Converse` (`toolConfig`), não alvos do gateway: elas não executam nada, só dão forma à resposta (ADR-0006).

### Fluxo de aprovação (RF-008 a RF-010, ADR-0005)
1. `Gate` (Lambda) revalida a proposta de forma independente do agente: limiar em [0,10; 0,90]; todo quadro e partida citados existem no lote; evidência não vazia salvo `sem_evidencia = true`. Reprovou: `Fail`, nada gravado. `sem_evidencia`: `Succeed` sem aprovação.
2. `AguardarAprovacao` (`.waitForTaskToken`, `TimeoutSeconds` = 6 h, dentro do prazo do apply): grava o token na tabela, emite a métrica `AprovacaoPendente` (alarme → tópico da plataforma → e-mail do dono).
3. `doom-cli aprovar <proposta>` com a role de aprovação chama `aplicar_limiar` pelo gateway. O alvo confere o estado `aguardando_aprovacao` com escrita condicional no DynamoDB, grava o `SecureString` e chama `SendTaskSuccess`. `doom-cli rejeitar` chama `SendTaskFailure`. Expirou: nada muda.
4. Só a role do alvo `01-doom-aplicacao` tem `ssm:PutParameter` em `/01-doom/limiar/vigente` (TT-S06).
5. `doom-cli exportar-limiar` lê o vigente e o registro de aprovação e escreve `config/limiar.json` (`valor`, `proposta_id`, `versao_parametro`, `aprovado_em`) e acrescenta a linha em `config/aprovacoes.jsonl`. O PR é humano (RF-010).

### CLI do operador (`doom-cli`, Python)
`enviar`, `calibrar`, `relatar`, `aprovar`, `rejeitar`, `revisar` (registra a decisão humana da amostra, RF-012), `exportar-limiar`, `baixar-relatorio`. Credenciais do próprio operador no `.env`/perfil local, assumindo `01-doom-operador` (PutObject em `recebidos/`, `StartExecution` nas duas máquinas, `GetObject` em `relatorios/`) ou `01-doom-aprovacao`. Nenhum valor de credencial no repositório.

## Decisões técnicas (ADRs)
- [ADR-0001](adr/0001-referencia-e-ancora.md): referência da aula e âncora da parte AWS, pendente de escolha (1.4, 4.3, 4.4, 5.5, 5.6)
- [ADR-0002](adr/0002-licencas.md): licenças do port, Freedoom, YOLO e TF.js, com o que não foi verificado (5.6)
- [ADR-0003](adr/0003-jogo-so-no-navegador-e-limiar-por-pr.md): jogo só no navegador e limiar como configuração versionada (1.4, 5.6)
- [ADR-0004](adr/0004-telemetria-pelo-operador.md): telemetria pelo operador, schema fechado e limites do lote (4.4, 5.3)
- [ADR-0005](adr/0005-gate-humano-e-tool-sensivel.md): gate humano com task token e tool `sensivel` no gateway (1.4, 2.1, 2.3, 5.2)
- [ADR-0006](adr/0006-componente-claude.md): saída por `tool_use`, validação, retentativa, modelo e teto de chamadas (1.1, 2.2, 4.3, 4.4, 5.3, 5.5, 5.6)
- [ADR-0007](adr/0007-agente-deterministico-e-metricas.md): agente determinístico, lockstep, N, meta e latência (fora do escopo direto da prova; apoia 5.5)
- [ADR-0008](adr/0008-cobertura-do-floci.md): cobertura do Floci e lacunas (3.6, 5.6)
- [ADR-0009](adr/0009-ordem-de-entrega-com-a-plataforma.md): ordem de entrega em relação à `00-plataforma-agentes` (1.6, 5.3)

## Modelo de ameaças

### Fluxo de dados e fronteiras
| id | Fronteira | Atores e dados |
|---|---|---|
| F1 | visitante → GitHub Pages | ativos estáticos (port, Freedoom, modelo, `config/`), relatórios publicados |
| F2 | navegador → arquivo local | telemetria exportada (não confiável: qualquer pessoa pode editar) |
| F3 | operador (CLI) → S3 / Step Functions | lote, credencial do operador |
| F4 | agente (Lambda) ↔ Bedrock | tabela de varredura, amostra de quadros, proposta, relatório |
| F5 | agente → gateway → alvo de leitura | SigV4 da role do agente; argumentos de tool |
| F6 | dono (CLI) → gateway → alvo de aplicação → SSM / Step Functions | aprovação, escrita do limiar vigente |
| F7 | operador → PR → repositório → Pages | `config/limiar.json` e relatórios |
| F8 | GitHub Actions → AWS | OIDC, role de deploy, state |

### STRIDE
| Ameaça | Fronteira | Mitigação | Teste que prova |
|---|---|---|---|
| S: anônimo dispara Claude pela página | F1 | nenhum endpoint na AWS; build sem credencial; página sem rede externa | TT-N01; TB-01; TB-03 |
| S: agente se passa pela aprovação | F5, F6 | principal Cedar pelo ARN da role; `aplicar_limiar` só com `permit` da aprovação; o agente não pode assumir a role de aprovação | TT-R07 (plataforma); TT-S07; RG-P06 |
| T: lote forjado move o limiar | F2, F3 | schema fechado na CLI e na Lambda; gabarito vem do motor, mas o dono vê a evidência antes de aprovar; a proposta só conta se vencer a linha de base em partidas separadas (RF-011) | UT-V01..V05; FL-02; UT-C04 |
| T: limiar publicado diferente do aprovado | F7 | `config/limiar.json` cita `proposta_id` que existe em `config/aprovacoes.jsonl`; a CLI gera os dois a partir do SSM e do DynamoDB | UT-L01; DM-04 |
| R: aprovação sem registro | F6 | histórico da execução, versão do parâmetro, item no DynamoDB, decisões Cedar no log do gateway | FL-04; DM-03 |
| I: credencial no build ou na página | F1 | varredura do build por padrões de credencial; gitleaks | TB-01; ES |
| I: telemetria lida por quem não deve | F3, F5 | política de chave KMS e do bucket restringem leitura às roles de leitura; TLS obrigatório | TT-S02, TT-S04, TT-S05 |
| D: custo por loop ou excesso de chamadas | F4 | teto de 200 chamadas e 1,2 M tokens por dia (contador no DynamoDB, falha fechada); 3 tentativas por proposta; 10 turnos por execução; Budgets diário; alarme de teto | RG-P05; UT-K01; TT-K01 |
| D: lote gigante | F3 | limites de tamanho na CLI e na Lambda; Lambda lê com limite de bytes | UT-V02; FL-02 |
| E: injeção no lote leva a gravar limiar | F4, F5 | lote sem texto livre; `ApplyGuardrail` nos resultados de tool; o agente não tem a tool que grava; gate em código fora do modelo; humano aprova | UT-V03; RG-P04; TT-R07; FL-03 |
| E: role ampla | F8 | nenhuma ação `*` em recurso `*`; recursos por ARN | TT-S03; checkov |

### Fronteiras específicas de LLM
- **Injeção indireta:** a única entrada externa ao Claude é a telemetria, sem campos de texto (ids validados por regex, números e enums). Mesmo assim, resultados de tool passam por `ApplyGuardrail` com `source=INPUT` (padrão da plataforma, ADR-0004 dela). A contenção é estrutural: o agente não tem tool de escrita nem canal de saída.
- **Tool com efeito colateral sem aprovação:** `aplicar_limiar` é `sensivel`, sem `permit` para agentes (1.4).
- **Dado sensível no prompt ou no log:** não há dado pessoal; o agente não loga o trace do guardrail; logs com KMS e 7 dias.
- **Descrição de tool maliciosa:** schema estático das tools no catálogo, revisado no PR (ADR-0006 da plataforma).

## Estratégia de testes
Ids: TB (build e página), PW (Playwright), UT (unitários TS/Python), RG (respostas gravadas do Claude), TT (`terraform test`), TH (harness), FL (Floci), DM (demonstração na AWS real), ES (esteira `seguranca.yml`).

- **Build e página (TB):** script sobre `dist/`: só arquivos Freedoom e código com licença registrada (RF-001); nenhum padrão de credencial (RNF-001); CSP `script-src 'self'` sem origem externa; hash dos downloads (Freedoom, modelo) conferido.
- **Jogo e worker (PW, Playwright + Chromium headless, build servido localmente):** inferência só no worker (instrumentação de `tf.*` na thread principal); limiar lido do `config/limiar.json`; troca de configuração muda o filtro; export da telemetria sem rede (rota de rede bloqueada no teste); partida de fumaça em lockstep no CI de PR.
- **Unitários TS (Vitest):** pós-processamento do YOLO com tensor sintético (centro a ≤ 2 px, RF-003); agente com fontes declaradas (nenhuma ação lê rótulo do motor, RF-019); A* em mapa sintético com porta e chave (RF-018); validação do schema.
- **Unitários Python (pytest):** varredura com gabarito conhecido (RF-006); validação do lote (tamanho, schema, ids); gate (três rejeições, RF-008); contador de teto; exportação do limiar.
- **Componente Claude (RG):** respostas gravadas em `tests/gravacoes/`: proposta válida, evidência inexistente, fora dos limites, sem `tool_use`, sem evidência; relatório válido, evidência inexistente, afirmação sem cobertura; intervenção do guardrail; erro retentável e não retentável do gateway. O CI nunca chama modelo (TH-11 da plataforma).
- **Infra (TT):** `terraform test` com `mock_provider "aws"` e `command = plan`, checkov e tflint; tags a partir de `harness/modelos/tags.tftest.hcl`.
- **Integração (FL):** só com o projeto completo, root de teste no Floci com `modo_llm = gravado`, a parte não emulada do `registro-produto` desligada pela variável da plataforma (T038 dela); relatório em `testing/reports/` com lacunas e evidências.
- **Medição do agente (H1b, workflow manual `01-doom-medicao.yml`, sem AWS):** N = 10 execuções em lockstep com a semente fixa, Chromium com WebGL; publica taxa de conclusão, tempo até a saída e latência p50/p95 como artefato.
- **Demonstração (DM):** evidência da AWS real antes do destroy, pelo workflow de evidências da plataforma (`produto=01-doom`).

### Matriz regra → teste
O `matriz.md` com a coluna de tarefa nasce na fase tarefas, a partir desta tabela.

| Regra | Teste(s) | O que o teste afirma |
|---|---|---|
| Art. I | TH (gate existente) | arquivo em `ia-aplicada/` bloqueado antes de implementar |
| Art. III · cobertura | TH-07 | todo RF e RNF da rodada tem linha em `matriz.md` |
| Art. IV · nada público na AWS | TT-N01 | plan sem `aws_api_gateway_*`, `aws_apigatewayv2_*`, `aws_lambda_function_url`, `aws_cognito_identity_pool`, `aws_cloudfront_*`; bucket com os 4 bloqueios; nenhuma política com `Principal "*"` sem condição |
| Art. IV · criptografia | TT-S02, TT-S04 | KMS do produto em S3, DynamoDB, SSM e logs, com rotação; políticas negam `aws:SecureTransport = false` |
| Art. IV · menor privilégio | TT-S03, TT-S05, TT-S06, TT-S07 | sem `*`/`*`; leitura do bucket só pelas roles de leitura; `ssm:PutParameter` no vigente só na role do alvo de aplicação; agentes sem `sts:AssumeRole` na aprovação |
| Art. IV · build sem segredo | TB-01, ES | nenhum padrão de credencial em `dist/` e no repositório |
| Art. V · sem custo fixo | TT-K02 | sem NAT, VPC, endpoint de interface, cluster ou instância |
| Art. V · Budgets diário | TT-K01, TH-06 | `time_unit = "DAILY"`, `limit_amount` = `teto_diario_usd` do `estado.json` |
| Art. V · Infracost ≤ teto | ES | custo de 24 h do PR ≤ teto aprovado |
| Art. V · destroy | TH (existente), `estado.py validar`, DM-06 | workflows completos; sem recurso com `project=01-doom` depois do destroy |
| Art. VI · tags e prefixo | TT-T01, TT-T02 | `project`, `module`, `managed-by` em todo recurso; nomes com `01-doom-` |
| Art. VI · alarmes | TT-O01 | 5 alarmes do produto + 1 do módulo, todos no tópico do contrato |
| Art. VI · README | TH-09 | até 5 passos |
| RF-001 | TB-02 | `dist/` só com Freedoom e código com licença no ADR-0002; nenhum IWAD original |
| RF-002 | PW-01 | inferência só dentro do worker |
| RF-003 | UT-D01, PW-02 | centro a ≤ 2 px com tensor sintético; worker carrega modelo e rótulos com hash conferido |
| RF-004 | PW-03, UT-D02 | limiar vem do `config/limiar.json`, padrão 0,40; troca muda o filtro |
| RF-005 | UT-V01..V05, PW-04, FL-02 | schema fechado; contagem de detecções por quadro reproduzida; export sem rede; lote inválido rejeitado sem processar; nenhum endpoint (TT-N01) |
| RF-006 | UT-C01 | varredura devolve o ótimo do gabarito sintético, por fase |
| RF-007 | RG-P01, RG-P03 | proposta por `tool_use` no schema; resposta sem `tool_use` gera nova tentativa |
| RF-008 | RG-P02..P04, UT-G01..G03 | três rejeições do gate; retentativa para na 3ª tentativa; `sem_evidencia` não muda nada |
| RF-009 | TT-S06, TT-R07, FL-03, FL-04 | só a aplicação grava; agente negado pelo Cedar (gravado no FL como lacuna, provado no DM-03); fluxo com resposta humana simulada |
| RF-010 | UT-L01, PW-03, DM-04 | arquivo cita proposta aprovada existente; partida nova lê o valor; partida em andamento não muda |
| RF-011 | UT-C04 | relatório mostra os dois conjuntos de partidas e a métrica; sem ganho → componente só explicação |
| RF-012 | UT-C05, DM-05 | concordância e tamanho da amostra no relatório |
| RF-013 | RG-R01..R03, PW-05 | evidência válida, inexistente, sem cobertura (`incerto`); nenhum caminho do Pages dispara Claude; relatórios versionados exibidos |
| RF-017 | PW-06, workflow de medição | conclusão detectada pelo motor; log de entradas só do agente |
| RF-018 | UT-A01, PW-06 | ações com quadro e decisão; A* com porta e chave no mapa sintético |
| RF-019 | UT-A02 | cada ação declara a fonte; nenhuma lê rótulo do motor |
| RNF-001 | TB-01, TB-03, TT-N01, TT-S* | acima |
| RNF-002 | TT-K01, TT-K02, UT-K01, RG-P05 | Budgets; nada fixo; teto de chamadas e tokens com falha fechada |
| RNF-003 | TT-T01, TT-O01 | tags e alarmes |
| RNF-004 | todos acima | — |
| RNF-005 | TB-02, revisão do ADR-0002 | licença registrada com fonte e data; nada NÃO VERIFICADO na fase publicar |
| RNF-006 | PW-07, workflow de medição | p50 e p95 reportados em toda execução; alvo conferido na máquina de referência |
| RNF-007 | revisão | nenhum trecho de legenda |
| RNF-008 | TH-09, PW (CI sem credencial) | testes locais sem credencial; README ≤ 5 passos |
| RNF-009 | TT-R01..R11 (módulo), TT-C01, FL-01 | consumo pelo módulo e contrato SSM; nenhum ARN da plataforma à mão |
| RF-014 a RF-016 | — | adiados (D01-P1 = C, D-098); entram na próxima rodada |

## Valores fixados pelo plano
| Item | Valor | Porquê |
|---|---|---|
| Fase (RF-017) | Freedoom Phase 1, E1M1, dificuldade 3 | primeira fase, a mais curta da campanha; dificuldade padrão do jogo. Se a E1M1 não exigir chave, o requisito de chave (RF-018) é provado no mapa sintético e o relatório diz isso (R2) |
| N e meta (H1b) | N = 10 execuções em lockstep com a mesma semente; meta ≥ 8 de 10 (80%); tempo-limite de 10 min de jogo por execução | 10 execuções cabem em um workflow manual; 80% separa "zera de forma repetível" de sorte sem exigir perfeição de um agente sem aprendizado. Com lockstep e inferência determinística, a variação vem só do backend (WebGL vs WASM) |
| Lote (RF-005) | ≤ 10 MiB, ≤ 20.000 quadros, ≤ 25 detecções e ≤ 64 rótulos por quadro, confiança registrada ≥ 0,05 | conta na seção Navegador |
| Latência (RNF-006) | p50 ≤ 100 ms e p95 ≤ 200 ms por quadro (captura → centro), WebGL, máquina de referência do dono; no CI só é reportada | um quadro a cada 4 tics é ~114 ms; acima disso o agente perde decisões em tempo real. Se não bater, reduz a entrada para 416 ou 320 pela configuração (RF-004) |
| Limites do limiar (RF-008) | [0,10; 0,90], passo 0,01; varredura de 0,05 a 0,95 | fora disso o detector vira "atira sempre" ou "nunca atira" |
| Retentativa (RF-007, RF-013) | 3 tentativas por execução; 10 turnos de tool | mesmo limite de turnos do agente de exemplo da plataforma |
| Teto de Claude (RNF-002) | 200 chamadas e 1.200.000 tokens por dia, contador no DynamoDB, falha fechada | cobre 10 calibrações e 10 relatórios com 3 tentativas e 3 turnos cada |
| Partidas (RF-011) | 10 partidas de varredura e 10 separadas de validação, sementes disjuntas | a proposta só conta se vencer a linha de base nas separadas |
| Amostra humana (RF-012) | todas as propostas do dia (até 10) revisadas com `doom-cli revisar` | amostra pequena: o relatório mostra o n e não afirma significância |

## Cloud comparativa (GCP, D01)
Mapeamento meu, a validar no post `posts/gcp.md`. O jogo não muda (navegador, Pages).

| AWS | GCP | O que muda |
|---|---|---|
| S3 privado com KMS | Cloud Storage com CMEK e prevenção de acesso público | equivalente direto |
| Step Functions `.waitForTaskToken` | Workflows com callback (`events.create_callback_endpoint`) | o callback do Workflows é um endpoint HTTP com IAM; não é público, mas é um endpoint a mais, que a AWS não tem |
| Lambda | Cloud Run functions | equivalente |
| DynamoDB | Firestore | equivalente para o volume |
| SSM `SecureString` | Secret Manager (versões) ou Firestore | Secret Manager cobra por versão ativa; o valor nem é segredo |
| Bedrock + perfil de inferência | Claude na Vertex AI, rótulos por projeto | atribuição de custo por rótulo em vez de perfil |
| Bedrock Guardrails | Model Armor | filtros diferentes; conferir português |
| AgentCore Gateway + Policy (Cedar) | sem equivalente gerenciado direto: servidor MCP no Cloud Run com IAM e autorização no código | a política sai do serviço e volta ao código, que é exatamente o que a plataforma evita na AWS |
| CloudWatch + SNS + Budgets | Cloud Monitoring, Pub/Sub ou canal de e-mail, Budgets do Billing | equivalente |

## Custo do lab (um dia de execução)
**Premissas** (24 h no ar, uma demonstração): 20 partidas enviadas (10 de varredura e 10 de validação, ~5 MB cada); 10 execuções de calibração e 10 de relatório; até 3 tentativas e 3 turnos por execução → até 180 chamadas `Converse`, média de 6.000 tokens de entrada e 800 de saída; 12 unidades de texto de guardrail por chamada (amostra de quadros marcada como conteúdo protegido, mais a saída) e 10 unidades de `ApplyGuardrail` por tentativa (60 tentativas); ~600 invocações de Lambda (≈ 820 GB-s, porque o agente espera o Bedrock); 300 transições de estado; 50 MB de logs; 1.000 traces. Região `us-east-1`.

| Componente (state `01-doom`) | Custo de 24 h (US$) | Fonte da estimativa |
|---|---|---|
| Claude Haiku 5.5 (perfil regional US) | 1,08 M × 0,11/M + 0,144 M × 0,55/M = **0,198** | US$ 0,11 entrada e US$ 0,55 saída por milhão, AWS Price List consultada em 2026-11-22 (registrada no plano da D03) e listagens de terceiros de 2026-12-12; a página [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) não mostrou a linha nesta sessão: o Infracost confirma no PR |
| Guardrail no `Converse` | 180 × 12 = 2.160 unidades × (0,15 + 0,10)/1.000 = **0,540** | [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/): filtro de conteúdo US$ 0,15 e PII US$ 0,10 por 1.000 unidades (valores do plano da plataforma, 2026-11-19); regex gratuita |
| `ApplyGuardrail` nos resultados de tool | 60 × 10 = 600 unidades × 0,25/1.000 = **0,150** | mesma página |
| KMS: 1 chave do cliente | 1,00 × 24/730 = **0,033** | [KMS pricing](https://aws.amazon.com/kms/pricing/) |
| KMS: requisições | 2.000 × 0,03/10.000 = **0,006** | mesma página |
| Lambda (arm64) | 820 GB-s × 0,0000133334 + 600 × 0,20/M = **0,011** → reserva **0,020** | [Lambda pricing](https://aws.amazon.com/lambda/pricing/) |
| Step Functions Standard | 300 × 0,025/1.000 = **0,008** | [Step Functions pricing](https://aws.amazon.com/step-functions/pricing/) (US$ 0,025 por 1.000 transições; camada gratuita da conta ignorada) |
| S3 (100 MB por 1 dia, 200 PUT, 2.000 GET) | **0,002** | [S3 pricing](https://aws.amazon.com/s3/pricing/) |
| DynamoDB sob demanda | **0,001** | [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/) |
| CloudWatch: 6 alarmes (5 do produto + 1 do módulo) | 6 × 0,10 × 24/730 = **0,020** | [CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/) |
| CloudWatch: 5 métricas EMF | 5 × 0,30 × 24/730 = **0,049** | mesma página |
| CloudWatch Logs (50 MB) | 0,05 × 0,50 = **0,025** | mesma página |
| X-Ray (1.000 traces) | **0,005** | [X-Ray pricing](https://aws.amazon.com/xray/pricing/) |
| SSM padrão, Budgets, IAM | **0,000** | páginas citadas na tabela de serviços |
| **Total estimado** | **1,057** | |

- **Teto diário proposto: US$ 1,20** (margem de 13,5%, mesmo critério que o dono manteve na plataforma, D-038). Arredondar para US$ 1,10 deixaria 4% de margem e o Budgets diário avisaria por ruído. **[PENDENTE: aprovação do plano]** — só então vai para `teto_diario_usd` no `harness/estado.json`, README, `aws_budgets_budget` diário e Infracost.
- **Pior caso limitado pelo código:** o teto de 1,2 M tokens limita o Claude a ~US$ 0,20 na proporção acima; o teto de 200 chamadas e a amostra limitada a 40 quadros limitam o guardrail a ~US$ 0,75. Pior caso do dia: ~US$ 1,17.
- **Custo da plataforma no mesmo dia:** US$ 1,20 (D-038; gateway, Policy com checagens de guardrail nas tools e Evaluations ficam lá). Demonstração completa: até **US$ 2,40**, 12% do limite mensal de US$ 20.
- **Fora do teto (não é AWS):** GitHub Pages e Actions; o ajuste fino do YOLO (onde roda é D01-P10; na máquina do dono o custo AWS é zero).
- **Fica cobrando depois do destroy?** Chave KMS em `PendingDeletion` por 7 dias: US$ 0,00 (a AWS não cobra chave em exclusão). Logs e bucket destruídos pelo Terraform (`force_destroy` no bucket de lab). State no backend remoto: centavos por mês, compartilhado com os outros projetos.
- **Workflows:** `.github/workflows/01-doom-apply.yml` e `.github/workflows/01-doom-destroy.yml`, copiados de `harness/modelos/`, stack `01-doom-lab` (input `confirm_stack`), prazo padrão de 6 h, limitado a `expira_em(plataforma) − 1 h` (ADR-0007 da plataforma). O `estado.json` ganha `consome: ["00-plataforma-agentes"]` na implementação (campo da T040 da plataforma).

## Ordem de entrega (ADR-0009)
A plataforma está na fase implementar com 15 de 63 tarefas; o módulo `registro-produto` (T030 a T038 dela) ainda não existe.
1. **Bloco A, sem AWS (pode começar assim que o plano e D01-P10/P11 forem respondidos):** port, build, worker, agente, telemetria, varredura local, testes Playwright e o workflow de medição.
2. **Bloco B, componente Claude com respostas gravadas:** proponente, relator, gate e validação, em Python, com cliente MCP copiado do agente de exemplo da plataforma. Não depende do módulo.
3. **Bloco C, Terraform do Doom:** começa só quando T030 a T038 e T040 a T043 da plataforma estiverem no `main`. Até lá, nenhum Terraform do Doom referencia o módulo por cópia.
4. **Bloco D, integração no Floci e demonstração:** depois de o Bloco C e a plataforma passarem nos próprios testes.

## Riscos e lacunas do emulador
| id | Risco | Mitigação |
|---|---|---|
| R1 | YOLO pré-treinado (classes do COCO) não detecta monstros sem ajuste fino; onde ajustar ainda não está decidido | D01-P10; até a resposta, o Bloco A segue com o pipeline e o tensor sintético |
| R2 | Navegação completa (chaves, portas) num agente sem aprendizado pode não bater 80% | subobjetivos explícitos e mapa sintético; se a meta falhar, o relatório mostra a taxa medida e a causa, sem baixar a meta sozinho |
| R3 | Floci sem `.waitForTaskToken` ou sem `SendTaskSuccess` | o FL usa o fluxo completo; se faltar, o relatório marca a lacuna com evidência e o DM-03 prova na AWS real |
| R4 | Licenças com obrigações de publicação (AGPL do YOLO da Ultralytics, GPL do port) | ADR-0002 e D01-P11; nada vai ao Pages com licença NÃO VERIFICADA |
| R5 | Determinismo entre backends (WebGL vs WASM) | medição sempre no mesmo backend, registrado no relatório |
| R6 | Preço do Haiku 5.5 não confirmado na página oficial nesta sessão | Infracost no PR; custo real no dia seguinte (tag ativa, D-039) |
| R7 | Dependência da plataforma atrasar o Bloco C | Blocos A e B não dependem dela |
| R8 | Ataque de prompt no lote, mesmo sem texto livre | schema fechado; `ApplyGuardrail`; contenção estrutural (sem tool de escrita no agente) |
| Lacunas do Floci | guardrail, perfil de inferência, Cedar e invocação MCP do gateway | TT com mock e DM (ADR-0008; ADR-0009 da plataforma) |

## Variáveis que o dono cria (não são perguntas; valor é do dono)
- `principal_dono_arn`: o principal IAM do dono que assume `01-doom-operador` e `01-doom-aprovacao` (sem padrão; o plan falha sem ele). Ver D01-P13 sobre se operador e aprovador são o mesmo principal.

## Perguntas ao dono
| id | pergunta | bloqueia | opções | recomendação |
|---|---|---|---|---|
| D01-P10 | Onde roda o ajuste fino do YOLO com os rótulos do motor (D-059 manda o ajuste ao plano, e o D-098 tira a AWS de tudo que não é Claude)? | detector útil (RF-003 com monstros), calibração com sentido (RF-006), R1 | A) Na sua máquina (Docker com GPU NVIDIA), sem custo AWS, script versionado e reproduzível · B) Google Colab gratuito: sem custo, mas serviço de terceiros e GPU não garantida · C) SageMaker Training Job spot na AWS: reproduzível na nuvem, mas abre um custo fora do teto do Claude e contraria a D-098 · D) Sem ajuste: usar o COCO como está; o detector não reconhece monstros e a calibração perde o sentido | A: mantém a AWS só com Claude (D-098), custo zero e a regra de dados sintéticos; tradeoff: depende do seu hardware e não roda na nuvem |
| D01-P11 | Qual modelo e licença do YOLO servir no GitHub Pages? | RNF-005, build (RF-003), publicação | A) Ultralytics YOLO11n, AGPL-3.0: export oficial para TF.js; obriga publicar o código do projeto do jogo sob AGPL (o repositório já é público), e os pesos ajustados herdam a AGPL · B) Modelo Apache-2.0 (por exemplo YOLOX-nano): sem obrigação de copyleft, mas a conversão para TF.js não é oficial e pode falhar · C) Licença Enterprise da Ultralytics: paga | A, com a pasta `ia-aplicada/` sob AGPL-3.0 (o port GPL-2.0-ou-posterior é compatível, se confirmado no ADR-0002); tradeoff: copyleft forte no código do jogo |
| D01-P12 | Qual é a âncora da parte AWS (regra da âncora), já que este é um projeto de IA aplicada cuja referência principal é a aula? | ADR-0001 final, post `aws.md` | A) A aula como referência do projeto e o post do AWS Compute Blog sobre callbacks do Step Functions como âncora da parte AWS · B) O post do AWS ML Blog sobre construções human-in-the-loop para workflows agênticos (citado no `OPCOES.md`) · C) A âncora da `00-plataforma-agentes` (blog oficial do modelo federado no AgentCore), já que o Doom só consome a plataforma | A, depois de você abrir a página (eu só a vi em resultado de busca, o que a regra não aceita); tradeoff: âncora pequena, mas descreve exatamente o padrão de espera humana usado |
| D01-P13 | O mesmo principal seu opera (envia lote, dispara Claude) e aprova o limiar? | roles `01-doom-operador` e `01-doom-aprovacao`, TT-S07 | A) Mesmo principal para os dois: mais simples na demonstração; a separação fica só entre roles · B) Principais diferentes (por exemplo, dois perfis SSO): separação de funções real, mais passos na demonstração | A para o lab, com o B descrito no ADR-0005 como o que se faz em produção; tradeoff: no lab, quem opera também aprova |

## Fontes (consultadas em 2026-12-12, salvo indicação)
- AWS: [Step Functions pricing](https://aws.amazon.com/step-functions/pricing/); [Integrating AWS Step Functions callbacks and external systems](https://aws.amazon.com/blogs/compute/integrating-aws-step-functions-callbacks-and-external-systems) (vista em busca, não aberta); [SendTaskSuccess](https://docs.aws.amazon.com/step-functions/latest/apireference/API_SendTaskSuccess.html); demais páginas de preço e de serviço citadas nas tabelas (consultadas pela plataforma em 2026-11-19 e pela D03 em 2026-11-22).
- Floci: [lista de serviços](https://floci.io/floci/services/) e [Step Functions](https://floci.io/floci/services/step-functions/) (vistas em busca); ADR-0009 da plataforma; ADR-0008 da D02.
- Licenças: ver ADR-0002.
