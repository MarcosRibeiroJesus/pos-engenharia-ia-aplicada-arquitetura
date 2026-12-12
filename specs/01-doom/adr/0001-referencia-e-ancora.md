# ADR-0001: Referência da aula e âncora da parte AWS

- **Status:** proposto (vai com o plano); âncora da parte AWS **pendente** (D01-P12)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
O `01-doom` é o projeto de IA aplicada da D01 (Fundamentos de IA e LLMs). A D-074 exige fidelidade total à aula, e a regra da âncora exige que a arquitetura AWS parta de uma arquitetura publicada pela AWS, escolhida pelo dono depois de a página ter sido aberta e conferida. Aqui a AWS é pequena: só a parte com Claude (calibração com gate humano e relatório), consumindo a `00-plataforma-agentes` (D-098, D-099).

## Decisão
- **Referência do projeto:** a unidade 04 da disciplina, pelo resumo próprio em `modulos/01-fundamentos-ia-llms/OPCOES.md` (detector YOLO pronto em TF.js, Web Worker, filtro de confiança, centro da caixa movendo a mira). A tabela "Fidelidade à aula" do plano mostra o que segue e o que é acréscimo.
- **Acréscimos declarados:** Doom com Freedoom e rótulos do motor (D-059); calibração do limiar com gate humano (04-C); navegação pelo estado do motor (D-098, P7).
- **Âncora da parte AWS:** pendente. Candidatas (nenhuma aberta nesta sessão; vistas só em resultado de busca, o que a regra não aceita):
  - [Integrating AWS Step Functions callbacks and external systems](https://aws.amazon.com/blogs/compute/integrating-aws-step-functions-callbacks-and-external-systems) (AWS Compute Blog): o padrão de task token guardado no DynamoDB e devolvido por `SendTaskSuccess`, que o plano usa;
  - "Human-in-the-loop constructs for agentic workflows in healthcare and life sciences" (AWS ML Blog), citado no `OPCOES.md` com data a confirmar;
  - a âncora da `00-plataforma-agentes` (modelo federado no AgentCore).

## Alternativas rejeitadas
- **Tratar o projeto de IA aplicada como isento da âncora:** a regra não tem exceção escrita; a escolha é do dono.
- **Montar a arquitetura de trechos de várias fontes sem âncora principal:** a regra proíbe.

## Trade-offs
Uma âncora pequena (callbacks do Step Functions) descreve exatamente o padrão usado, mas não fala de LLM; a âncora de human-in-the-loop fala de agentes, mas de outro domínio.

## Custo
Nenhum.

## Risco
Post e ADR final ficam como "âncora pendente" até a resposta.

## Tarefas da prova exercitadas
1.4 (gate programático e handoff para humano), 4.3 (saída via `tool_use`), 4.4 (validação e retentativa), 5.5 (calibração contra decisão humana), 5.6 (proveniência e incerteza).

## Curso Skilljar relacionado
*Building with the Claude API*; *Claude with Amazon Bedrock*.

## O que um arquiteto sênior faria em produção
Partiria de uma referência publicada para o padrão de aprovação humana, registraria o desvio de cada componente em relação a ela e manteria esse registro junto do código, revisado a cada mudança.
