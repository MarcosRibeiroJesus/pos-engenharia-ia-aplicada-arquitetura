# Spec: Doom com detecção YOLO no navegador

- **Projeto:** `01-doom` · **Disciplina:** 01 (Fundamentos de IA e LLMs para Programadores), unidade 04 · **Tipo:** ia-aplicada
- **Status:** rascunho (fase esclarecer)
- **Artigos da constituição que se aplicam:** I (SDD), II (decisões do dono), III (testes primeiro e respostas gravadas), IV (segurança: nenhum endpoint público na AWS sem decisão do dono, telemetria como entrada não confiável, nenhuma credencial no navegador), V (custo: teto de um dia e destroy da parte AWS), VI (operável: tags, logs e alarmes), VIII (proveniência: licenças e fontes com data)
- **Decisões da memória que esta spec usa:** D-059 (opção 04-C sobre a versão fiel à aula, Doom com rótulos do motor), D-060 (Doom como único projeto da D01 por ora), D-074 (IA aplicada 100% alinhada às aulas), D-078 (2ª estratégia Jev + Astra com provider plugável), D-055 (disparos de especificar e planejar livres), D-097 (paralelo leve: o Doom escreve só texto nesta rodada), D-098 (respostas da fase esclarecer e P6: jogo só no repositório e no GitHub Pages, sem hospedagem AWS)

## Problema e objetivo

**O que existe hoje.** A unidade 04 da disciplina 01 ensina inferência de visão no cliente: um detector YOLO já treinado por terceiros, convertido para TensorFlow.js, roda num Web Worker, filtra detecções por um limiar fixo de confiança e devolve o centro da caixa, que move a mira de um jogo no navegador. O jogo da aula é Duck Hunt. A aula não ensina treino, aprendizado por reforço nem nuvem.

**O tema da unidade é outro.** A unidade trata de usar IA para executar os movimentos e as ações necessárias para vencer um jogo, sem intervenção humana. O jogo de tiro com patos é só o exemplo da aula. Este projeto aplica o mesmo tema ao Doom: a IA percebe os monstros na tela, decide e age sozinha, sem nenhum comando humano durante a partida. A aula não ensina a reproduzir o exemplo; o aluno deve aplicar a técnica a outro jogo.

**O que o projeto muda.** O jogo passa a ser Doom, com assets Freedoom, e os rótulos para medir o detector vêm do próprio motor do jogo (D-059). A decisão de arquitetura da unidade deixa de ser uma constante e passa a ser medida: o limiar de confiança é calibrado sobre a telemetria de partidas, e uma proposta do Claude só entra em uso depois de aprovação humana (opção 04-C, construída sobre a versão fiel à aula, 04-A). A arquitetura híbrida Jev + Astra fica descrita como segunda estratégia de comparação, sob o mesmo contrato (D-078), mas foi adiada nesta rodada (D01-P1 = C, D-098). A estratégia principal continua sendo a da aula.

**Onde cada parte roda (D-098).** O jogo, o worker e o detector rodam só no navegador, a partir do build do repositório (clone local) ou do GitHub Pages. Não há S3, CloudFront nem outra hospedagem AWS para o jogo. A AWS entra só na parte com Claude (calibração do limiar, gate humano e relatório pós-partida), consumindo a `00-plataforma-agentes` (D01-P5 = B).

**Para quem.** O dono do curso (para avaliar a decisão de calibrar o limiar) e quem abre o jogo no GitHub Pages ou no clone local para ver como a IA decide.

**Como sabemos que deu certo.**
- A estratégia principal roda no navegador sem nenhuma inferência no servidor, com o modelo e o jogo servidos como ativos estáticos do repositório ou do GitHub Pages.
- O calibrador mostra, sobre partidas separadas, se o limiar proposto perde menos disparos e erra menos em falso do que a linha de base (o melhor limiar da varredura).
- (Próxima rodada, D01-P1 = C.) As duas estratégias (principal e Jev + Astra) rodam no mesmo conjunto de partidas gravadas e geram o mesmo tipo de relatório.

