# AGENTS.md: manual de operação para qualquer agente de código

Vale igualmente para Claude Code, Google Antigravity e GitHub Copilot. Os agentes se revezam quando a cota de um acaba; a continuidade está nos arquivos deste repositório, não na memória de nenhum deles. O `CLAUDE.md` complementa este arquivo com detalhes do projeto e vale para todos.

@.specify/memory/constitution.md

## 1. Ritual de início (obrigatório, antes de qualquer edição)
1. `bash harness/init.sh`: ambiente, git, estado SDD dos projetos e últimas sessões. Ele também ativa os hooks do git em `.githooks/`.
2. `python3 harness/memoria.py ler`: decisões do dono em vigor. Elas prevalecem sobre qualquer briefing.
   - Para o porquê de uma decisão ou para saber quais decisões afetam um arquivo ou projeto, use as tools `buscar_decisoes` e `obter_decisao` do MCP `pos-grafo` (D-103) em vez de ler o `HISTORICO.md` inteiro. Sem MCP: `python3 scripts/mcp_pos_grafo/servidor_mcp.py --decisoes "<termo>"`.
   - **Modo de execução e funções** (D-116): o `init.sh` mostra a configuração do harness. Respeite o modo: `nao-assistido` (padrão) segue até o PR; `assistido` pede o ok do dono nas confirmações ligadas e pausa entre tarefas. O dono configura pelo menu `python3 harness/configuracao.py` (escolha local em `harness/configuracao.local.json`, fora do git; padrão do repositório em `harness/configuracao.json`; `HARNESS_MODO` prevalece, útil em CI). Agentes sem hooks (Antigravity, Copilot) consultam `configuracao.py modo` e `configuracao.py confirmar <acao>` e pedem o ok por conta própria. `gate_sdd` e `gate_execucao` são travados pela constituição.
3. Identifique o seu projeto em `harness/estado.json` pelo branch e leia `specs/<chave>/` (spec, plano, tarefas).
4. Rode os testes do projeto. Só comece com o estado verde. Teste determinístico roda pelo cache de resultado (D-111): `python3 harness/cache_testes.py rodar <nome> -- <comando>` devolve o resultado guardado quando o código é o mesmo e traz só o resumo da saída. Integração no Floci, rede ou conta AWS rodam sempre direto, porque o cache não enxerga estado externo.
5. Se a sua conversa já tem contexto antigo (sessão retomada depois de horas, ou memória alterada), recomece a partir de um resumo estruturado: branch e último commit; o que está pronto e testado; o que falta; ids das decisões aplicadas; perguntas abertas.

## 2. Regras inegociáveis
- **Constituição** (`.specify/memory/constitution.md`): SDD, testes primeiro, segurança por padrão, custo consciente, privacidade.
- **Decisões do dono:** escopo, produto, orçamento, cloud comparativa, projeto de IA aplicada, merge, publicação e valores de variáveis ou secrets são dele. Nunca assuma. Silêncio não é resposta.
  - **Registro obrigatório** (D-095): a decisão tomada é gravada na memória compartilhada no mesmo turno, sem pedir confirmação para gravar (skill `decisao-do-dono`).
  - **Onde perguntar:** registre a pergunta no PR, na seção `## Perguntas ao dono`, com a tabela `| id | pergunta | bloqueia | opções | recomendação |`. A orquestração leva a pergunta ao dono no chat, onde ele responde por múltipla escolha, com a boa prática e o tradeoff de cada opção (D-041). O dono não responde no PR.
- **Sem pedir licença para continuar** (D-100): com o projeto definido e o esclarecimento respondido, não pergunte ao dono se pode continuar, seguir, prosseguir ou avançar. Siga direto; só decisão real do dono vira pergunta. Exceção: no modo assistido com `pausar_entre_tarefas` ligado (D-116), a pausa entre tarefas é o pedido do dono e o `gate_pergunta` a deixa passar.
- **Decisões técnicas e de processo** são delegadas: siga as boas práticas da prova Claude Certified Architect – Foundations. Ao explicar uma decisão ao dono, diga o nome da boa prática, o que o arquiteto faz e o erro comum que ela evita, sem citar só códigos da prova (D-036). Os ids ficam nos ADRs, ao lado do nome.
- **Privacidade:** nada do curso, do aluno ou das empresas em que o dono trabalha. Só fontes públicas e dados sintéticos. Segredos nunca entram no repositório.
- **Links de sessão nunca entram no repositório nem em PR, commit, issue ou comentário.** O repositório é público, e quem tem o link lê a conversa inteira. Proibido: qualquer URL do claude.ai cujo caminho tenha `session_` ou comece com `chat/`. Permitido: o rodapé de atribuição `claude.com/claude-code`. Um teste do harness (`harness/testes/test_links_de_sessao.py`) reprova os arquivos rastreados com link de sessão.

