// Inicialização explícita de `.harness/` (RF-104, RF-105, RF-106). Só com `confirmar: true`.
// Escreve só pela API do harness-store (segredos, contrato, lock, atômico) e acrescenta o bloco
// de apontadores em CLAUDE.md e AGENTS.md. Modelos neutros em `modelos/harness/`.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarStore } from './harness-store/index.js';
import { aplicarApontadores } from './apontadores.js';

export const DIR_MODELOS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'modelos', 'harness');

// destino em `.harness/` -> arquivo do modelo
export const ARQUIVOS_CONTRATO = Object.freeze({
  '.gitignore': 'gitignore.modelo',
  'config.json': 'config.json',
  'handoff.md': 'handoff.md',
  'memory/INDEX.md': 'memory/INDEX.md',
  'tasks/INDEX.md': 'tasks/INDEX.md',
  'auditoria/trocas.jsonl': 'auditoria/trocas.jsonl',
});

export class ErroInicializacao extends Error {
  constructor(mensagem, codigo) {
    super(mensagem);
    this.name = 'ErroInicializacao';
    this.codigo = codigo;
    this.retentavel = false;
  }
}

/**
 * @param {{ raiz: string, confirmar?: boolean, auditar?: Function, dirModelos?: string,
 *   remoto?: () => Promise<{ url?: string, visibilidade?: string } | null> }} opcoes
 * @returns {Promise<{ criados: string[], existentes: string[], avisoRemotoPublico?: string }>}
 */
export async function inicializarHarness({ raiz, confirmar, auditar = async () => {}, dirModelos = DIR_MODELOS, remoto } = {}) {
  if (confirmar !== true) {
    throw new ErroInicializacao('inicialização exige confirmação explícita (confirmar: true)', 'confirmacao_necessaria');
  }
  if (typeof raiz !== 'string' || raiz === '') throw new TypeError('inicializarHarness exige `raiz`');
  const dirHarness = join(raiz, '.harness');
  const store = criarStore({ dirHarness, dono: 'inicializar-harness', auditar });
  const criados = [];
  const existentes = [];
  for (const [destino, modelo] of Object.entries(ARQUIVOS_CONTRATO)) {
    if (existsSync(join(dirHarness, ...destino.split('/')))) { existentes.push(destino); continue; }
    await store.escrever(destino, readFileSync(join(dirModelos, ...modelo.split('/')), 'utf8'));
    criados.push(destino);
  }
  aplicarApontadores(raiz);
  const saida = { criados, existentes };
  const r = remoto ? await remoto() : null;
  if (r && String(r.visibilidade).toLowerCase() === 'public') {
    saida.avisoRemotoPublico = `o remoto${r.url ? ` ${r.url}` : ''} é público: o conteúdo de .harness/ ficará visível a qualquer pessoa; não registre nada sensível`;
  }
  return saida;
}
