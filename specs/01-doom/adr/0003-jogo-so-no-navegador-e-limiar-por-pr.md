# ADR-0003: Jogo só no navegador e limiar como configuração versionada

- **Status:** proposto (vai com o plano)
- **Data:** 2026-12-12 · **Autor:** arquiteto-aws (Claude Opus 5.5)

## Contexto
O dono decidiu que o jogo roda só do repositório ou do GitHub Pages, sem hospedagem AWS (D-098, P6). O limiar aprovado na AWS precisa chegar ao jogo, e o navegador não tem credencial.

## Decisão
- O limiar vigente fica no SSM `SecureString` `/01-doom/limiar/vigente` (fonte da verdade, com histórico de versões).
- `doom-cli exportar-limiar` escreve `config/limiar.json` (`valor`, `proposta_id`, `versao_parametro`, `aprovado_em`) e acrescenta a linha em `config/aprovacoes.jsonl`; um PR humano publica.
- O CI confere que o `proposta_id` do arquivo existe no registro de aprovações; a CLI confere, ao exportar, que o valor é igual ao vigente.
- O jogo lê o arquivo no início da partida; a partida em andamento não muda de limiar.
- A página só carrega ativos da mesma origem, com CSP `script-src 'self'`.

## Alternativas rejeitadas
- **Endpoint público só para ler o limiar:** superfície e custo por anônimo para ler um número (D-099).
- **S3 + CloudFront para servir `config/`:** descartado pelo dono (D-098).
- **O jogo lê da AWS com credencial de convidado:** credencial no cliente.

## Trade-offs
O limiar aprovado leva o tempo de um PR para chegar ao jogo publicado. Ganha-se rastro (commit, PR, proposta) e nenhuma infraestrutura para servir configuração.

## Custo
Zero na AWS.

## Risco
Arquivo editado à mão no PR. Mitigado pelo teste do CI (proposta existente) e pela revisão humana do PR.

## Tarefas da prova exercitadas
1.4 (handoff para humano antes de a mudança valer), 5.6 (proveniência do valor em uso).

## Curso Skilljar relacionado
*Claude Code in Action* (configuração como código no repositório).

## O que um arquiteto sênior faria em produção
Feature flag gerenciada (por exemplo AppConfig) com implantação gradual e rollback, alimentada pelo mesmo fluxo de aprovação.
