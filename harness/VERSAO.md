# Versão do harness

**Versão atual: 0.8.1** (pré-estável; o pacote 0.8.0 foi publicado no `npmjs.com` como `@marcosribeirojesus/sdd-harness` por decisão do dono na D-080, atualizando a D-027).

## Critérios para a 1.0 (estável e testada)
| # | Critério | Como se prova | Situação |
|---|---|---|---|
| 1 | Fluxo SDD completo em uso real | 1 arquitetura e 1 IA aplicada indo de `especificar` a `publicar` | pendente |
| 2 | Gates estáveis | 3 PRs seguidos de projeto sem correção manual no harness | pendente |
| 3 | Troca de agente exercitada | uma tarefa iniciada no Claude Code e terminada no Antigravity ou no Copilot, registrada em `harness/progresso.md` | pendente |
| 4 | Ciclo de demonstração exercitado | apply → aviso → destroy automático → verificação sem sobras, no Floci e numa conta real | pendente |
| 5 | Caminho padrão exercitado | um projeto novo criado por `harness/novo_projeto.py` chegando a `implementar` | em andamento (`00-plataforma-agentes`) |
| 6 | Núcleo separado da pós | lista dos arquivos do núcleo sem nenhuma referência à pós; o resto é configuração do projeto | atendido (`packages/sdd-harness` verificado por `test_pacote_npm.py`, D-080) |
| 7 | Testes | todo comando dos scripts do harness com teste; estado compartilhado testado em repositório temporário | em andamento (suíte Python + Node em `harness/testes` e `packages/sdd-harness`) |
| 8 | Documentação | README do harness com instalação em no máximo 5 passos | atendido (`packages/sdd-harness/README.md`, 5 passos) |

## Histórico
- **0.8.1:**
  - menu de configuração (`harness/configuracao.py`, D-116): modo de execução `assistido` ou `nao-assistido` (padrão, mantém D-047 e D-100) e liga/desliga de cada hook do `.claude/settings.json`. Camadas: padrão do código, `harness/configuracao.json` (versionado), `harness/configuracao.local.json` (gitignorado) e `HARNESS_MODO`. No modo assistido, `gate_execucao` pede permissão (`ask`) antes de `git commit`, `git push` e `gh pr create`, `gate_delegacao` antes de cada subagente, e a skill `executar-tarefas` pausa entre tarefas; o que é proibido continua negado. `gate_sdd` e `gate_execucao` são travados (constituição); arquivo quebrado não desliga nada. Testes em `harness/testes/test_configuracao.py`, inclusive os hooks rodando contra uma configuração temporária, e um teste que reprova hook novo no settings sem entrada no menu.
  - integração com os PRs #78 a #90: `gate_pr_aberto` (D-101) entra no menu; `config_harness.py` lê e escreve UTF-8 (#78); a pausa do modo assistido passa pelo `gate_pergunta` da D-100 só com `pausar_entre_tarefas` ligado.
  - critérios afetados: 2 (gates estáveis: os gates passam a ter liga/desliga, com os da constituição travados) e 7 (testes).
- **0.8.0:**
  - pacote npm público unificado `@marcosribeirojesus/sdd-harness` (`packages/sdd-harness/`, binário `sdd-harness`, D-080 atualizando a D-027): reúne o núcleo genérico SDD, `painel-ia` e `harness-ui` sem referências específicas da pós;
  - conexão GitHub na interface web (`gh` CLI, OAuth Device Flow e Token local `0600`) com seleção e clonagem segura de múltiplos repositórios (`http.extraheader` sem token em `.git/config`) e persistência dos repositórios escolhidos em `~/.sdd-harness/config.json`;
  - modelo de workflow Trusted Publishing OIDC (`harness/modelos/publish-npm.yml`) com `--provenance --access public`;
  - critérios afetados: 6 (núcleo genérico separado da pós, validado por teste) e 8 (README com instalação em 5 passos).
- **0.7.4:**
  - PR ao concluir (D-101): hook `Stop` `.claude/hooks/gate_pr_aberto.py` bloqueia o fim da resposta quando o plano do projeto está 100% `[x]` (exceto `[DONO]`) sem PR aberto ou com commits sem push; fora de projeto, quando há commits sem push ou sem PR e o último não é `wip` (`gh` ausente ou com falha só cobre o caso de push). Nunca trava a sessão (erro sai sem bloquear; `stop_hook_active` evita laço). Regra em `CLAUDE.md` e `AGENTS.md` §4. Testes em `.claude/hooks/test_gate_pr_aberto.py`. Critério 2 (gates estáveis) afetado: regra de entrega que era convenção virou gate programático.
- **0.7.3:**
  - D-100 (seguir sem pedir licença): o `gate_pergunta.py` nega a pergunta que só pede permissão para continuar (enunciado ou opções só sim/não/continuar/parar), com motivo citando a D-100; decisão real com tradeoff continua passando. Regra no `CLAUDE.md`, no `AGENTS.md` e na skill `executar-tarefas` (e cópia em `.agents/skills/`). Testes em `harness/testes/test_regras_do_dono.py`.
  - critério afetado: 2 (gates estáveis: regra de conversa que era só convenção virou gate programático).
