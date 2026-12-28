# Análise (gate SDD): `00-sdd-harness-multiagente`

- **Data:** 2026-12-12 · **Analista:** analista-sdd (instância independente, Opus; não escreveu spec, plano, ADRs nem tarefas)
- **Artefatos analisados:** `spec.md`, `plan.md` (sha256 `7e1559b3…c69e`, igual a `plano_aprovado.sha256` no `harness/estado.json`), `tasks.md` (54 tarefas), `matriz.md`, `adr/0001..0006`; base `specs/sdd-harness-npm/spec.md`; decisões D-080 a D-091 (`HISTORICO.md`, entradas de 2026-12-11).
- **Veredito:** **REPROVADO**. Há 2 achados altos. Nenhum deles exige mudar o `plan.md`: a correção fica na `spec.md` e no `tasks.md`, e a aprovação do plano (D-033, delegação dentro do plano aprovado) continua valendo.

## Achados

| id | sev. | artefato e linha | problema | correção sugerida | bloqueia? |
|---|---|---|---|---|---|
| A-01 | **alta** | `spec.md:284` (Fora de escopo), `spec.md:11-17` e `:303` (decisões usadas), `spec.md:233` (auditoria); `tasks.md:200-202` (T074); `tasks.md:18-21` (T001) | A spec não incorpora a D-089 (perfil restrito por padrão, amplo por projeto e auditado) nem a D-090 (push do branch `harness/<tarefa>` e `gh pr create` depois de `concluida`, nunca merge). Pior: a linha 284 diz "push e pull continuam do usuário", o que contradiz a D-090 e o plano (`plan.md:110`). Por isso a T074 e os perfis da T060/T063 não têm RF nem RNF na spec: a T074 aponta só para "D-090" (critério Cobertura: tarefa sem requisito). O evento de auditoria do push e do PR (T074) também não existe no contrato do `trocas.jsonl` (`spec.md:233`), e o esquema da T020 recusaria esse evento. A T001 aplica só os quatro "Ajustes propostos" e não cobre nada disso. | Ampliar a T001 (no `tasks.md`) para também: (1) acrescentar à spec as D-085 a D-091 na tabela de decisões e em "Decisões do dono que esta spec usa"; (2) criar um RF para o perfil de permissão dos agentes de execução (D-089) e um RF para o passo pós-conclusão (D-090: só depois de `concluida`, só o branch da tarefa, sem `--force`, nunca merge, falha do `gh` mantém `concluida` e registra erro retentável); (3) corrigir a linha 284 para "a troca automática não faz push (D-085); o único push é o do passo pós-conclusão (D-090)"; (4) incluir no contrato de auditoria o evento do pós-conclusão (por exemplo `tipo: "integracao"`). Depois, apontar a T074, a T060 e a T063 para os novos RFs e acrescentar os asserts ao teste da T001. | sim |
| A-02 | **alta** | `plan.md:316` (risco "nunca faz push (perfil restrito, D-089)"); D-089 ("shell só para git"); `tasks.md:147` (T060), `tasks.md:159` (T063), `tasks.md:163` (T064) | O plano diz que o agente de execução nunca faz push por causa do perfil restrito. Mas o perfil restrito da D-089 libera "shell só para git", e isso inclui `git push`. O agente pode ter credencial do `gh` no ambiente. Nenhum teste prova a negação: o teste da T064 ("nenhum argv contém `push`") confere o argv que o harness monta, não as ferramentas que o agente pode chamar, e a T060 testa só "shell só para git e testes". A mitigação de menor privilégio (Art. IV) e a regra "só o harness faz push" (D-090) ficam sem teste. | Na T060 e nas T061 a T063, acrescentar ao teste vermelho: o argv do perfil restrito de cada adaptador nega explicitamente `git push`, `git remote` (escrita) e `gh` (por exemplo, a lista de negação do Claude Code, o `--deny-tool` do Copilot e o sandbox do Codex). Se um CLI não tiver como negar um subcomando, a T011 registra isso e o adaptador remove do ambiente do filho as credenciais de push (`GH_TOKEN`, `GITHUB_TOKEN`, helper de credencial), com teste. | sim |
| A-03 | média | `tasks.md:28` (T011); `plan.md:14` ("permissões dos agentes de execução headless dependem de MA-P7") | A T011 confirma as flags do principal só leitura, mas não confirma as flags do perfil restrito e do perfil amplo de cada agente de execução (Codex, Antigravity, Copilot). Essas flags são a base da D-089 nas T060 a T063. O Antigravity não tem flag de permissão confirmada em nenhuma fonte do plano. | Acrescentar à T011, para cada um dos quatro agentes, a confirmação das flags de permissão (restrito e amplo) em `flags-confirmadas.md`. Se um agente não tiver modo restrito, a divergência volta à orquestração antes da T062 (pode mudar o plano, o que exige nova aprovação). | não, mas precisa estar resolvido antes da T060 |
| A-04 | média | `spec.md:152` (RNF-107); base `specs/sdd-harness-npm/spec.md:35` (RF-006 permite conexão por chave de API) | O RNF-107 afirma "nenhum custo de API", mas só o motor do chat filtra `ANTHROPIC_API_KEY` (RF-122, T051). O adaptador `claude-code` de execução herda o ambiente do pai e pode usar a chave por conexão da base ou do shell. Nada testa isso. | Na T060, exigir que os adaptadores também removam `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` e equivalentes do ambiente do filho, salvo quando o usuário escolheu a conexão "chave de API" na base (D-081 vale para o motor). Ou deixar no RNF-107 que "custo de API zero" vale só para conexões por login. Em qualquer caso, com teste. | não |
| A-05 | média | `spec.md:68` (H3.f: tarefas em andamento "não podem ser concluídas" sem nova aprovação); `tasks.md:188-197` (T071 a T073); ADR-0005 item 5 | O critério da H3.f para a conclusão não tem tarefa nem teste. O gate de conclusão (RF-124, T071/T072) não confere se a aprovação do plano continua válida, e o ADR-0005 só trata o gate de início. | Acrescentar à T072 o caso "aprovação inválida (hash diferente) mantém `em_validacao` e não grava `concluida`" e citar a H3.f. | não |
| A-06 | média | `tasks.md:202` (aceite da T074: "a ação na UI exige token e confirmação"); `plan.md:110` ("depois da validação, o harness faz push…") | Há conflito entre plano e tarefa: no plano, o push e o PR acontecem depois de `concluida`; na T074, dependem de confirmação na UI. A D-090 não define o gatilho. | Definir o gatilho no RF novo do A-01. Se for automático, como no plano, tirar "confirmação" da T074. Se a confirmação mudar o comportamento do produto, registrar a pergunta ao dono em vez de assumir (Art. II). | não |
| A-07 | média | `harness/estado.json:211-213` (`pastas: ["packages/sdd-harness/"]`); `tasks.md:15` e `:18` (T001) | O código nasce em `apps/harness-ui/`, que não está em `pastas` (e nenhum outro projeto do `estado.json` declara essa pasta). Enquanto isso não muda, o `gate_sdd.py` e o pre-commit não protegem `apps/harness-ui/`. A T001 cita a correção, mas atribui a mudança à "orquestração" e o teste vermelho dela não confere o `pastas`. | A orquestração acrescenta `apps/harness-ui/` ao `pastas` antes de `avancar … implementar` (é arquivo de harness, não muda o plano). O teste da T001 passa a afirmar que `pastas` contém `packages/sdd-harness/` e `apps/harness-ui/`. | não; resolver antes de avançar |
| A-08 | baixa | `spec.md:4-5` e `:316` | Cabeçalho e "Próximo passo" desatualizados ("Fase: esclarecer"; "MA-P3 … precisam de resposta", mas a MA-P3 já foi respondida pela D-091). | Atualizar na T001. | não |
| A-09 | baixa | `matriz.md:3` | A matriz diz que a fase tarefas acrescenta a coluna da tarefa, mas a coluna não foi acrescentada. A cobertura por tarefa está só no `tasks.md`. | Acrescentar a coluna ou remover a frase. | não |
| A-10 | baixa | `harness/estado.json` (`decisoes: []`) | O projeto aplica as D-081 a D-091, mas o campo `decisoes` está vazio. | Preencher com os ids. | não |
| A-11 | baixa | `tasks.md:243` (T091 `[DONO]`) | O push do branch e a abertura do PR do projeto estão marcados como tarefa do dono, mas pela D-047 (execução autônoma) e pela D-062 (o merge é do dono, sem aprovação formal de PR) a sessão empurra e abre o PR, e o dono só mergeia. Marcar `[DONO]` gera uma interrupção desnecessária. | Atribuir à orquestração e manter só o merge com o dono. | não |

