import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const TERMOS_PROIBIDOS = [
  'pos-engenharia-ia-aplicada-arquitetura',
  'CURSO-PRIVADO',
  '03-mcp-regras-cdb',
  '02-assistente-agendamento',
  '01-doom',
  '01-recomendacao',
];

// Padrões que nunca podem ir para o pacote público: referência a assinatura de conta, a
// decisões internas (D-0xx) e a plano pessoal.
export const PADROES_PROIBIDOS_PUBLICO = [/assinatura/i, /D-\d{3}/, /Pro do dono/i, /plano Pro\b/i];

export function verificarNeutralidade(pasta) {
  for (const nome of readdirSync(pasta)) {
    if (nome === 'node_modules') continue;
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) {
      verificarNeutralidade(caminho);
      continue;
    }
    const txt = readFileSync(caminho, 'utf8');
    for (const termo of TERMOS_PROIBIDOS) {
      if (txt.includes(termo)) throw new Error(`Termo proibido '${termo}' encontrado em ${caminho}`);
    }
    for (const padrao of PADROES_PROIBIDOS_PUBLICO) {
      if (padrao.test(txt)) throw new Error(`Padrão proibido no pacote público (${padrao}) em ${caminho}`);
    }
  }
}