## 3. SDD: como todo projeto é construído
especificar → esclarecer → planejar → tarefas → analisar → implementar → verificar → publicar

- Os artefatos ficam em `specs/<chave>/`, a partir dos templates em `.specify/templates/`.
- **Como seguir cada fase:**
  - Claude Code: skills em `.claude/skills/`.
  - Antigravity: as mesmas skills em `.agents/skills/`.
  - Copilot: leia o `SKILL.md` da fase em `.claude/skills/<fase>/`.
- **Mudança de fase:** só com `python3 harness/estado.py avancar <chave> <fase>`. A fase só avança se os artefatos existirem.
- **Código antes da fase `implementar` é bloqueado em todo agente:** pelo hook do Claude Code, pelo `pre-commit` do git e pelo CI.
- **Na implementação:** uma tarefa de `tasks.md` por vez, teste vermelho antes do código, um commit por tarefa e a tarefa marcada `[x]`.

## 4. Ao terminar ou antes de parar
- Faça commit do que estiver verde. Nunca deixe trabalho só na memória da conversa.
- **Trabalho concluído termina em PR** (D-101): com os testes verdes, faça push do branch e abra o PR para o `main` (ou atualize o PR aberto do branch), sem perguntar (D-100). O merge continua do dono (D-032, D-062); push nunca no `main` nem com força. No Claude Code o hook `.claude/hooks/gate_pr_aberto.py` (Stop) bloqueia o fim da resposta se o branch tem trabalho sem push ou sem PR aberto; Antigravity e Copilot não têm o hook e seguem a regra por conta própria. **Concluído** = 100% das tarefas do plano com TDD (vermelho registrado → verde) e review independente; só então o PR para o `main`. Em branch de projeto o hook só cobra com todas as tarefas `[x]` (as `[DONO]` não contam); fora de projeto (harness, docs) cobra commits sem push ou sem PR, exceto se o último commit for `wip`.
- **Registro de uso em todo commit** (D-074): os arquivos novos ou modificados de `harness/uso/` entram em todo commit criado por `git commit`, inclusive os de outras sessões e no fim de merge, cherry-pick e revert com conflito (`--continue`). O `.githooks/pre-commit` faz isso sozinho. Exceções, em que o registro entra no próximo commit: os commits que o git cria sem passar por `git commit` (merge, rebase, cherry-pick e revert sem conflito; `git am`; `git pull`, que é merge ou rebase), `git rebase --continue`, `--no-verify` e o commit com caminhos explícitos (`-- caminho` ou `--only`). Um commit com só o registro e sem `--allow-empty` aborta (o git avisa que não há nada para commitar, porque calcula o status antes do hook), mas deixa o registro no índice; repita o comando ou use `--allow-empty`; sem os hooks do git ativos (o `harness/init.sh` ativa), inclua `harness/uso/` por conta própria.
  - **Antigravity e Copilot** não têm o hook `registrar_uso.py` do Claude Code: registrem o próprio uso com `python3 scripts/uso/uso.py manual` (medição informada) ou `registrar --transcript <arquivo>` (quando houver transcript), conforme `docs/uso/README.md`, e incluam `docs/uso/uso-tokens.csv` no mesmo commit. Trecho sem medição entra como `nao-medido` (`manual --fonte nao-medido`); nunca estime números.
- Acrescente uma linha em `harness/progresso.md`: `- data · projeto · agente (modelo, tipo: <tipo>) · feito · testes · próxima tarefa`.
  - `<tipo>` é um dos tipos do harness (campo `tarefas` de `harness/especialistas.json`: arquitetura, codigo, seguranca, especificacao, teste, pesquisa, post, mecanica, analise-sdd). O painel usa esse campo na coluna Tipo (decisão do dono, de 26/11/2026: tipo gravado a partir de agora; linhas antigas usam o especialista citado).
- O push só sai se a memória compartilhada lida for a mais recente (`pre-push`). Se for bloqueado, leia a novidade, ajuste e repita.
- **Branch já mergeado não recebe commit novo** (D-032). O `pre-push` bloqueia o envio. Crie um branch novo a partir do `main`, traga os commits com cherry-pick e abra um PR novo.