## Conferência por artigo da constituição

| Artigo | Resultado | Observação |
|---|---|---|
| I · SDD | ok | A ordem e as dependências respeitam F1..F8. A T001 vem antes de toda tarefa que usa um ajuste: T020→T001; T035/T064 via T024→T020; T080 via T067→…→T011→T010→T001. As que não dependem da T001 (T013, T021-T023, T030) não usam nenhum ajuste. Ressalva: A-07. |
| II · Decisões do dono | **falha** | As D-089 e D-090 não estão na spec, e a spec contradiz a D-090 (A-01). A MA-P6 segue pendente em todos os artefatos: a T092 diz explicitamente que nada assume o sim. As flags NÃO VERIFICADAS ficam tratadas como hipóteses da F1 (T011), com volta à orquestração se divergirem. Gatilho do pós-conclusão indefinido (A-06). |
| III · Testes primeiro | ok, com lacunas | As 51 tarefas de agente têm teste vermelho definido, e as 3 `[DONO]` não têm código. Lacunas: A-02, A-05. |
| IV · Segurança | **falha** | Detector de segredos (T023/T024), sem `shell: true` (T013/T081), localhost com `Host`, `Origin` e token (guarda global em `servidor.js:151-154` e T080/T081), `ANTHROPIC_API_KEY` fora do motor (T051), repositório privado (T041), comandos de teste confirmados (T070), push só depois de `concluida` e sem merge (T074): tudo coberto. A negação do push pelo agente de execução no perfil restrito não tem teste (A-02). Chave de API nos adaptadores sem teste (A-04). |
| V · Custo | ok | US$ 0 de nuvem e sem chave no motor (D-081). `infra_real: false`; sem apply e destroy, e `teto_diario_usd` não se aplica, como o plano justifica. As retentativas são limitadas (RNF-107). Ressalva: A-04. |
| VI · Operável | ok | Auditoria só de acréscimo, desvios visíveis na tela, README com no máximo 5 passos (T087). Tags, state e alarmes não se aplicam (sem nuvem). |
| VII · Certificação | ok | O componente Claude é a sessão principal headless. Os seis ADRs trazem os ids da prova, o curso relacionado e "o que um arquiteto sênior faria". |
| VIII · Proveniência e privacidade | ok | Fixtures sintéticas ou reais sanitizadas, com `origem` (T010/T011), neutralidade do `dist/` (T087), relatório sem dado pessoal (T086) e fontes dos CLIs com data. |

