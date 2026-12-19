import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const INICIO = '<!-- sdd-harness:inicio -->';
export const FIM = '<!-- sdd-harness:fim -->';
export const ARQUIVOS_APONTADORES = ['CLAUDE.md', 'AGENTS.md'];

const LINHAS_BLOCO = [
  '## SDD Harness',
  '',
  'Antes de agir, leia:',
  '- `.harness/memory/INDEX.md` (memória do projeto);',
  '- `.harness/handoff.md` (estado da passagem entre agentes);',
  '- a tarefa em andamento indicada no handoff.',
  '',
  'Regras:',
  '- Só o modelo principal conclui tarefas.',
  '- O status muda só pelo CLI do pacote (`sdd-harness tarefa <id> <ação>`), nunca editando o arquivo.',
  '- Nenhum segredo entra em `.harness/`.',
];

export function blocoApontadores(eol = '\n') {
  return [INICIO, ...LINHAS_BLOCO, FIM].join(eol);
}

function detectarEol(texto) {
  const i = texto.indexOf('\n');
  if (i === -1) return '\n';
  return i > 0 && texto[i - 1] === '\r' ? '\r\n' : '\n';
}

export class ApontadoresCorrompidos extends Error {
  constructor(arquivo, detalhe) {
    super(`apontadores_corrompidos: ${arquivo}: ${detalhe}`);
    this.name = 'ApontadoresCorrompidos';
    this.codigo = 'apontadores_corrompidos';
    this.arquivo = arquivo;
  }
}

function contar(texto, marcador) {
  return texto.split(marcador).length - 1;
}

// Gate seguro: so 0 marcadores (acrescenta) ou exatamente um par INICIO..FIM em ordem.
function validarMarcadores(texto, arquivo) {
  const ni = contar(texto, INICIO);
  const nf = contar(texto, FIM);
  if (ni === 0 && nf === 0) return;
  if (ni !== 1 || nf !== 1 || texto.indexOf(INICIO) > texto.indexOf(FIM)) {
    throw new ApontadoresCorrompidos(arquivo, `marcadores desbalanceados (${ni} inicio, ${nf} fim); corrija à mão`);
  }
}

export function aplicarBloco(texto, arquivo = '(texto)') {
  validarMarcadores(texto, arquivo);
  if (texto === '') return blocoApontadores('\n') + '\n';
  const eol = detectarEol(texto);
  const bloco = blocoApontadores(eol);
  const ini = texto.indexOf(INICIO);
  const fim = texto.indexOf(FIM);
  if (ini !== -1 && fim !== -1) {
    return texto.slice(0, ini) + bloco + texto.slice(fim + FIM.length);
  }
  // acrescenta ao fim, separado por uma linha em branco
  let base = texto;
  if (!base.endsWith('\n')) base += eol;
  return base + eol + bloco + eol;
}

export function aplicarApontadores(raiz, { fs = {} } = {}) {
  const existe = fs.existsSync ?? existsSync;
  const ler = fs.readFileSync ?? readFileSync;
  const gravar = fs.writeFileSync ?? writeFileSync;
  // calcula tudo antes de gravar: erro em um arquivo nao deixa o outro alterado
  const plano = [];
  for (const nome of ARQUIVOS_APONTADORES) {
    const caminho = join(raiz, nome);
    const atual = existe(caminho) ? ler(caminho, 'utf8') : '';
    const novo = aplicarBloco(atual, nome);
    if (novo !== atual) plano.push({ nome, caminho, novo });
  }
  for (const { caminho, novo } of plano) gravar(caminho, novo);
  return plano.map((p) => p.nome);
}