## 5. Troca de agente quando a cota acaba
- **Quem perceber o esgotamento** (você mesmo, se ainda puder agir, o dono ou a orquestração) registra:
  `python3 harness/agente.py marcar <claude-code|antigravity|copilot> --ate AAAA-MM-DDTHH:MM --motivo "..."`
- **Para saber quem assume e com qual modelo:**
  `python3 harness/agente.py proximo --tarefa <arquitetura|codigo|seguranca|analise-sdd|especificacao|pesquisa|post|teste|mecanica> --projeto <chave>`
  Ele imprime o agente, o modelo de qualidade equivalente para o nível da tarefa, como iniciar e o prompt de passagem.
- **Equivalência de modelos** (`harness/agentes.json`, D-028): por nível (máximo, equilibrado, rápido) e por família. O principal é o Claude Code, com a assinatura Pro do dono; na troca, o Antigravity usa Gemini e o Copilot usa modelos da OpenAI.
- **Escreva skills e prompts sem depender de recurso exclusivo do Claude,** para funcionarem igual nas três famílias.
- **Economia de tokens** (D-067, ADR 0004): o rtk compacta a saída dos comandos. No Claude Code, pelo hook do projeto; no Antigravity, pelo plugin `.agents/plugins/rtk`. Instale com `bash scripts/setup-ambiente.sh` (versão fixa do repositório oficial). O headroom roda só na máquina do dono (`scripts/headroom-local.sh`).
- O agente que assume começa pelo ritual da seção 1. Nada do agente anterior é necessário além do que está commitado.

## 6. Modelos por tipo de trabalho
- **Nível máximo:** arquitetura, verificação de plano (análise SDD), código e revisão de segurança, e review quando o dono pedir.
- **Equilibrado:** código de produção (D-094, decisão do dono: o código roda em modelo econômico, Sonnet no Claude Code, e o mecânico no nível rápido), pesquisa, posts, testes a partir de regras escritas e site.
- **Rápido:** tarefas mecânicas.
- Revisão independente roda em outra instância (ou outro agente), nunca na que escreveu.

## 7. Infraestrutura real: subir, demonstrar, destruir
- O uso é demonstração de um dia. O teto do projeto é `teto_diario_usd` no `harness/estado.json`, e o limite mensal da conta é US$ 20.
- Todo projeto com `infra_real: true` tem workflow de apply com `prazo_horas` e workflow de destroy com `confirm_stack`. O ponto de partida está em `harness/modelos/`.
- `python3 harness/infra.py status` mostra o que está no ar e quando expira.
- `python3 harness/infra.py estender <chave> --horas N` adia o destroy automático, sem passar de 24 horas desde o apply. O destroy roda sem aprovação no ambiente `aws-lab-destroy`.
- Nunca rode apply numa conta real por conta própria: o apply é disparado pelo dono, no ambiente protegido.

## 8. Especialistas por tarefa fim
- Cada tipo de tarefa tem um especialista em `harness/especialistas.json`; o catálogo legível está em `harness/AGENTES.md`.
  - **Claude Code:** subagentes em `.claude/agents/`.
  - **Copilot:** agentes customizados em `.github/agents/`.
  - **Antigravity:** assuma o papel do arquivo do especialista e use as skills listadas em `.agents/skills/`.
- `python3 harness/agente.py proximo --tarefa <tipo>` diz o agente de código, o modelo e o especialista.
- **Escolha do cliente por papel** (D-105 a D-109): `harness/harness.config.json` diz o agente, o modelo e a conexão de cada papel, sem segredo. `python3 harness/config_agentes.py resolver <papel>` mostra o efetivo; `validar` confere. Regras em `.claude/rules/agent-sdk.md`.
- O especialista faz uma tarefa e devolve o relatório da skill `regras-do-especialista`. Ele não cria subagentes.
- **Execução autônoma** (D-047): siga `.claude/skills/executar-tarefas/SKILL.md`.
  - **Antigravity:** a cópia está em `.agents/skills/`.
  - **Ciclo de cada tarefa:** especialista → testes locais → commit. A revisão de código é do CI no PR (CodeRabbit, D-075); os achados voltam ao especialista, no máximo 2 rodadas.
  - **Interrupção:** só pelos critérios da skill.
  - **Nunca:** push com força, push no `main`, merge, nem apply ou destroy fora do Floci.
