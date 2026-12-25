---
name: executar-tarefas
description: "Executor autônomo de um projeto na fase implementar (D-047). Use quando o dono pedir para executar as tarefas: pega a próxima tarefa do tasks.md, delega ao especialista, verifica com os testes locais, comita e segue até fechar a fase com PR, com a revisão de código feita pelo CI (CodeRabbit, D-075), interrompendo o dono só nos critérios de escalonamento."
---

# Executar as tarefas até o PR (D-047)

Você é o coordenador desta execução. **Não escreve o código da tarefa:** delega ao especialista (padrão orquestrador-trabalhador, D-045). A revisão de código não roda por tarefa: ela roda no PR, no CI (D-075). O estado fica em arquivos (`tasks.md`, `harness/progresso.md`, commits e o manifesto `harness/manifestos/<chave>.json`, D-117), e não na conversa.

## Antes de começar
1. Rode a skill `retomar` (init, memória, estado e testes verdes).
2. `python3 harness/estado.py pode-delegar <chave>` precisa dar `ok`. Se der `NÃO`, pare e escale (critério 2).
3. Confira se o branch é o de implementação do projeto e se o PR anterior já foi mergeado. Branch já mergeado não recebe commit novo (D-032).
4. **Retome pelo manifesto** (D-117): `python3 harness/manifesto.py retomar <chave>`. Ele confere o manifesto contra o git e o `tasks.md` e diz o que falta. Depois de uma queda (processo morto, limite de uso, container reciclado), siga só a lista `a fazer` (ela já deixa de fora `[DONO]` e `[BLOQUEADO: ...]`; confira as dependências de cada uma): tarefa concluída não volta a ser delegada; tarefa interrompida volta com o ponto em que parou. Se a suíte estiver vermelha só pelo teste da tarefa interrompida, e isso corresponde ao pendente registrado, retome a tarefa a partir dele; nunca conclua com teste vermelho. Rodar de novo não muda nada (retomada idempotente).

## O ciclo de cada tarefa
Repita até a fase atual do `tasks.md` terminar:

1. **Escolha:** a primeira tarefa sem `[x]` cujas dependências estejam feitas. Pule tarefas `[DONO]` e `[BLOQUEADO: ...]`; elas entram no relatório.
2. **Delegue ao especialista da tarefa,** o que está entre colchetes no `tasks.md`. Se a tarefa for só mecânica (texto, renomeação ou alinhamento, sem decisão), dispare com `model: sonnet` (D-058).
   - Antes do disparo: `python3 harness/manifesto.py iniciar <chave> <Txxx> --especialista <nome>` (recusa tarefa já concluída).
   - O briefing começa com `Projeto: <chave>` e `Tarefa: <Txxx>` e traz:
     - o bloco de `python3 harness/manifesto.py contexto <chave> --tarefa <Txxx>`, gerado na hora (D-117). O especialista não herda o histórico desta conversa: o bloco diz o que já foi feito, os fatos das tarefas anteriores e, numa nova tentativa, onde a anterior parou. O hook `gate_manifesto.py` nega o disparo sem o bloco atual desta tarefa (linhas `Manifesto:` e `Manifesto-tarefa:`);
     - o texto inteiro da tarefa: teste vermelho, arquivos, aceite e dependências;
     - o requisito citado;
     - as restrições de custo e segurança.
   
   Peça: teste vermelho primeiro, implementação mínima, suíte do projeto verde, **sem commit**. No relatório final, peça também os arquivos tocados, os fatos que as próximas tarefas precisam saber e, se não terminou, o que falta.
   - **Voltou sem terminar** (ou tarefa longa no meio do caminho): grave o ponto de parada com `python3 harness/manifesto.py progresso <chave> <Txxx> --pendente "..." --arquivo ... --fato ...`, comite só o manifesto (`chore(manifesto): <chave> <Txxx> checkpoint`) e volte ao início deste passo, com o bloco novo. Não siga para os passos 3 e 5 com pendência: o `concluir` recusa tarefa com trabalho pendente. Tentativa que falhou: `manifesto.py falhar ... --erro "..." --pendente "..."` (`--bloquear` no critério 3).
   - **Voltou com tudo feito:** grave o relato antes do commit, com `python3 harness/manifesto.py entregar <chave> <Txxx> --resumo "..." --arquivo ... --fato ...`, para ele entrar no commit da tarefa.
   - Escreva no manifesto com palavras próprias e sem dado confidencial: ele é versionado num repositório público, e o filtro só recusa formatos conhecidos de credencial.