- **0.7.2:** a auditoria falha se não conseguir ler `DECISOES.md` no ramo obtido; a skill `decisao-do-dono` explica como consultar o índice em branches defasados. Critérios afetados: 2 (gates estáveis) e 7 (teste da auditoria com memória incompleta).
- **0.7.1:**
  - compactação de `DECISOES.md` e teto de 8 KB (`MAX_BYTES_DECISOES = 8192`) em `harness/memoria.py auditar` (D-079): `DECISOES.md` mantém por extenso só `## Projetos`, `## Pendências` e o delta de decisões ainda não absorvidas nos manuais do `main`; decisões já incorporadas em `CLAUDE.md`, `AGENTS.md`, skills, hooks ou `harness/estado.json` ficam num índice compacto de 1 linha. Regra documentada em `CLAUDE.md` e na skill `decisao-do-dono`, com testes em `test_memoria.py` e `test_regras_do_dono.py`.
  - critérios afetados: 2 (gates estáveis: o CI de pull requests executa a auditoria do teto; gravações diretas da memória não passam por esse gate) e 7 (testes de auditoria em repositório temporário).
- **0.7.0:**
  - destroy automático padrão de 6 h após a subida (decisão do dono); o teto de 24 h (D-024) continua valendo para `estender` e para o máximo do apply. `harness/infra.py` e o modelo `harness/modelos/apply.yml` mudam. O workflow real `.github/workflows/*-apply.yml` ainda tem 24 e precisa ser ajustado por revisão humana (as regras proíbem agentes de alterar `.github/workflows/`).
  - hook de 230 mil tokens (D-076) passa a salvar o estado da sessão em `harness/handoff/<sessao>.json` (gitignorado) e a pedir ao dono que decida fechar ou continuar. A memória compartilhada não é escrita pelo hook: só a orquestração grava nela.
  - critérios afetados: 4 (ciclo de demonstração: o prazo padrão muda) e 7 (testes do hook e do prazo).
- **0.6.2:**
  - registro de uso em todo commit (D-074): o `.githooks/pre-commit` inclui sozinho os arquivos novos ou modificados de `harness/uso/` (de qualquer sessão) em todo commit criado por `git commit` (inclusive no fim de merge, cherry-pick e revert com conflito, com `--continue`), só com git e bash, sem nunca bloquear; nos commits que o git cria sem passar por `git commit` (merge, rebase, cherry-pick e revert sem conflito; `git am`; `git pull`), em `git rebase --continue` e com `--no-verify`, o hook não roda e o registro entra no próximo commit; pula em silêncio no commit com caminhos explícitos (índice temporário) e não propaga registro apagado do disco. Testes em `harness/testes/test_uso_em_todo_commit.py`, em repositório temporário, inclusive merge automático, `merge --continue`, `cherry-pick --continue`, `rebase --continue`, commit só com o registro e o `estado.py` real liberando `harness/uso/`.
  - `.gitattributes` com `eol=lf` para `.githooks/*` e `*.sh`: com CRLF no Windows o pre-commit travaria todo commit. Teste em `harness/testes/test_atributos_de_fim_de_linha.py`. Critério 2 (gates estáveis) afetado: a regra que era só convenção no `CLAUDE.md` virou gate programático, e o gate SDD do mesmo hook segue coberto.
  - rtk em todas as sessões por um wrapper que não amplia permissões e headroom só local, com telemetria desligada (D-067, ADR 0004).
- **0.6.1:**
  - gate no CI para branch sem o harness atual da base (`branch_defasado.py`), depois do PR #8, que saiu de um main anterior ao harness e passou por fora dos gates locais. Critério 2 (gates estáveis) afetado: o gate que dependia só do hook local agora também vale no CI.
- **0.5.1:**
  - padrão de tags (D-031);
  - trava de branch mergeado (D-032);
  - correções da esteira nos workflows (ADR 0002 e 0003);
  - actions com um único SHA em workflows e modelos, com teste.
- **0.5.0:**
  - caminho padrão (`novo_projeto.py`);
  - plataforma de agentes compartilhada como projeto SDD;
  - decisões D-027 a D-030 aplicadas.
- **0.4.0:**
  - 18 especialistas por tarefa fim;
  - 14 skills próprias e as skills de mercado como plugins;
  - D-025 com auditoria no CI.
- **0.3.0:**
  - teto de um dia;
  - limite mensal da conta;
  - destroy obrigatório e automático em até 24 h (D-021, D-022, D-024).
- **0.2.0:**
  - troca de agentes (Claude Code, Antigravity, Copilot);
  - memória para qualquer agente;
  - gates no git e no CI.
- **0.1.0:**
  - constituição e SDD obrigatório;
  - estado em arquivos;
  - ritual `retomar` e uso de tokens.