## Histórias de usuário

- **H1.** Como visitante, quero ver a IA zerar uma fase de Doom sozinha, sem nenhum comando humano, para ver o tema da unidade aplicado a outro jogo.
  - Dado a página aberta (GitHub Pages ou clone local) com o agente carregado, quando eu inicio a fase, então o agente percorre a fase, mira, atira e chega à saída só com as ações dele, e o log registra cada ação.
- **H1b.** Como dono do projeto, quero que a conclusão da fase seja medida, para saber se o agente zera de forma repetível.
  - Dado a mesma semente de fase em N execuções, quando o agente roda, então a taxa de conclusão e o tempo até a saída são reportados. N e a meta de taxa são fixados no plano.
- **H2.** Como dono do projeto, quero que uma proposta de limiar de confiança seja mostrada com evidências e aprovada por mim antes de valer, para que nenhuma mudança entre em produção sem decisão humana.
  - Dado uma proposta do Claude que cita quadros inexistentes, quando o gate roda, então a proposta é rejeitada e nada é gravado.
  - Dado uma proposta válida, quando eu não aprovo, então o limiar vigente não muda.
- **H3.** (Próxima rodada, D01-P1 = C.) Como dono do projeto, quero comparar a estratégia Jev + Astra com a principal nas mesmas partidas, para decidir com dados se a arquitetura híbrida vale o custo.
  - Dado o mesmo conjunto de partidas gravadas, quando as duas estratégias rodam, então o relatório mostra, para cada uma, disparos perdidos, disparos em falso e latência por quadro.
- **H4.** Como operador, quero subir a parte AWS com Claude para uma demonstração e destruí-la no mesmo dia, para que o custo fique dentro do teto.
  - Dado o apply executado, quando o prazo de vida vence sem destroy manual, então o workflow de destroy roda e não sobra recurso com a tag `project` do projeto. O jogo no GitHub Pages continua funcionando sem a parte AWS.

## Requisitos funcionais

**Jogo e detector (fiel à aula, estratégia principal)**
- **RF-001:** o jogo DEVE rodar no navegador usando somente assets Freedoom. Nenhum arquivo do jogo original pode estar no repositório, no build ou no GitHub Pages. O código do port de Doom (D01-P2) fica no repositório, com a licença GPL-2.0 e o aviso de modificação. Aceite: a verificação de ativos do build lista só arquivos Freedoom e código com licença registrada no ADR.
- **RF-002:** a thread principal DEVE apenas capturar o canvas e enviá-lo ao Web Worker. Aceite: um teste de instrumentação mostra que a chamada de inferência acontece só dentro do worker.
- **RF-003:** o worker DEVE carregar o detector YOLO em TensorFlow.js com o arquivo de rótulos, baixado de fonte pública no build com licença conferida e registrada em ADR (D01-P3 = A; nenhum arquivo do curso entra no repositório), redimensionar a imagem para a entrada do modelo, normalizar, inferir, filtrar por confiança e classe, converter as coordenadas para a tela e devolver o centro da caixa. Aceite: com uma imagem sintética de posição conhecida, o centro devolvido está a no máximo 2 px da posição esperada.
- **RF-004:** o limiar de confiança inicial DEVE ser lido da configuração vigente, com valor de partida 0,40, e nunca ficar fixo no código. Aceite: trocar o valor na configuração muda o filtro sem alterar código. Os valores da aula (limiar de 40%, entrada 640×640, ~8 MB, classe "kite") não são fatos a reproduzir: o dono respondeu que só importa a ideia (D01-P4). Eles viram parâmetros de configuração, com o valor do modelo escolhido no plano.
- **RF-017:** o agente DEVE concluir uma fase (escopo escolhido pelo dono, D-098; a fase exata, como E1M1, é fixada no plano) sem nenhuma intervenção humana durante a partida. Aceite: a conclusão é detectada pelo próprio jogo (saída da fase), e o log de entradas da partida só tem entradas do agente.
- **RF-018:** o agente DEVE executar mirar, atirar, andar e navegar (chaves, portas e itens) para chegar à saída. Aceite: cada ação tem registro com o quadro e a decisão que a causou, para que a partida possa ser auditada.
- **RF-019:** o agente decide com duas fontes declaradas (D01-P7 = pixels e estado do motor, D-098): a imagem da tela pelo detector, e o estado do motor (posição, vida, mapa) exposto pelo port. Aceite: o log de cada partida diz, por ação, qual fonte a fundamentou. Nenhuma ação usa estado que não esteja nessa lista.
- **RF-005:** ao fim de cada partida, o navegador DEVE gerar a telemetria em lote, num arquivo JSON com schema fechado e versionado, com, por quadro: todas as detecções (inclusive as abaixo do limiar), com classe, confiança e caixa; o disparo; o resultado; e os rótulos do motor do jogo. O navegador DEVE permitir exportar esse arquivo localmente, sem rede. Aceite: a telemetria de uma partida gravada reproduz, quadro a quadro, o número de detecções registrado, e o arquivo exportado passa na validação do schema.
  - **Transporte até a AWS:** `[PENDENTE: D01-P8, como a telemetria chega à parte AWS e quem dispara o Claude]`. Qualquer que seja a resposta, a parte AWS valida o lote contra o mesmo schema e rejeita o lote inválido sem processá-lo (telemetria é entrada não confiável).