## Cobertura
- **RF-101 a RF-128 e RNF-101 a RNF-109:** os 37 requisitos têm tarefa e teste (tabela do `tasks.md` e `matriz.md`).
- **Tarefas sem requisito da spec:** a T074 (só D-090) e os perfis D-089 da T060 e da T063 (ver A-01).
- **Histórias:** a H3.f, na parte da conclusão, não tem teste (A-05). As outras histórias estão cobertas.
- **Ajustes propostos à spec:** os quatro estão na T001, e nenhuma tarefa que depende deles roda antes dela. Não há dependência que bloqueie a implementação além do A-01.

## Riscos aceitos (não reprovam)
- A cota esgotada de cada CLI fica com fixture `sintetica` até a T090, registrada como lacuna no relatório (ADR-0002).
- A T011 depende de CLIs instalados e logados na máquina. Sem eles, a T011 devolve `parcial`, e o caminho crítico (T040, T050, T060) espera o dono.
- O plano de controle não é comitado automaticamente (ADR-0006): o versionamento depende da ação do usuário, e a tela lembra.
- O worktree nasce do `HEAD` do usuário, com o `.harness/` comitado, que pode estar desatualizado. O estado oficial vem do plano de controle pelo CLI.
- A spec muda na T001, já na fase implementar, por ajustes técnicos que não mudam o produto. É aceitável porque a T001 é a primeira tarefa e tem teste.

## Para reanalisar
Corrigir A-01 e A-02 no `tasks.md` (T001, T060 a T063). A-01 pode ser resolvido antes, aplicando já na `spec.md` o que a T001 ampliada faria. O ideal é tratar também A-03 a A-07 na mesma rodada. Nada disso toca o `plan.md`, então a aprovação do dono continua valendo. Depois, nova análise independente (rodada 2 de 2).

**REPROVADO**

## Rodada 2 (2026-12-12)

- **Analista:** analista-sdd, instância independente (Opus). Não escrevi spec, plano, tarefas nem a rodada 1.
- **Base:** commits `3d4b0d0` (`pastas`), `2ad0b76` (`decisoes`) e `7f29895` (spec, tarefas e matriz) sobre `ce3759c`. Decisões D-080 a D-092 (`HISTORICO.md`, entradas de 2026-12-11 e 2026-12-12).
- **Plano intacto:** o sha256 do `plan.md` é `7e1559b348447a53952c30f96b6f69f1e4582ed71b481423d64b98103244c69e`, igual a `plano_aprovado.sha256` no `harness/estado.json`. `estado.py validar` passa.
- **Veredito:** **REPROVADO**, por 1 achado alto (R2-01). A correção cabe na `spec.md` e no `tasks.md`, sem tocar no `plan.md`.

### Situação dos achados da rodada 1

