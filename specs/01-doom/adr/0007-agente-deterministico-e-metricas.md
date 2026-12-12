# ADR-0007: Agente determinístico, lockstep, N, meta e latência

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
O agente deve zerar uma fase sem intervenção humana (RF-017, RF-018), com duas fontes declaradas: pixels e estado do motor (RF-019, P7). A aula não ensina RL (fora de escopo). H1b pede N e meta; RNF-006 pede o alvo de latência.

## Decisão
- **Agente em código:** mira e disparo pelo detector; navegação por grafo de setores lido do WAD e A* até a saída, com subobjetivos para chaves e portas. Cada ação registra o quadro, a decisão e a fonte.
- **Rótulos do motor só na telemetria:** a interface de entrada do agente não tem o campo; um teste prova (UT-A02).
- **Modo lockstep para medir:** o motor só avança o próximo bloco de 4 tics depois da decisão. A medição fica independente da velocidade da máquina e repetível com a mesma semente. A demonstração usa tempo real.
- **Fase:** Freedoom Phase 1, E1M1, dificuldade 3.
- **H1b:** N = 10 execuções com a mesma semente; meta ≥ 80%; limite de 10 min de jogo por execução; reporta taxa e tempo até a saída (p50 e p95). Roda num workflow manual, sem AWS.
- **RNF-006:** latência da captura ao centro, p50 ≤ 100 ms e p95 ≤ 200 ms, WebGL, na máquina de referência do dono; reportada sempre, gate só na máquina de referência.

## Alternativas rejeitadas
- **Agente com os rótulos do motor:** zeraria a fase sem o detector, e o tema da unidade some.
- **RL ou neuroevolução:** fora da aula (D-059).
- **Medir em tempo real no CI:** Chromium headless sem GPU deixa a inferência lenta e a medição sem sentido.

## Trade-offs
Lockstep mede a lógica, não o desempenho em tempo real; por isso a latência é medida à parte.

## Custo
Zero na AWS (Actions e máquina local).

## Risco
Meta de 80% não atingida com navegação completa (R2). O relatório mostra a taxa medida e a causa; mudar a meta é decisão do dono.

## Tarefas da prova exercitadas
Fora do escopo direto da prova (o agente não usa Claude); apoia 5.5 ao produzir o gabarito e as métricas que a calibração usa.

## Curso Skilljar relacionado
Nenhum diretamente; *AI Fluency* para a discussão de quando não usar LLM.

## O que um arquiteto sênior faria em produção
Separaria benchmark determinístico (regressão de lógica) de teste de carga em hardware representativo, com metas por percentil versionadas e alarme de regressão no CI.