**Calibrador do limiar (opção 04-C)**
- **RF-006:** um código DEVE varrer limiares sobre a telemetria e calcular, por fase do jogo, os disparos perdidos e os disparos em falso, medidos contra os rótulos do motor. Aceite: com telemetria sintética de gabarito conhecido, a varredura devolve o limiar ótimo esperado.
- **RF-007:** o Claude DEVE propor um limiar por `tool_use` com schema fixo (`limiar`, `fases`, `evidencias`, `sem_evidencia`), a partir da tabela da varredura e de uma amostra de quadros. Aceite: a resposta sem `tool_use` válido aciona nova tentativa, até o limite da RF-008.
- **RF-008:** um gate programático DEVE rejeitar a proposta que (a) saia dos limites fixos do limiar, (b) cite quadro ou partida que não existem na telemetria ou (c) não traga evidência. "Sem evidência" é resposta válida e não altera nada. Aceite: os três casos de rejeição têm teste com respostas gravadas e a retentativa para na tentativa de número fixo.
- **RF-009:** a proposta aprovada por um humano DEVE ser o único caminho para gravar o limiar vigente. A aprovação entra pelo task token do fluxo de aprovação, pela CLI ou pelo console da AWS, sem endpoint público. Aceite: nenhuma função além da aprovação escreve o limiar vigente (teste de permissão no IAM e teste do fluxo com resposta humana simulada).
- **RF-010:** o limiar aprovado DEVE ficar registrado na parte AWS como valor vigente (armazenamento privado do projeto, criptografado) e chegar ao navegador por um arquivo de configuração versionado no repositório (por exemplo, `config/limiar.json`), atualizado por um PR que cita o id da proposta aprovada. O jogo no GitHub Pages ou no clone lê esse arquivo na partida seguinte. Não há leitura do limiar pelo navegador direto da AWS. Aceite: depois do merge do PR, a partida nova lê o valor aprovado; a partida em andamento não muda de limiar; um teste confere que o valor do arquivo é igual ao vigente registrado e que o PR cita uma proposta aprovada existente.
- **RF-011:** o ganho da proposta do Claude só conta se ela superar a linha de base (o melhor limiar da varredura) em partidas separadas das usadas na varredura. Aceite: o relatório mostra os dois conjuntos de partidas e a métrica, e a proposta sem ganho deixa o componente só como explicação.
- **RF-012:** uma amostra das propostas DEVE ser revisada por um humano, e a concordância entre humano e proposta DEVE ser registrada. Aceite: o relatório traz a concordância e o tamanho da amostra.