| id | situação | evidência |
|---|---|---|
| A-01 | fechado | `spec.md:18-25` (D-085 a D-092 na tabela), `:148` (RF-129), `:150` (RF-130), `:247` (eventos `perfil_amplo` e `integracao` no contrato e no esquema da T020), `:298` (Fora de escopo corrigido), `:317` (decisões usadas). `tasks.md:18-19` (T001 ampliada e asserts), `:42-43` (T020), `:200` (T074 aponta para RF-130 e RF-129). |
| A-02 | fechado em parte (ver R2-01) | A negação por flag está no teste: `tasks.md:147` (T060), `:151` (T061), `:159` (T063) e `spec.md:148-149`. Mas a barreira por credencial, que é a única no Antigravity sem flag e no perfil amplo, não garante o que promete. |
| A-03 | fechado | `tasks.md:28-29` (T011 confirma as flags restrito e amplo dos quatro agentes, marca `sem_flag` e devolve à orquestração se não houver modo restrito). |
| A-04 | fechado | `spec.md:166` (RNF-107 vale para os adaptadores; a exceção da conexão por chave usa o `agentes.json` da base, coerente com o RF-006 da base). Teste em `tasks.md:147`, `:151`, `:155` e `:159`. Matriz atualizada. |
| A-05 | fechado | `spec.md:143` (RF-124 item d, motivo `plano_alterado`); `tasks.md:192-193` (caso no teste da T072). Compatível com `aprovacaoValida()` do plano (`plan.md:84`). |
| A-06 | fechado | D-092 (automático) em `spec.md:25` e `:150`; `tasks.md:200-202` sem "confirmação". Coincide com `plan.md:110` ("depois da validação, o harness faz push"). |
| A-07 | fechado | `harness/estado.json:211-214` (`pastas` com `apps/harness-ui/`); o teste da T001 confere isso (`tasks.md:19`). |
| A-08 | fechado | `spec.md:4-5` e `:332`. |
| A-09 | fechado | `matriz.md:5` (coluna Tarefas), `:35-36` (RF-129 e RF-130). |
| A-10 | fechado | `harness/estado.json:220` (D-080 a D-092). |
| A-11 | fechado | `tasks.md:243` (T091 `[orquestracao]`; só o merge fica com o dono). |

### O que a spec acrescenta ao plano: detalhe ou contradição?
- **RF-129:** detalha a D-089 e a mitigação de `plan.md:260` e `:316` ("o agente de execução nunca faz push"). Restringir o "shell só para git" da D-089 a git local, sem `push` nem `remote` de escrita, é coerente com a D-090, em que só o harness faz push. **Compatível**, sem nova aprovação.
- **RF-130:** repete `plan.md:110` (push do branch da tarefa e `gh pr create` depois de `concluida`, nunca merge) e só acrescenta o gatilho automático (D-092, que não contradiz o plano) e o tratamento de falha (`integracao` retentável, no modelo de erro `retentavel` de `plan.md:178`). **Compatível.** A rota de "repetir o passo" não existe na tabela de rotas do plano (R2-02, média).
- **RNF-107 estendido e RF-124 (d):** endurecem o que o plano já diz (`plan.md:15`, `:84` e `:266`). **Compatíveis.**

Conclusão: nenhuma mudança da rodada 1 exige que o dono aprove o plano de novo.

### Achados da rodada 2

