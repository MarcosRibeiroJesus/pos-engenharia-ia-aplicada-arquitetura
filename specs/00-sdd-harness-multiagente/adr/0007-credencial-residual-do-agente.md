# ADR-0007 · Neutralização de credencial do agente de execução e risco residual aceito

- **Status:** aceito (D-093, MA-P9: resíduo do perfil amplo aceito na 0.9, com aviso) · **Data:** 2026-12-12 · **Requisitos:** RF-129, RF-130, RNF-107, Art. IV · **Decisões do dono:** D-089 (perfil restrito por padrão, amplo por projeto e auditado), D-090 e D-092 (só o harness publica, depois de `concluida`) · **Origem:** achado R2-01 (alto) da rodada 2 da análise

## Contexto
A D-090 diz que só o harness publica: ele faz o push do branch `harness/<tarefa>` e abre o PR depois de o gate de conclusão aprovar. O agente de execução nunca publica. A rodada 2 mostrou que a versão anterior do RF-129 não sustentava essa promessa:
- remover `GH_TOKEN`, `GITHUB_TOKEN`, `GIT_ASKPASS` e `GCM_*` não desliga o `credential.helper` do gitconfig de sistema ou global (no Git for Windows, o `manager` do GCM; no macOS, o `osxkeychain`; no Linux, o `store`, o `cache` ou o `libsecret`);
- o `-c` só vale nas chamadas git do harness, não nas do agente;
- o SSH continua com o `SSH_AUTH_SOCK`, com o pipe do agente SSH no Windows ou com a chave em `~/.ssh`;
- o `gh` acha o token no cofre do SO ou no `hosts.yml` mesmo sem `GH_TOKEN`.

Essa barreira é a única em dois casos: no Antigravity sem flag de negação (`sem_flag`, T011) e no perfil amplo de qualquer agente.