3. **Verificação local:** rode a suíte do projeto e os testes do harness. Não dispare revisor por tarefa. A máquina pega antes o que um teste ou linter já reprova (AGENTS.md, seção 9, regra 4).
4. **Achados do CI:** quando o PR receber achados (CodeRabbit, segurança ou FinOps), reabra a tarefa no manifesto com `python3 harness/manifesto.py reabrir <chave> <Txxx> --motivo "<achado>"`, rode `iniciar` e devolva-a ao mesmo especialista com o bloco de `contexto` (ele traz o commit anterior e o achado, para corrigir sem refazer a entrega). Corrija, rode a suíte de novo e siga os passos 2 e 5 (`entregar`, commit `fix(<chave>): T0xx ...`, `concluir`). São no máximo **2 rodadas de correção**. Na terceira rodada sem resolver, desfaça as mudanças da tarefa (`git restore` e `git clean` só nos arquivos dela) e marque a tarefa `[BLOQUEADO: revisão]` com o motivo. Isso é o critério 3 de escalonamento. Siga com a próxima tarefa que não dependa dela.
5. **Se a suíte estiver verde:**
   - marque `[x]` no `tasks.md`;
   - faça **um commit por tarefa**, com o código, o `tasks.md` e o manifesto (`harness/manifestos/<chave>.json`, com o relato do `entregar`): `feat(<chave>): T0xx <resumo>`, com a linha `Verificado-por: testes locais (revisão de código no PR, CI)` no corpo. A chave e o id no assunto são o que o `retomar` usa para reconhecer a entrega.
   - registre o sha: `python3 harness/manifesto.py concluir <chave> <Txxx> --commit <sha>` e comite só o manifesto (`chore(manifesto): <chave> <Txxx> concluída`). Se a queda vier entre os dois commits, o `retomar` reconhece a entrega e conserva o relato.
   - Não comite tarefa com teste vermelho ou reprovada pelo CI.
6. Acrescente uma linha em `harness/progresso.md`.

## Ao fechar a fase
0. Comite o registro de uso da sessão (`harness/uso/<sessao>.json`, que o hook grava somando os subagentes). Quando houver só o total informado por um subagente, lance com `python3 scripts/uso/uso.py manual --fonte medido-total --total N` (D-058).
1. Faça push do branch, sem `--force` e nunca no `main`.
2. Abra o PR para o `main`, ou atualize o que foi aberto nesta execução. O corpo traz:
   - as tarefas feitas, cada uma com o veredito da revisão;
   - os testes rodados;
   - a seção `## Bloqueios`, com as tarefas puladas e o motivo;
   - a seção `## Perguntas ao dono`, só como registro (D-041).
3. **Pare.** A próxima fase começa numa execução nova, depois que o dono mergear. O merge é dele (D-032).
4. Avise o dono (veja "Como avisar").

## Quando interromper o dono (e só nesses casos)
1. A próxima tarefa é `[DONO]`, ou exige ação dele: apply numa conta real, secret, merge, publicação. Siga com as outras tarefas independentes e avise.
2. A tarefa exige mudar o `plan.md`, a spec ou o escopo, ou o `pode-delegar` deu `NÃO`. Não mude nada e avise.
3. A tarefa reprovou na revisão depois de 2 rodadas de correção, ou os testes não ficam verdes depois de 2 tentativas.
4. Ação irreversível que não está no plano.

Fora desses casos, não pergunte: decida pelas regras do repositório e registre o porquê no commit.

## Como avisar
Leve o contexto pronto para o dono decidir sem abrir a sessão:
- o que travou;
- a tarefa e o arquivo;
- o que foi tentado;
- as opções, com o tradeoff de cada uma;
- a sua recomendação.

Os canais, nesta ordem:
- **Monday,** se a ferramenta do Monday existir na sessão: um card no board "Pós · Aprovações e intervenções" (18440662435).
- **Notificação,** se a sessão tiver ferramenta de notificação (por exemplo `PushNotification`): uma mensagem curta.
- **Sempre:** a seção `## Bloqueios` do PR e uma linha `BLOQUEADO` em `harness/progresso.md`.

Na conversa, a pergunta ao dono segue a D-041: múltipla escolha, com a boa prática e o tradeoff de cada opção.

## Nunca
- Implementar a tarefa você mesmo, ou deixar o especialista revisar o próprio trabalho.
- Delegar sem o bloco atual do manifesto no briefing, ou delegar de novo uma tarefa concluída sem `reabrir` com o motivo (D-117).
- Comitar uma tarefa reprovada ou com teste vermelho.
- Push com `--force`, push no `main`, merge de PR, apply ou destroy fora do Floci. Há três travas para isso:
  - o hook `gate_execucao.py`, que analisa o comando com shlex;
  - o `.githooks/pre-push` (`harness/push_seguro.py`), que recusa main, força e apagar branch, qualquer que seja o caminho do comando;
  - a proteção do `main` no GitHub.
- Código inline em interpretador (`python -c`, `bash -c`): use scripts versionados.