**Relatório pós-partida (herdado da 04-A)**
- **RF-013:** a partir do lote de telemetria de uma partida, o Claude DEVE gerar um relatório com fases em que o detector errou, causas prováveis e evidências com o id do quadro, por `tool_use` com schema. Um validador DEVE rejeitar evidência que não exista no lote, com retentativa até o limite. O campo "incerto" é obrigatório quando a telemetria não cobre a afirmação. Aceite: testes com respostas gravadas cobrem evidência válida, evidência inexistente e afirmação sem cobertura.
  - **Quem dispara e quem vê o relatório:** `[PENDENTE: D01-P8]`. Na falta de resposta, o jogo no GitHub Pages mostra só relatórios já gerados de partidas de demonstração, versionados no repositório.

**Estratégia comparativa Jev + Astra (D-078), adiada pelo dono (D01-P1 = C, D-098)**
- **RF-014:** a estratégia Jev + Astra DEVE implementar o mesmo contrato da estratégia principal: recebe o estado do jogo e devolve a ação de mira e disparo. Ela é composta por um Sistema 1 reativo, de baixa latência, e um Sistema 2 assíncrono, que planeja em segundo plano sobre um estado estruturado. Aceite: as duas estratégias passam pelos mesmos testes de contrato.
- **RF-015:** os provedores de Jev e Astra DEVEM ser plugáveis. Com chaves no `.env` local, usam os modelos Jev e Astra. Sem chaves, usam o fallback Claude (Haiku ou Opus). No CI, usam replay gravado. Aceite: o CI roda sem nenhuma chave e sem chamada de rede a provedor externo.
- **RF-016:** a comparação DEVE rodar as duas estratégias sobre o mesmo conjunto de partidas gravadas e reportar disparos perdidos, disparos em falso e latência por quadro (p50 e p95). Aceite: o relatório traz os dois conjuntos de números lado a lado, com as partidas usadas.

## Requisitos não funcionais

- **RNF-001** (segurança, Art. IV):
  - **Jogo (GitHub Pages e clone):** é público por decisão do dono (D01-P2 e D01-P6, D-098) e só contém ativos estáticos: código do port, Freedoom, modelo com licença conferida e configuração. Nenhuma credencial, chave ou URL assinada entra no build. A página carrega só ativos da mesma origem, sem scripts ou fontes de terceiros, com política de segurança de conteúdo (CSP) que proíbe origem externa de script. Aceite: teste do build reprova arquivo com padrão de credencial e página com script de outra origem.
  - **Parte AWS:** nenhum endpoint público por padrão. O navegador nunca chama o Bedrock nem a plataforma diretamente. Os componentes com Claude rodam no lado AWS com a role do produto, autenticada por IAM SigV4 no gateway da plataforma (padrão da plataforma, sem segredo). Dados criptografados em repouso (KMS) e em trânsito (TLS). Cada armazenamento de telemetria é lido só pela função de calibração e pela de relatório. Nenhum segredo no repositório.
  - **Se a D01-P8 abrir ingestão pela internet** (opções B ou C), valem estas regras mínimas, decididas como técnica: identidade de convidado com permissão só de enviar telemetria; validação do schema fechado na borda; limite de tamanho do lote fixado no plano; limitação de taxa por estágio no API Gateway; CORS restrito à origem exata do GitHub Pages; o endpoint existe só durante a janela de demonstração e some no destroy. Aceite: testes de `terraform test` sobre essas regras e teste de integração no Floci que rejeita origem diferente, lote fora do schema e lote acima do limite.
