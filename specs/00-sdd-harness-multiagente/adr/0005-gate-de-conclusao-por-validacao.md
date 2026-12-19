# ADR-0005 · Gate de conclusão por validação determinística e revisão independente

- **Status:** proposto · **Data:** 2026-12-11 · **Requisitos:** H3.d, H3.f, H5.e, H5.f, RF-115, RF-124..126 · **Decisões do dono:** D-087 (só o Claude Code é principal), D-088

## Contexto
O pedido do dono: nenhuma tarefa é concluída sem a validação do modelo principal contra critérios e testes. Agentes de execução podem tentar concluir sozinhos (editando o arquivo ou pelo CLI). Os comandos de teste podem vir de tarefas propostas pelo próprio modelo, o que torna a execução deles uma fronteira de segurança.

## Decisão
1. **Transições por código:** `tarefas.js` aplica a tabela de estados da spec; qualquer outra transição é recusada (`transicao_invalida`). O status só muda pela API ou pelo CLI do pacote (RF-126).
2. **Papel por caminho de código, não por identidade declarada:** o CLI não autentica quem o chama (a variável `SDD_HARNESS_AGENTE` que o executor define é informativa). Por isso, o CLI expõe só ações de agente (`enviar-validacao`, `bloquear`) e `validar`, que dispara o gate completo. **`concluida` só é gravada dentro do `gate-conclusao.js`**, com `validador` igual ao par `principal` da configuração vigente.
3. **Ordem do gate:**
   1. comitar o worktree (se houver mudança) e fixar o commit avaliado;
   2. rodar cada comando de `testes` (ou `testes_padrao`) por `execFile` no worktree, sem shell, com timeout, guardando código e resumo da saída; qualquer código ≠ 0 → `reprovada`, **sem chamar o modelo**;
   3. só então, sessão nova do principal (ADR-0001) avalia cada critério com esquema `{ criterios: [{ id, atendido, evidencia }] }`, até 2 retentativas guiadas pelo erro;
   4. todos `atendido: true` com `evidencia` não vazia → grava `validacao` e passa a `concluida`; senão `reprovada` com o motivo por critério.
4. **Comandos de teste confirmados:** o gate só executa comandos presentes em `testes_padrao` ou em `testes_permitidos` (novo campo opcional do `config.json`, editado só pelo usuário). Comando novo proposto pelo modelo deixa a tarefa com aviso "teste não confirmado" até o usuário confirmar na tela. Comandos são tokenizados (aspas simples e duplas) e operadores de shell (`&&`, `|`, `;`, `>`, `` ` ``, `$(`) são recusados.
5. **Gate de início (RF-115):** `pendente → em_andamento` exige `aprovacao.json` com SHA-256 iguais aos de `plan/spec.md` e `plan/plan.md` atuais e `responsavel` definido. Plano alterado depois da aprovação invalida a aprovação (H3.f).
6. **Autocorreção (RF-125):** a cada leitura, `concluida` sem `validacao` que satisfaça o item 3 volta a `em_validacao`, com evento `conclusao_invalida` na auditoria.
7. **Edição no worktree:** alterações do agente em `.harness/tasks/`, `.harness/auditoria/`, `.harness/plan/aprovacao.json` e `.harness/config.json` são descartadas antes do commit e auditadas (ADR-0006).

## Alternativas rejeitadas
- **Instrução no `AGENTS.md` como única garantia:** o agente pode ignorar; vira só orientação.
- **O modelo roda os testes e informa o resultado:** o modelo pode declarar verde o que falhou; o harness lê o código de saída.
- **Validação pela mesma sessão que conversou ou pelo agente que executou:** viés de autoaprovação.
- **Executar qualquer comando de teste da tarefa:** abre execução arbitrária a partir de prompt injection no repositório.
- **`shell: true` para permitir pipelines nos testes:** mesmo problema; o usuário divide em comandos ou usa um script do projeto.

## Trade-offs
- Confirmar comandos novos adiciona um clique, em troca de fechar a execução arbitrária.
- Sessão nova por validação custa mais contexto que reaproveitar a conversa.
- Tarefa sem nenhum teste não pode ser concluída (regra da spec): força critérios verificáveis.

## Custo
US$ 0 de API; até 3 chamadas do motor por validação, zero quando um teste falha.

## Risco
Cota do principal esgotada deixa tarefas em `em_validacao` (D-087) → aviso com horário de retorno; nenhuma conclusão sem principal.

## Tarefas CCAR-F exercitadas
1.4 (gates programáticos e handoff para humano), 4.1 (critérios explícitos e verificáveis), 4.4 (validação e retentativa), 4.6 (revisão por instância independente), 5.5 (verificação determinística antes do julgamento do modelo). Curso Skilljar relacionado: Claude Code in Action; Building with the Claude API.

## O que um arquiteto sênior faria em produção
Rodaria os testes do gate em sandbox isolado (contêiner sem rede e sem credenciais), exigiria commit assinado no ponto avaliado, calibraria o validador com um conjunto de tarefas rotuladas (taxa de aprovação indevida e de reprovação indevida) e manteria revisão humana amostral das conclusões.