| id | sev. | local | problema | correção sugerida | bloqueia? |
|---|---|---|---|---|---|
| R2-01 | **alta** | `spec.md:148` (RF-129 item b) e `:149` (aceite); `tasks.md:147` (T060), `:155` (T062), `:159` (T063); `matriz.md:35` | O RF-129(b) promete que "um push tentado falhe por falta de credencial", e essa é a **única** barreira em dois casos: no Antigravity sem flag de negação (`sem_flag`) e no **perfil amplo de qualquer agente**, em que `--allow-all-tools` e equivalentes liberam `git push` e `gh`. Só que as medidas listadas e o teste não garantem isso. (1) O `credential.helper` vem do gitconfig de sistema ou global; no Git for Windows o padrão é `manager`, do GCM, com a credencial guardada no Gerenciador de Credenciais. Apagar `GCM_*` e `GIT_ASKPASS` não desliga o helper. (2) "Neutralizado por `-c`" só vale nas chamadas git do próprio harness, não nas do agente. (3) Remoto SSH faz push com `SSH_AUTH_SOCK` ou com a chave em `~/.ssh`. (4) O `gh` usa o token do keyring ou do `hosts.yml` mesmo sem `GH_TOKEN`, e com ele pode fazer `gh pr create` ou `gh api`. O teste só confere que algumas variáveis não estão no ambiente do filho: ele fica verde enquanto o push continua possível. Isso deixa sem prova a regra "só o harness publica" (D-090, `plan.md:316`), quebrando o Art. IV (menor privilégio). | Na `spec.md` (RF-129 b e aceite) e no teste da T060, que a T062 e a T063 herdam: o ambiente do filho **neutraliza** a credencial em vez de só apagar variáveis. Por exemplo: `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL` apontando para um arquivo do harness (com identidade de commit própria), `GIT_CONFIG_COUNT`/`KEY`/`VALUE` com `credential.helper=` vazio, `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `GH_CONFIG_DIR` num diretório vazio, sem `SSH_AUTH_SOCK` e com `GIT_SSH_COMMAND` que falha. Como defesa extra, `remote.<nome>.pushurl` inválido na configuração do worktree (`extensions.worktreeConfig`). O teste passa a ser **de comportamento**: com o ambiente do filho, `git config --get-all credential.helper` volta vazio, um `git push` para um remoto falso que exige credencial (HTTP local ou SSH) falha sem pedir nada, e um `gh auth status` falso, gravado, mostra que o `GH_CONFIG_DIR` não é o do pai. Isso vale para o perfil restrito e para o amplo. Se algum vetor ficar de fora (chave SSH em disco sem agente, por exemplo), ele entra como risco aceito num ADR (o ADR-0002 ou o ADR-0006), não fica implícito. A mudança não toca no `plan.md`. | **sim** |
| R2-02 | média | `spec.md:150` ("botão de repetir o passo"); `tasks.md:201` ("a rota de repetir o passo exige token"); tabela de rotas do `plan.md:180-210` | A rota de repetir a integração não tem nome, corpo nem resposta, e não está no contrato de rotas do plano. Duas implementações diferentes atenderiam o teste. Também não está definido se a repetição pode rodar com a aprovação já inválida (H3.f). | Na T074, nomear a rota (por exemplo `POST /api/tarefas/:id/integrar`, sem corpo, só para tarefa `concluida`, com resposta `{ passo, resultado, urlPr? }`), com token e as mesmas regras do RF-130. Como é uma rota nova sobre um comportamento que o plano já prevê, entra como detalhe na T001 ou na T074, sem mudar o `plan.md`. | não |
| R2-03 | baixa | `tasks.md:163` (T064: "nenhum argv contém `push`") e `:200-201` (T074 grava o push no mesmo `executor.js` e no mesmo `executor.test.js`) | Se o assert da T064 olhar todos os argv do executor, ele passa a reprovar quando a T074 acrescentar o push legítimo do harness. Hoje ele é ambíguo. | Restringir o assert da T064 ao argv e ao ambiente do agente de execução (adaptador), deixando o push do passo pós-conclusão para a T074. | não |
| R2-04 | baixa | `tasks.md:13` e `:243` (`[orquestracao]`) | O marcador `[orquestracao]` não é especialista de `harness/especialistas.json` nem é reconhecido pelos scripts do harness. Se a `executar-tarefas` tentar delegar a T091, não vai achar o especialista. | Manter o marcador, mas registrar na skill `executar-tarefas` (ou na legenda do `tasks.md`) que `[orquestracao]` não é delegado, ou usar um especialista existente. | não |

### Rechecagem completa
- **Constituição por artigo:**
  - I (SDD): ok.
  - II (decisões do dono): ok. D-081 a D-092 estão na spec, nas tarefas e no estado, sem contradição com o plano nem com os ADRs 0003 e 0006. A MA-P6 (publicação no npm) é a única pendência, marcada `[PENDENTE: MA-P6]` em `spec.md:301`, e só bloqueia a T092 (fase publicar). Nenhuma pendência aparece como decidida.
  - III (testes primeiro): ok. Toda tarefa de agente tem teste vermelho; a T091 e as tarefas `[DONO]` não têm código.
  - IV (segurança): **falha** por causa do R2-01. O resto está coberto: o push só pelo harness depois de `concluida` (T074), sem `--force` nem merge; o argv do agente nega push, `remote` e `gh` onde a flag existe; nenhuma chave de API no filho.
  - V (custo): ok, com US$ 0 de nuvem e `infra_real: false`. Workflow de destroy e `teto_diario_usd` não se aplicam, como o plano justifica.
  - VI a VIII: ok, sem mudança desde a rodada 1.
- **Cobertura:** RF-101 a RF-130 e RNF-101 a RNF-109 têm tarefa e teste (`tasks.md:270-299` e `matriz.md`). A T074 agora aponta para o RF-130. Nenhuma tarefa ficou sem requisito.
- **Ambiguidade:** R2-02.
- **Consistência:** a spec não contradiz o plano; R2-03 é uma ambiguidade interna das tarefas.

### Riscos aceitos (não reprovam)
- Os da rodada 1 continuam valendo.
- O push e o PR automáticos (D-092) dependem do gate de conclusão (testes do harness e validação do principal). Essa escolha é do dono, com a justificativa registrada.
- A spec mudou depois da aprovação do plano, mas só em detalhe compatível. O hash do `plan.md` não mudou.

### Para fechar
Esta foi a rodada 2 de 2. Pela skill `sdd-analisar`, achado que persiste vai ao dono. Proposta para a orquestração levar ao Marcos:

| id | pergunta | bloqueia | opções | recomendação |
|---|---|---|---|---|
| MA-A1 | Autorizar uma 3ª rodada curta, só para o R2-01 (e o R2-02, se quiser), corrigindo `spec.md` e `tasks.md` sem tocar no `plan.md`? | avanço para `analisar` concluída e, depois, `implementar` | (a) sim, correção e reanálise focada no R2-01: custa uma rodada a mais e fecha a lacuna antes do código; (b) aceitar o R2-01 como risco e corrigir na própria T060: mais rápido, mas o gate passa sem a garantia da D-090 escrita e testável; (c) outra | (a) |

**REPROVADO**

## Rodada 3 (2026-12-12)

- **Analista:** analista-sdd, instância independente (Opus). Não escrevi spec, plano, tarefas, ADRs nem as rodadas 1 e 2.
- **Autorização:** 3ª rodada curta aprovada pelo dono (MA-A1, "Sim, 3ª rodada curta", 2026-12-12).
- **Base:** `77a942e..b33b374`: `137ebf0` (correção do R2-01 a R2-04 pelo engenheiro-seguranca), `accf740` (MA-P9 respondida, D-093) e `b33b374` (D-093 em `decisoes`). Decisões D-080 a D-093 (`HISTORICO.md`, D-093 com `**Aplicado em:**`).
- **Plano intacto:** o sha256 do `plan.md` é `7e1559b348447a53952c30f96b6f69f1e4582ed71b481423d64b98103244c69e`, igual a `plano_aprovado.sha256` (`harness/estado.json:226`). O `estado.py validar` passa.
- **Veredito:** **APROVADO**, sem achado crítico nem alto. Ficam três achados médios e um baixo, que não bloqueiam. A orquestração deve aplicá-los no `tasks.md` ou no briefing da tarefa citada, antes de a tarefa começar.

### Situação dos achados da rodada 2

| id | situação | evidência |
|---|---|---|
| R2-01 | **fechado** (com o R3-01 como complemento médio) | `spec.md:148-161`: três barreiras independentes. (a) Lista de permissão de subcomandos locais, sem `git -c`, `--config-env`, `env`, `ssh` nem `gh`, e MCP desligado. (b) `ambienteDoFilho()` com `GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL` do harness com lista fechada de chaves, sobreposição por `GIT_CONFIG_COUNT` que zera o helper, o `extraHeader` e o `askPass`, `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`, `GIT_SSH_COMMAND=false` e `GH_CONFIG_DIR` vazio. (c) `pushInsteadOf` para um protocolo sem helper. A falha é fechada com git abaixo de 2.32 (item 7). Há notas por SO: o `manager` do Git for Windows, o pipe do agente SSH, o `osxkeychain` e o `libsecret`. O teste é de comportamento: `tasks.md:148-155` (`credencial-filho.test.js`, C1 a C7). Ele usa o git real, só `127.0.0.1`, e tem **controle positivo obrigatório**: a fixture que não vaza com o ambiente do pai reprova. As duas camadas são provadas cada uma sozinha (C1). O C3 cobre a configuração real da máquina (o GCM no Windows). O C4 cobre o `gh` com um falso gravado e pula o real com lacuna registrada. O C5 mostra o commit local funcionando e o C6 a falha fechada pela versão. Os adaptadores entregam exatamente `ambienteDoFilho()` (`tasks.md:147`, `:159`, `:163`, `:167`), e a habilitação do perfil amplo não muda isso (T068, `tasks.md:187`). O resíduo está explícito em `adr/0007-...md:25-35`: helper recolocado de propósito, chave SSH, `~/.git-credentials`, `hosts.yml` e MCP sem flag. Ele está restrito ao perfil amplo e ao Antigravity `sem_flag`, que é exatamente o que a D-093 aceitou, e o aviso entra na habilitação (T068, `tasks.md:188`). |
| R2-02 | fechado | `spec.md:163` (rota `POST /api/tarefas/:id/integrar`, corpo vazio, reconferência do RF-124 e da aprovação, commit avaliado, idempotência por passo, lock, resposta e `origem`) e `tasks.md:209-221` (casos de teste). Os códigos `validacao`, `transicao_invalida`, `sem_aprovacao` e `lock_ocupado` já estão no modelo de erro de `plan.md:178`. Ver o R3-02 sobre o campo na tarefa. |
| R2-03 | fechado | `tasks.md:171`: executor com dois executores injetados (`rodarAgente` e `gitHarness`). O assert de "sem `push`" vale só para o lado do agente, e a T074 não precisa mudá-lo. |
| R2-04 | fechado | `tasks.md:13` (a legenda diz que só `[DONO]` não é especialista) e `:263` (T091 `[operador-harness]`, chave existente em `harness/especialistas.json`). O teste da T001 confere os marcadores (`tasks.md:19`). |

### Regressão dos achados da rodada 1
A-01 a A-11 continuam fechados. O A-02 agora fecha por inteiro: a barreira por credencial deixou de ser só remoção de variável. O A-11 continua atendido pelo R2-04, porque a T091 não é `[DONO]`. Nenhuma pendência foi registrada como decidida. A única `[PENDENTE` é a MA-P6 (`spec.md:301`, T092).

### O que a correção acrescenta ao plano: detalhe ou contradição?
- **Lista de permissão de subcomandos git (RF-129 a):** detalha o "shell só para git" da D-089 e o "agente nunca faz push" de `plan.md:316`. É mais restritiva e não contradiz o plano.
- **`ambienteDoFilho()` e `pushInsteadOf`:** atuam no ambiente do processo filho, sem módulo novo no plano além de um arquivo dentro de `adaptadores/`, e sem escrever no `.git/config` do usuário. Coerente com o ADR-0006 e com `plan.md:108`.
- **Refspec `<commit avaliado>:refs/heads/harness/<tarefa>`:** é o mesmo "push do branch `harness/<tarefa>`" de `plan.md:110`, restrito ao commit que passou pelo gate (`plan.md:174`, "no commit avaliado"). Detalhe compatível.
- **`POST /api/tarefas/:id/integrar`:** é uma rota nova sobre um comportamento que o plano já prevê (falha retentável), com as regras do RNF-001 da base e só códigos que já estão no modelo de erro do plano. Detalhe compatível.

Conclusão: nada contradiz o plano aprovado, e não é preciso levar a reaprovação ao dono.

### Achados da rodada 3

| id | sev. | local | problema | correção sugerida | bloqueia? |
|---|---|---|---|---|---|
| R3-01 | média | `spec.md:153` (item 3, falha fechada), `:155` (item 6, nota do `pushurl`); `tasks.md:149-155` (C1 a C7) | **A falha fechada por configuração local não tem teste e não cobre dois casos de push implícito.** (1) O ramo "chave `credential.*` ou `http.*.extraHeader` que a sobreposição não zera → o agente não inicia" diz que "o caso C1 prova", mas o C1 só testa a sobreposição que funciona. Nenhum caso exercita a recusa, e regra sem teste é falha (Art. III). (2) Uma credencial **embutida na URL** (`remote.<nome>.pushurl=https://user:TOKEN@host/...`) não passa pelo helper nem pelo `extraHeader`, e o `pushInsteadOf` não vale para `pushurl` explícito (a própria spec diz isso). No perfil amplo ou no Antigravity `sem_flag`, um `git push` simples publica, e esse é justamente o caminho implícito que o ADR-0007 diz estar fechado. (3) Um `url.<x>.pushInsteadOf` ou `insteadOf` na configuração local com prefixo mais longo vence o `https://` do harness, porque o git usa o prefixo mais longo. Nesse caso a barreira (c) não age sozinha, embora a (b) ainda segure. | Na T060, acrescentar o caso **C8**: (i) com a leitura da configuração efetiva injetada devolvendo um helper não zerado, `iniciar` recusa com `contrato`, cita só o nome da chave e não chama o `spawn`; (ii) com `remote.origin.url` ou `pushurl` com userinfo com senha, `iniciar` recusa da mesma forma, ou então o vetor entra no ADR-0007 como risco aceito, de forma explícita; (iii) com `url.*.pushInsteadOf` local de prefixo mais longo, o push com `ambienteDoFilho()` continua falhando sem `Authorization`. Ajustar a frase do item 3 ("o caso C8 prova"). | não (aplicar no `tasks.md` e no briefing da T060, antes da T060) |
| R3-02 | média | `spec.md:163` (a tarefa guarda `integracao: { push, pr, urlPr? }`) × contrato `tasks/<id>.json` (`spec.md:224-237`) e T020 (`tasks.md:42-43`) | O RF-130 grava o campo `integracao` no arquivo da tarefa, mas o contrato da tarefa não tem esse campo, e o esquema da T020 não o testa. Como "arquivo fora do contrato gera desvio", toda tarefa integrada apareceria como desvio, ou o T074 inventaria o esquema. | Acrescentar `integracao` (opcional, só em `concluida`: `{ push: "ok"\|"falhou"\|null, pr: "ok"\|"falhou"\|null, urlPr? }`) ao contrato `tasks/<id>.json` e um caso no teste da T020. Isso é detalhe de spec e não toca no plano. | não (aplicar antes da T020) |
| R3-03 | média | `tasks.md:150` (C1) | O C1 sobe um servidor `node:http` no mesmo processo do teste. Se o `git push` for chamado com `execFileSync` ou `spawnSync`, o laço de eventos fica bloqueado: o servidor não responde e o caso fica vermelho por timeout, tanto no controle positivo quanto no negativo. O resultado é um teste não determinístico, e não uma prova. | Fixar no teste: o `git` roda com `execFile` assíncrono (ou o servidor roda num processo filho), e o timeout de 10 s é do `execFile`. Também: no Windows, o helper falso vai como `!node "<caminho com espaço e acento>"`, com aspas, porque o caminho do repositório tem espaço e acento. | não (aplicar no briefing da T060) |
| R3-04 | baixa | `spec.md:4` ("Seguem pendentes a MA-P6 ... e a MA-P9"), `:331` (lista "Decisões do dono que esta spec usa" sem D-093), `:347` ("D-085 a D-092"); `tasks.md:4` ("D-081 a D-092"); `matriz.md:48` ("MA-P9 pendente"); `adr/0007-...md:68` ("depende da MA-P9") | Texto desatualizado: a MA-P9 aparece como pendente em quatro lugares, embora esteja respondida (D-093) em `spec.md:5`, `:344`, no ADR e no estado. Nada pendente foi dado como decidido, mas o inverso confunde a T001 e o leitor. | Trocar por "respondida (D-093)" e incluir a D-093 nas listas. A T001 pode afirmar que `spec.md` não contém "MA-P9" junto de "pendente". | não |

### Viabilidade dos testes
- Offline e determinísticos: o C1 a C7 usam só `127.0.0.1`, diretórios e `HOME`/`USERPROFILE` temporários, helper, `ssh` e `gh` falsos gravados. O `gh` real é opcional, com o pulo registrado como lacuna para a T090. Com o R3-03 aplicado, não há corrida.
- Windows e Linux: as variáveis usadas valem nos dois (git 2.32 ou mais novo). O `GIT_SSH_COMMAND=false` roda pelo `sh` do Git for Windows. O C3 com a configuração real prova o GCM na máquina do dono e o padrão do Linux no CI.
- O git real é uma exceção controlada ao "tudo injetado" do RNF-105, justificada no ADR-0007 (trade-offs), e continua sem rede externa nem CLI de agente.

### Rechecagem por critério
- **Cobertura:** RF-101 a RF-130 e RNF-101 a RNF-109 têm tarefa e teste. O RF-129 e o RF-130 ganharam `credencial-filho.test.js` e `servidor.test.js` (`matriz.md:35-36`, `tasks.md:304-305`). O ADR-0007 tem linha na matriz. A exceção é o ramo do R3-01.
- **Constituição:** I, II, III (exceto o R3-01), IV (o resíduo tem ADR e decisão do dono), V (US$ 0, `infra_real: false`; destroy e `teto_diario_usd` não se aplicam, como na rodada 1), VI a VIII: ok.
- **Ambiguidade:** a rota de repetir está definida. Restam o R3-02 e o R3-03.
- **Pendências:** só a MA-P6, que bloqueia só a T092 (fase publicar).
- **Consistência:** spec, plano e tarefas não se contradizem em produto nem em rotas. Ficam o R3-02 (contrato) e o R3-04 (texto).
- **Testabilidade:** toda tarefa de agente começa por teste vermelho.
- **Operação e custo:** não se aplica a projeto sem infraestrutura real (`infra_real: false`, custo de nuvem US$ 0).

### Riscos aceitos (não reprovam)
- **D-093 (ADR-0007):** um agente no perfil amplo ou no Antigravity `sem_flag` que contorne o ambiente de propósito pode publicar com a credencial do usuário (cofre do SO, `~/.ssh`, `~/.git-credentials`, `hosts.yml` do `gh`, MCP sem flag). Aceito na 0.9, com aviso na habilitação e auditoria. O sandbox fica para uma spec seguinte. O impacto é push ou PR não validado, nunca merge.
- **Git real no teste de comportamento:** exige git 2.32 ou mais novo na máquina e no CI.
- Os riscos aceitos nas rodadas 1 e 2 continuam valendo: D-092 (push e PR automáticos atrás do gate) e spec alterada só em detalhe compatível, com o hash do plano intacto.

### Encaminhamento
- O R3-01 a R3-03 entram no `tasks.md` (C8 na T060, `integracao` na T020, execução assíncrona no C1) ou no briefing da tarefa antes de ela começar, pelo especialista que corrigiu a rodada 2. O R3-04 pode entrar junto com a T001. Nenhum deles toca no `plan.md`.
- O avanço para `implementar` é do dono.

**APROVADO**

## Aplicação da rodada 3
- R3-01: caso C8 (i, ii, iii) na T060 de `tasks.md`; `spec.md` (item 3 da falha fechada: "caso C8" e recusa por credencial embutida na URL; item 6: URL com credencial embutida recusada no início).
- R3-02: campo opcional `integracao` no contrato `tasks/<id>.json` de `spec.md` e caso de esquema na T020 de `tasks.md`.
- R3-03: C1 da T060 fixa `execFile` assíncrono, timeout de 10 s e `!node "<caminho>"` com aspas no Windows.
- R3-04: "MA-P9 respondida (D-093)" e D-093 nas listas de `spec.md`, `tasks.md`, `matriz.md` e `adr/0007-*.md`; a MA-P6 segue pendente.
- O veredito não muda; `plan.md` intocado.