- **RNF-002** (custo, Art. V): o jogo não tem custo AWS (D-098). O teto diário cobre só a parte AWS com Claude (calibração, gate humano, relatório e o que a D01-P8 definir) e é o custo estimado de um dia de execução, calculado no plano; fica em `teto_diario_usd` em `harness/estado.json` e em aberto até o plano. Sem custo fixo ocioso (sem NAT Gateway, sem cluster ligado, sem endpoint permanente sem ADR). Chamadas ao Claude com teto programático por dia (número fixado no plano). Destroy por workflow sem sobras. Apply com prazo de vida registrado (padrão de 6 horas, teto de 24 horas).
- **RNF-003** (operação, Art. VI): tags `project` (`01-doom`), `module` e `managed-by` (`terraform`) em todos os recursos AWS (o GitHub Pages não é recurso AWS e fica fora). Logs, métricas e alarmes nos componentes críticos (recebimento de telemetria, calibração, aprovação pendente, teto de chamadas ao Claude), publicados no tópico SNS da plataforma (RNF-009), com aviso ao dono quando uma aprovação estiver pendente.
- **RNF-004** (testes, Art. III): o jogo e o worker são testados fora do Floci, com Playwright, sobre o build estático servido localmente. A infraestrutura, com `terraform test`, checkov e tflint. O componente Claude, com respostas gravadas. A integração AWS, no Floci, com o projeto completo. Cada requisito tem linha na matriz regra → teste.
- **RNF-005** (licenças, Art. VIII): antes de publicar, cada dependência (port de Doom, modelo YOLO, Freedoom, TF.js e a biblioteca de jogo) tem a licença conferida na fonte oficial, com data, e registrada em ADR, incluindo as obrigações de servir o modelo e o port num site público (GitHub Pages). Nenhum ativo do jogo original é publicado.
- **RNF-006** (desempenho): a latência por quadro (p50 e p95) da estratégia principal é medida e reportada em toda execução. O limite-alvo não é fixado nesta spec e entra no plano.
- **RNF-007** (proveniência, Art. VIII): toda afirmação sobre a aula vem de resumo próprio com a marcação de confirmação. Nenhum trecho de legenda ou material do curso entra no repositório.
- **RNF-008** (reprodutibilidade, Art. VI, pedido do dono, D-098): qualquer pessoa abre o jogo no GitHub Pages, ou clona o repositório, roda o jogo no navegador e todos os testes locais sem credenciais (respostas gravadas e replay). Para a parte AWS com Claude, ela insere as próprias credenciais num `.env` local, documentadas no README em no máximo 5 passos. Nenhum valor real de credencial entra no repositório nem no build publicado.
- **RNF-009** (consumo da plataforma, D-074 e D01-P5 = B): a parte AWS com Claude consome completamente a `00-plataforma-agentes` (Gateway MCP, Cedar em `ENFORCE`, Guardrail, Perfil de Inferência, contrato SSM v1, alarmes no tópico SNS da plataforma e AgentCore Evaluations), pelo módulo `registro-produto`. A autenticação no gateway é IAM SigV4 com a role do produto. Dependência: a plataforma ainda está em implementação (`specs/00-plataforma-agentes/`), e o plano precisa dela pronta ou de uma ordem de entrega.

## Componente Claude e tarefas da prova

Há dois componentes com Claude, ambos no lado AWS, chamados via Bedrock pela plataforma (ou API da Anthropic no desenvolvimento local, com chave no `.env`). O navegador nunca os chama diretamente:

1. **Relatório pós-partida** (RF-013). Exercita 4.3 (saída via `tool_use`), 4.4 (validação e retentativa) e 5.6 (proveniência e incerteza). Cenário de referência: extração de dados estruturados. Curso relacionado: *Building with the Claude API* e *Claude with Amazon Bedrock*.
2. **Proposta de limiar com gate humano** (RF-007 a RF-012). Exercita 1.4 (gate programático e handoff para humano), 4.3, 4.4, 5.5 (calibração: a proposta é conferida contra a decisão humana numa amostra) e 5.6. Cenário de referência: extração de dados estruturados, com revisão humana.

