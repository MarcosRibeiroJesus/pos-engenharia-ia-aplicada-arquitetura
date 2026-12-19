// Versão única e válida de `config.json` por dono e iteração (T024).
export function versao(dono, i) {
  return {
    versao: 1,
    agentes: ['claude-code', 'codex'],
    fallback: ['codex', 'claude-code'],
    papeis: { principal: { agente: 'claude-code', modelo: 'opus' }, execucao: [{ agente: 'codex', modelo: 'gpt-5' }] },
    testes_padrao: [`${dono}-${i}`],
    segredos: [],
  };
}