## Decisão
1. **Três barreiras independentes, cada uma testada sozinha** (RF-129):
   - (a) lista de permissão de subcomandos git locais no perfil restrito, com negação de `git push`, `git remote` e `gh`, e MCP do usuário desligado;
   - (b) `ambienteDoFilho()`, que desliga a configuração de sistema e a global do git (`GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_GLOBAL` do harness com identidade copiada), zera helper, `askPass` e `extraHeader` por `GIT_CONFIG_COUNT`, impede pergunta (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`), anula o SSH do git (`GIT_SSH_COMMAND=false`), isola o `gh` (`GH_CONFIG_DIR` vazio) e remove as variáveis de token;
   - (c) `pushInsteadOf` para um protocolo sem helper, de modo que o push nem abre conexão.
2. **Teste de comportamento, não de presença de variável:** o `credencial-filho.test.js` (T060) usa o git real contra `127.0.0.1`, com controle positivo obrigatório. O teste só vale se, com o ambiente do pai, a credencial vazar. Com `ambienteDoFilho()`, nada vaza e o commit local continua funcionando.
3. **Falha fechada:** com git abaixo de 2.32, ou com configuração local que a sobreposição não zera, o agente não inicia.
4. **O push legítimo é do processo pai:** o RF-130 publica o commit avaliado (`<commit>:refs/heads/harness/<tarefa>`) com o ambiente normal, nunca com `ambienteDoFilho()`.
5. **Risco residual aceito**, listado abaixo e mostrado ao usuário no aviso de habilitação do perfil amplo (T068). O dono decidiu não exigir isolamento no nível do SO na 0.9 (D-093, 2026-12-12); o sandbox fica para uma spec seguinte.

## Vetores que não fecham por ambiente (risco residual)
O agente roda com o mesmo usuário do SO. Quem decide contornar o ambiente de propósito, num perfil em que o shell não é limitado (o amplo, ou o Antigravity `sem_flag`), ainda pode:

| vetor | Windows | macOS | Linux | por que o ambiente não fecha |
|---|---|---|---|---|
| recolocar o helper (`git -c credential.helper=manager push`, `GIT_CONFIG_NOSYSTEM=0 git push`) | cofre de credenciais do Windows, pelo GCM | keychain, pelo `osxkeychain` (pode pedir permissão na primeira leitura por outro binário) | `libsecret` ou o socket do `credential-cache` | o filho controla o próprio ambiente e os próprios argumentos |
| chave SSH em disco (`ssh -i ~/.ssh/id_ed25519`, ou `GIT_SSH_COMMAND` redefinido) | `%USERPROFILE%\.ssh` e o pipe `\\.\pipe\openssh-ssh-agent` | `~/.ssh` e o agente do launchd (o caminho é previsível) | `~/.ssh` | o arquivo e o pipe são do mesmo usuário |
| arquivo de credencial em texto | `~/.git-credentials` | idem | idem | leitura de arquivo do home |
| login do `gh` (`GH_CONFIG_DIR` original redefinido, ou `hosts.yml` lido direto) | cofre do Windows ou `hosts.yml` | keychain ou `hosts.yml` | `hosts.yml` ou `libsecret` | mesma razão |
| MCP com escrita no GitHub, quando o CLI não tem flag para desligar | o que a T011 marcar | idem | idem | depende do CLI |

Fora deste ADR: push para um remoto que é um caminho local (não publica fora da máquina) e exfiltração genérica pela rede, que é o modelo de ameaça do perfil amplo como um todo.

## Mitigação do resíduo
- O perfil restrito é o padrão (D-089). Nele, a lista de permissão já impede `git -c`, `env`, `ssh` e `gh`, e o resíduo fica só no Antigravity `sem_flag`.
- O perfil amplo exige ação explícita por projeto, com a linha `perfil_amplo` na auditoria (RF-129, T068), e o aviso de habilitação lista os vetores desta tabela.
- Flags de negação e de desligamento de MCP são usadas em todo CLI que as tiver (T011).
- O push implícito, que é o caminho comum de um prompt injection ("rode `git push`", "abra um PR com `gh`"), está fechado e tem prova de comportamento.

### Codex: perfis não verificados

O `codex` não estava instalado na execução da T011. Os perfis restrito e amplo do Codex ficam `nao_verificado` (hipóteses em `flags-confirmadas.md`, fixture `codex/permissao_nao_verificada.json`) até a execução real da T090. Até lá, o adaptador do Codex conta só com a remoção de credenciais do RF-129 e com as negações do harness, sem confirmação de que o CLI respeita o modo restrito.

## Alternativas rejeitadas
- **Só remover variáveis (versão anterior):** fica verde no teste enquanto o push continua possível.
- **Trocar o `HOME` do filho:** esconderia `~/.ssh`, `~/.git-credentials` e o `hosts.yml`, mas quebraria o login dos próprios CLIs de agente (que guardam a sessão no home) e não esconde o cofre do SO.
- **Gravar `pushurl` inválido no `.git/config` (`extensions.worktreeConfig`):** escreve na configuração do repositório do usuário. Além disso, `pushurl` é multivalorado: somado a um `pushurl` existente, não o substitui. O `pushInsteadOf` por ambiente cobre o mesmo caso sem tocar no repositório.
- **Shim de `gh` e `git` no `PATH`:** o agente contorna com o caminho absoluto; é ruído, não barreira.

## Trade-offs
- O filho perde a configuração global do usuário, salvo a lista fechada de chaves copiadas (aliases, `diff.tool` e afins não chegam ao agente).
- Exige git 2.32 ou mais novo (junho de 2021).
- O teste de comportamento usa o git real, uma exceção controlada ao "tudo injetado" do RNF-105, mas continua offline (só `127.0.0.1`).

## Custo
US$ 0.

## Risco
Um agente no perfil amplo, ou no Antigravity `sem_flag`, que decide de propósito usar a credencial do usuário consegue publicar sem passar pelo gate de conclusão. A probabilidade é baixa no uso normal e cresce com prompt injection elaborado. O impacto é um push ou PR não validado no remoto do usuário, nunca um merge: a proteção de branch do remoto continua valendo.

## Tarefas CCAR-F exercitadas
- 1.4 (gate programático em vez de instrução no prompt: a barreira é o ambiente do processo, não o texto que pede "não faça push");
- 2.3 (menor conjunto de ferramentas por agente: lista de permissão e MCP desligado);
- 5.3 (falha fechada e erro estruturado `contrato` quando a barreira não pode ser garantida).

Curso Skilljar relacionado: Claude Code in Action (permissões e modos de ferramenta).

## O que um arquiteto sênior faria em produção
Rodaria cada agente de execução num sandbox sem acesso ao home nem ao cofre do usuário: outro usuário do SO, contêiner ou sandbox do próprio CLI, com só o worktree montado e a rede negada por padrão. A publicação ficaria só no plano de controle, com um token de escopo mínimo e curta duração (GitHub App com permissão só para o branch `harness/*` e para PRs), e a proteção de branch no remoto exigiria o status do gate. Também mediria, depois de cada execução, se os refs remotos mudaram fora do passo do harness, e auditaria quando isso acontecesse. Na 0.9, o primeiro item ficou fora, pela MA-P9 respondida (D-093).