**Como são testados.** Com respostas gravadas do modelo: uma resposta válida, uma com evidência inexistente, uma fora dos limites, uma sem `tool_use`, uma sem evidência. O CI nunca chama o modelo real. A retentativa é testada com um número fixo de tentativas. As propostas reais só rodam na demonstração, com teto de chamadas.

**Estratégia Jev + Astra.** O Claude entra como fallback (RF-015). Os modelos Jev e Astra não estão especificados aqui: o contrato do provedor fica para a próxima rodada (D01-P1 = C).

## Esclarecimentos técnicos (delegados)

| id | ambiguidade | decisão | porquê (boa prática e erro evitado) |
|---|---|---|---|
| E1 | O navegador pode chamar o Claude ou a plataforma? | Não. O Claude roda só no lado AWS, com a role do produto e IAM SigV4 no gateway | Credencial fica no servidor, nunca no cliente; evita chave de modelo exposta num site público e gasto de Bedrock disparado por anônimo (2.2, 5.2) |
| E2 | Como o limiar aprovado chega ao jogo, se o jogo não está na AWS? | Arquivo de configuração versionado no repositório, atualizado por PR que cita a proposta aprovada (RF-010) | Configuração como código e com rastro; o único caminho até o GitHub Pages é o repositório, e evita um endpoint público só para ler um número (1.4, 5.6) |
| E3 | Telemetria do navegador é confiável? | Não. Schema fechado e versionado, validado de novo no lado AWS, lote inválido rejeitado sem processar | Validar entrada na fronteira de confiança; evita que dado forjado mova o limiar ou entre no prompt do Claude (4.4) |
| E4 | Regras de exposição, se a D01-P8 abrir ingestão pela internet | Convidado só com envio, CORS na origem exata do Pages, limitação de taxa por estágio, limite de tamanho, endpoint só na janela de demonstração (RNF-001) | Menor privilégio e superfície mínima no tempo; evita endpoint esquecido no ar e conta pagando abuso (Art. IV e V) |
| E5 | Página do jogo com terceiros? | Só ativos da mesma origem, CSP sem script externo | Coerente com a regra do site sem scripts externos; evita dependência de CDN e injeção por terceiros |

## Fora de escopo

- Treino do YOLO do zero, e qualquer aprendizado por reforço ou neuroevolução (a aula não ensina; D-059).
- ViZDoom e treino de PPO (descartados por D-059, porque a aula não os ensina).
- Duck Hunt e o fork da aula (o jogo é Doom).
- Inferência no servidor: a versão 04-B fica como comparação no post, não como implementação.
- LLM multimodal que joga (experimento opcional, sem peso na unidade).
- Publicar qualquer ativo do Doom original.
- **Site AWS, S3, CloudFront e origin access control para o jogo:** descartados pelo dono (D01-P6 = "só repositório/Pages", D-098). O jogo roda do build do repositório ou do GitHub Pages.
- Bedrock direto sem a plataforma: descartado pelo dono (D01-P5 = B, D-098, RNF-009).
- Jev + Astra nesta rodada (adiada, D01-P1 = C, D-098). RF-014 a RF-016 ficam como referência para a próxima rodada.

## Decisões do dono que esta spec usa

- **D-059:** opção 04-C, sobre a versão fiel à aula (04-A); Doom com Freedoom; rótulos gerados pelo motor; o ajuste do YOLO com esses rótulos fica fora da aula.
- **D-060:** Doom é o único projeto da D01 por ora.
- **D-074:** IA aplicada 100% alinhada às aulas. A estratégia principal segue a aula; a 04-C e a Jev + Astra são acréscimos declarados.
- **D-078:** 2ª estratégia Jev + Astra com provider plugável, com chaves locais, fallback Claude e replay gravado no CI (o prazo foi atualizado pela D-098: adiada).
- **D-055:** a especificação e o planejamento saem sem pergunta a cada disparo; o plano volta ao dono para aprovação.
- **D-097:** paralelo leve: nesta rodada o Doom escreve só texto (spec e plano), sem implementação, enquanto a D03 implementa.
- **D-098:** respostas da fase esclarecer gravadas na memória (P1=C, P2, P3=A, P4, P5=B, P7 e escopo de zerar uma fase com navegação completa) e P6 resolvida: jogo só no repositório e no GitHub Pages, sem hospedagem AWS; a AWS entra só na parte com Claude.

