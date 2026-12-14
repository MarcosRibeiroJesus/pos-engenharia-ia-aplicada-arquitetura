# Regra: skill security-audit da Cloudflare antes de qualquer PR (D-102)

Vale para todo código e para todo agente (Claude Code, Antigravity, Copilot). Nenhum PR é aberto, nem sai de rascunho, sem que o HEAD do branch tenha passado pela skill `security-audit` da Cloudflare no modo **diff review**, com resultado aprovado.

- **Skill:** `.claude/skills/security-audit/` (cópia em `.agents/skills/` para o Antigravity), do repositório oficial `github.com/cloudflare/security-audit-skill`, licença MIT, fixada no commit `15939b9ecd55c2dcf402c1fb053d370ac94da467`. Para atualizar: clone o repositório, copie `skills/security-audit` com `cp -rL`, mantenha o `LICENSE`, rode `python3 harness/sincronizar_agentes.py` e troque o commit acima, num PR próprio.
- **Como rodar, antes do PR:**
  1. Comite tudo. A auditoria vale para o commit do HEAD; um commit novo exige auditoria nova.
  2. `python3 harness/auditoria_seguranca.py preparar`: monta o pacote do branch contra `origin/main` com a skill da base (uma mudança não desliga a própria revisão). Mudança só de docs, testes, lockfiles ou gerados é aprovada aqui mesmo.
  3. Siga `<OUT>/review-packet.md` como revisor, só com leitura e busca de arquivos (sem shell, escrita ou rede, sem subagentes), e grave a resposta JSON em `<OUT>/review-output.txt`.
  4. `python3 harness/auditoria_seguranca.py registrar`: roda o `gate.cjs` da skill e grava o resultado no diretório do git, fora do repositório.
  5. Cole o `review-comment.md` no corpo do PR, na seção `## Auditoria de segurança`.
- **Modelo de ameaças:** o pacote lê `docs/seguranca/THREAT-MODEL.md` da base, no formato de `THREAT-MODEL.md` da skill. O dono escreve esse arquivo (um agente pode rascunhar, com os itens supostos marcados). Sem ele a revisão roda e assume um atacante. O `THREAT-MODEL.md` dentro da skill é só o formato e nunca vale como modelo do repositório.
- **Achado:** o gate bloqueia a partir de severidade alta (padrão da skill, igual à esteira). Corrija, comite e audite de novo. Status 3 (achado sem confiança alta) pede a segunda checagem de `DIFF-REVIEW.md`, num subagente de leitura separado do revisor. Status 2 ou 4 significa revisão não feita ou parcial, nunca "sem achados".
- **Gate:** o hook `.claude/hooks/gate_entrega.py` nega `gh pr create`, `gh pr ready` e a criação de PR por `gh api` (REST ou GraphQL) sem auditoria aprovada do HEAD, feita contra uma base que já está no `origin/main` (uma base adiantada pularia commits do branch) (`python3 harness/auditoria_seguranca.py verificar`). Push de fase sem PR continua livre (D-066).
- **Auditoria completa** (unit review ou six-phase audit) não é automática: ela custa de US$ 17 a 51 por repositório médio e é decisão do dono, caso a caso.
- A esteira do PR (`seguranca.yml`, CodeRabbit) continua igual: esta regra soma uma revisão antes do PR, não substitui nenhuma.
