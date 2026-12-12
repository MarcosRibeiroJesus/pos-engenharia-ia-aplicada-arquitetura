# ADR-0001 · Motor do chat headless atrás de interface

- **Status:** proposto (fase planejar) · **Data:** 2026-12-11 · **Requisitos:** RF-110, RF-111, RF-114, RF-117, RF-122, RF-123, RNF-105, RNF-107 · **Decisões do dono:** D-081 (chat por `claude -p --resume`, sem chave de API), D-087 (só o Claude Code é principal)

## Contexto
A sessão principal conversa, entrevista (grill), gera spec e plano, revisa, quebra em tarefas e valida. D-081 fixou o meio: o CLI do Claude Code em modo headless, com o login que já existe na máquina. Falta decidir como encapsular, como garantir a ausência de chave de API, que ferramentas o principal pode usar e como isolar revisão e validação da conversa.

## Decisão
1. **Interface única** `enviar({ sessionId?, mensagem, esquema? }) → { sessionId, texto, estruturado?, erro? }`, com duas implementações: `motor-cli.js` (real) e `motor-gravado.js` (testes e telas offline).
2. **Implementação real:** `spawn` sem shell de `claude -p <mensagem> --output-format json`, `--resume <session_id>` a partir do segundo envio, `--json-schema <esquema>` quando há esquema. A mensagem vai por stdin quando passar de um limite de argumento do sistema operacional (o Windows limita a linha de comando).
3. **Ambiente filtrado:** o processo filho recebe o ambiente do pai **sem** `ANTHROPIC_API_KEY` (e sem `ANTHROPIC_AUTH_TOKEN`), para o CLI usar o login e nunca cobrança por API, mesmo se o usuário tiver a variável no shell. O login por token OAuth da base continua passando.
4. **Principal só leitura:** o motor passa as ferramentas permitidas como leitura do repositório e nega edição, shell e rede (flags exatas confirmadas na F1, NÃO VERIFICADAS hoje). Quem grava em `.harness/` é o harness, a partir da saída estruturada validada.
5. **Fila serial por projeto:** um envio por vez por `session_id`, para dois `--resume` concorrentes não corromperem a conversa.
6. **Sessões separadas por papel:** a conversa do usuário usa a sessão guardada em `sessao.json`; **revisão do plano e validação de tarefa abrem sessão nova** a cada chamada, com contexto explícito (artefatos, critérios, resultado dos testes, diff), sem herdar a conversa que gerou o artefato.
7. **Saída estruturada com retentativa guiada pelo erro:** o resultado (`structured_output`) passa pelo validador do contrato; se falhar, até 2 novas tentativas com os erros de validação no prompt; depois, `erro: { codigo: "saida_invalida" }` e o fluxo segue a regra do requisito (RF-114 permite aprovar com `revisao: "falhou"`).
8. **Sessão perdida:** se o `session_id` devolvido diferir do enviado, o motor grava o novo, emite aviso e registra; não esconde o recomeço.

## Alternativas rejeitadas
- **SDK ou API direta da Anthropic:** exige chave de API e cobrança por uso; contraria D-081.
- **Agent SDK em processo:** mais controle, mas acopla o pacote a uma biblioteca e à mesma questão de credencial; a interface permite trocar depois.
- **Uma só sessão para tudo (chat, revisão e validação):** mais barato em contexto, mas o revisor herda o raciocínio de quem escreveu e tende a aprovar o próprio trabalho.
- **Principal com ferramentas de escrita:** mais autonomia, mas soma conteúdo não confiável (o repositório), dado privado e efeito colateral no mesmo agente; o harness gravar a partir de esquema é auditável.
- **Ler texto livre e extrair com regex:** frágil; a saída estruturada valida por esquema.

## Trade-offs
- Cada chamada é um processo novo (latência de partida do CLI) em troca de isolamento e de não manter processo vivo.
- Sessão nova na validação gasta mais tokens de contexto que um `--resume`, em troca de independência do revisor.
- Dependência das flags do CLI: mitigada pela interface e pelo teste de contrato com executável falso.

## Custo
US$ 0 de API. Consome o limite de uso do plano do usuário: no máximo 3 chamadas por operação estruturada (1 + 2 retentativas).

## Risco
- Mudança de flags ou do formato JSON do CLI quebra o motor → teste de contrato do motor e versão do CLI registrada.
- Combinação `--resume` + `--json-schema` não confirmada → F1 grava as duas; se não funcionar junto, o grill usa sessão nova com o histórico do `grill.md` no prompt.

## Tarefas CCAR-F exercitadas
1.7 (sessões e `--resume`), 3.6 (Claude Code com `-p` e `--json-schema`), 4.3 (saída estruturada), 4.4 (validação e retentativa guiada pelo erro), 4.6 (revisão por instância independente), 5.3 (propagação de erro sem esconder recomeço). Curso Skilljar relacionado: Claude Code in Action; Building with the Claude API (saída estruturada).

## O que um arquiteto sênior faria em produção
Manteria a interface e acrescentaria uma implementação por Agent SDK ou API com credencial gerenciada para ambientes de servidor, telemetria por chamada (duração, retentativas, motivo de falha), orçamento de chamadas por projeto e um conjunto de avaliações gravadas do grill, da revisão e da validação rodando no CI a cada mudança de prompt.