## Perguntas ao dono

**Respondidas:**
- **D01-P1 (Jev + Astra):** Respondida (D-098). C, adiar; só a estratégia principal nesta rodada.
- **D01-P2 (port de Doom):** Respondida (D-098). O código do port fica no repositório, em GPL-2.0, e o jogo roda no navegador para qualquer pessoa baixar.
- **D01-P3 (modelo YOLO):** Respondida (D-098). A, modelo oficial de fonte pública baixado no build, com licença registrada.
- **D01-P4 (fatos da aula):** Respondida (D-098). Os valores da aula não são reproduzidos; só a ideia de jogar sozinho (RF-004).
- **D01-P5 (plataforma AWS):** Respondida (D-098). B, consumo completo da `00-plataforma-agentes` (RNF-009).
- **D01-P6 (onde o jogo roda):** Respondida (D-098). Só repositório e GitHub Pages, sem S3 nem CloudFront; a AWS entra só na parte com Claude.
- **D01-P7 (entradas do agente):** Respondida (D-098). Pixels e estado do motor (RF-019).
- **Escopo do agente:** Respondida (D-098). Zerar uma fase com navegação completa (RF-017, RF-018); a dificuldade de navegação fica como risco para o plano.

**Pendentes:**

| id | pergunta | bloqueia | opções | recomendação |
|---|---|---|---|---|
| D01-P8 | Com o jogo fora da AWS (D-098), como a telemetria das partidas chega à parte AWS com Claude, e quem vê o relatório pós-partida? | RF-005 (transporte), RF-013 (quem dispara e quem vê), RNF-001 (superfície pública), RNF-002 (teto diário) e o desenho da parte AWS no plano | A) Sem ingestão pela internet: o navegador exporta o arquivo de telemetria; o operador envia com a CLI do projeto e as próprias credenciais e dispara calibração e relatório; quem abre o Pages vê relatórios já gerados de partidas de demonstração. Tradeoff: nenhum endpoint público e custo só quando o operador roda; o visitante não gera dados novos nem vê o relatório da própria partida. B) Ingestão pública só de telemetria: o jogo no Pages envia o lote a uma API com identidade de convidado durante a janela de demonstração; Claude roda em lote pelo operador. Tradeoff: mais partidas reais para calibrar; endpoint público com custo variável e superfície de abuso, e fora da janela o Pages não tem para onde enviar. C) Ingestão pública e relatório ao vivo: B mais o Claude gerando o relatório de cada partida do visitante, com teto diário de chamadas. Tradeoff: experiência mais rica; Bedrock disparado por anônimo, maior risco de custo, exige teto programático e Guardrail ajustado | A: cumpre a segurança por padrão sem endpoint público, cabe no limite de US$ 20 por mês e preserva o padrão da aula (inferência no cliente); a calibração precisa de poucas partidas, que o operador gera |
| D01-P9 | O Guardrail do produto Doom declara tópicos negados além da base da plataforma? (a plataforma deixa tópicos negados para a spec de cada produto) | só a configuração do Guardrail do produto no plano; não bloqueia a entrada em `planejar`, porque o plano pode deixar a lista como parâmetro | A) Nenhum tópico negado: o Claude só recebe telemetria numérica e ids de quadro. B) Negar tópicos fora do domínio (qualquer assunto que não seja a partida e o detector). Tradeoff de A: menos configuração, apoia-se no schema fechado; de B: defesa extra se a D01-P8 abrir entrada pública, com risco de bloquear resposta legítima | A se a D01-P8 for A (entrada só do operador); B se for C (entrada de anônimo chega ao Claude) |