- **Delegação dentro do plano aprovado** (D-033): com o `plan.md` aprovado pelo dono, a orquestração delega as tarefas das fases tarefas, analisar, implementar e verificar sem aprovar cada disparo.
  - Nas fases especificar, esclarecer e planejar, o disparo também é livre (D-055). O plano resultante vai para a aprovação do dono.
  - Antes de delegar ou de assumir o papel de um especialista, rode `python3 harness/estado.py pode-delegar <chave>`. Se der `NÃO`, peça a aprovação do dono para aquele disparo.
  - O briefing começa com `Projeto: <chave>`. Um disparo avulso aprovado pelo dono leva `Aprovação do dono: <palavras dele e quando>`.
  - A aprovação do plano só é registrada depois que o dono aprova: `python3 harness/estado.py aprovar-plano <chave> --fonte "..."`. Plano alterado depois disso exige nova aprovação.
  - No Claude Code, o hook `gate_delegacao.py` aplica a regra.
- **Decisão do dono vira regra ou skill no mesmo turno** (D-025). Use a skill `decisao-do-dono`.

## 9. Economia de tokens (obrigatória)
Estas regras valem para todo agente e para todo disparo de subagente. Cada uma nasce de um sinal medido pelo painel de IA (`apps/painel-ia`, ADR 0002), e a economia que ele mostra é estimativa. Sem medição, o sinal fica `nao-medido`; nunca estime número. O passo a passo está na skill `economia-de-tokens`.

1. **Sessão longa sem compactar (`sessao_longa_sem_compactar`):** sessão parada mais de 4 horas não continua sobre o contexto antigo. Encerre com o resumo estruturado da seção "Retomada de sessão" do `CLAUDE.md` e abra sessão nova. Na orquestração, também reinicie quando o transcript passar de 230 mil tokens, numa pausa entre tarefas e nunca no meio de uma (D-076, decisão do dono).
2. **Mecânico fora do Opus (`modelo_caro_mecanica`):** Opus fica só para decisão. Ajuste de texto, alinhamento entre artefatos e correção que não decide nada vão para Sonnet (D-058) e, se a tarefa for só verificável, para Haiku (seção 6). Todo disparo leva o parâmetro `model` explícito.
3. **Cache frio no meio da sessão (`cache_frio_pausa`):** não deixe pausa acima do TTL do cache (5 minutos em subagente, 1 hora na sessão principal) no meio de uma tarefa. Se a pausa for inevitável, volte com resumo estruturado em vez de reenviar o contexto inteiro reescrito. O cache é automático no Claude Code e no Agent SDK; o que o quebra é mudar o começo da requisição (D-110): troca de modelo ou de velocidade no meio da tarefa, servidor MCP ligado ou removido, plugin com MCP ligado ou desligado, e `/compact` fora de uma pausa entre tarefas. Escolha modelo e esforço no início, e skill com `model:` só com `context: fork`. Especialista com comando que passa de 5 minutos declara `cache_ttl: 1h` no `harness/especialistas.json`. O painel mostra o acerto do cache (`uso.py painel`).
4. **Revisão independente em excesso (`revisao_excessiva`):** antes de chamar o revisor, rode os testes e os linters locais, para que a máquina pegue o que ela já pega. A revisão de código não é por tarefa: ela roda no PR, no CI, com o CodeRabbit como único revisor de código (D-075; seção 8 e skill `executar-tarefas`). O que se evita é gastar revisão com o que um comando barato já reprova.
5. **Injeção repetida de hook ou lembrete (`injecao_hook_repetida`):** hooks do harness injetam só o que mudou, nunca o estado inteiro a cada mensagem, e não imprimem nada quando tudo está em ordem. Não repita no contexto o que já está lá.
6. **Saída grande de ferramenta (`resultado_ferramenta_grande`):** filtre antes de trazer para o contexto (`rtk`, `head`, `grep`, `-C`), leia arquivo grande por trecho (`offset` e `limit`) ou isole a inspeção em subagente descartável.
7. **Arquivo relido (`arquivo_relido`):** não releia arquivo que não mudou. O briefing do subagente leva o trecho exato ou um resumo, não o arquivo inteiro.

O registro de uso (seção 7 do `CLAUDE.md`, `harness/uso/`) continua obrigatório: é ele que mostra se estas regras estão funcionando.

**Painel de economia por peça** (D-114): `python3 harness/economia.py relatorio` (ou `painel`, que gera `docs/uso/economia-harness.html`) mostra, em tokens e em dólares equivalentes de API, quanto cada peça do harness economiza (cache de prompt, modelo por tarefa, cache de testes, rtk) e marca cada número como `medido`, `estimativa` ou `nao-medido`. Peça nova de economia entra no painel com a sua fonte de medição.
