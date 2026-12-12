// API única de escrita de `.harness/` (RNF-101, RNF-102, RF-108).
// Ordem fixa: caminho (dentro de `.harness/`, sem `..`, absoluto ou link simbólico) → detector de
// segredos → contrato → lock → escrita atômica. Leitura nunca toma o lock: como toda escrita
// termina em `rename`, o leitor vê sempre a versão antiga ou a nova inteira, nunca meia escrita.
// Relógio, pid, espera e fs são injetáveis (RNF-105).
import { promises as fsReal } from 'node:fs';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { detectarSegredos, ErroSegredo } from './segredos.js';
import { validarArquivo, ehInterno } from './contrato.js';
import { comLock } from './lock.js';
import { escreverAtomico, ErroEscrita } from './atomico.js';
import { CAMINHO_AUDITORIA, estendeSoAcrescimo, MENSAGEM_SO_ACRESCIMO } from './so-acrescimo.js';

export { ErroSegredo, ErroEscrita };
export { ErroLock } from './lock.js';

/** Erro estruturado de caminho ou contrato: `{ erro, codigo, retentavel, detalhes }`. */
export class ErroStore extends Error {
  constructor(mensagem, { codigo, detalhes, retentavel = false } = {}) {
    super(mensagem);
    this.name = 'ErroStore';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.detalhes = detalhes;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel, detalhes: this.detalhes };
  }
}

const invalido = (m) => new ErroStore(m, { codigo: 'caminho_invalido' });

/** Normaliza o caminho relativo; recusa vazio, absoluto, unidade, `..`, `.`, segmento vazio e NUL. */
function normalizar(caminhoRelativo) {
  if (typeof caminhoRelativo !== 'string' || caminhoRelativo === '' || caminhoRelativo.includes('\0')) {
    throw invalido('caminho inválido: informe um caminho relativo a .harness/');
  }
  const rel = caminhoRelativo.replace(/\\/g, '/');
  if (isAbsolute(caminhoRelativo) || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) {
    throw invalido('caminho fora de .harness/: caminho absoluto recusado');
  }
  if (rel.split('/').some((p) => p === '' || p === '.' || p === '..')) {
    throw invalido('caminho fora de .harness/: "..", "." e segmentos vazios são recusados');
  }
  return rel;
}

/**
 * @param {{
 *   dirHarness: string, dono: string, auditar: (linha:object)=>Promise<void>,
 *   fs?: object, agora?: ()=>number, pid?: number, esperar?: (ms:number)=>Promise<void>,
 *   pidVivo?: (pid:number)=>boolean, esperaMaxMs?: number, prazoAbandonoMs?: number,
 *   tentativasRename?: number, atrasoRenameMs?: number,
 * }} opcoes
 */
export function criarStore(opcoes = {}) {
  const { dirHarness, dono, auditar } = opcoes;
  if (typeof dirHarness !== 'string' || dirHarness === '') throw new TypeError('criarStore exige `dirHarness`');
  const base = resolve(dirHarness);
  const fs = { ...fsReal, ...(opcoes.fs ?? {}) };
  const optLock = {
    dono, auditar, fs: opcoes.fs,
    ...Object.fromEntries(['agora', 'pid', 'esperar', 'pidVivo', 'esperaMaxMs', 'prazoAbandonoMs']
      .filter((k) => opcoes[k] !== undefined).map((k) => [k, opcoes[k]])),
  };
  const optAtomico = {
    dirHarness: base, fs: opcoes.fs, esperar: opcoes.esperar,
    tentativas: opcoes.tentativasRename, atrasoMs: opcoes.atrasoRenameMs,
  };
  for (const k of Object.keys(optAtomico)) if (optAtomico[k] === undefined) delete optAtomico[k];

  /** Nenhum componente existente do caminho (nem a própria `.harness/`) pode ser link simbólico. */
  async function recusarLinks(rel) {
    let atual = base;
    for (const parte of ['', ...rel.split('/')]) {
      if (parte) atual = join(atual, parte);
      let st;
      try {
        st = await fs.lstat(atual);
      } catch (e) {
        if (e?.code === 'ENOENT') return;
        throw e;
      }
      if (st.isSymbolicLink()) throw invalido('caminho fora de .harness/: link simbólico recusado');
    }
  }

  function prepararConteudo(rel, conteudo) {
    if (Buffer.isBuffer(conteudo) || typeof conteudo === 'string') return conteudo;
    if (conteudo !== null && typeof conteudo === 'object') return `${JSON.stringify(conteudo, null, 2)}\n`;
    throw new ErroStore(`conteúdo inválido para ${rel}`, { codigo: 'contrato' });
  }

  /** Caminho, links, segredos e contrato (sem lock): tudo que pode recusar antes de gravar. */
  async function prepararEscrita(caminhoRelativo, conteudo) {
    const rel = normalizar(caminhoRelativo);
    if (ehInterno(rel)) throw invalido(`${rel} é interno do harness-store e não aceita escrita`);
    await recusarLinks(rel);
    const dados = prepararConteudo(rel, conteudo);
    const achados = detectarSegredos(dados);
    if (achados.length) throw new ErroSegredo(achados, rel);
    const desvios = validarArquivo(rel, dados);
    if (desvios.length) {
      const fora = desvios.some((d) => d.regra === 'fora_do_contrato');
      throw new ErroStore(
        `${fora ? 'caminho fora do contrato' : 'conteúdo fora do contrato'}: ${rel} (${desvios.map((d) => d.campo ? `${d.campo}:${d.regra}` : d.regra).join(', ')})`,
        { codigo: fora ? 'fora_do_contrato' : 'contrato', detalhes: desvios });
    }
    return { rel, dados };
  }

  /**
   * RNF-106: `auditoria/trocas.jsonl` só aceita conteúdo que estende o atual byte a byte.
   * Roda com o lock em mãos, contra o conteúdo no disco, antes de gravar qualquer arquivo.
   */
  async function conferirSoAcrescimo({ rel, dados }) {
    if (rel !== CAMINHO_AUDITORIA) return;
    let atual = null;
    try {
      atual = await fs.readFile(resolve(base, ...rel.split('/')));
    } catch (e) {
      if (e?.code !== 'ENOENT') throw e;
    }
    if (!estendeSoAcrescimo(atual, dados)) {
      throw new ErroStore(MENSAGEM_SO_ACRESCIMO, { codigo: 'auditoria_so_acrescimo', retentavel: false });
    }
  }

  return {
    /** Única porta de escrita. Nada é gravado se qualquer etapa recusar. */
    async escrever(caminhoRelativo, conteudo) {
      const { rel, dados } = await prepararEscrita(caminhoRelativo, conteudo);
      await comLock(base, async () => {
        await recusarLinks(rel);
        await conferirSoAcrescimo({ rel, dados });
        await escreverAtomico(resolve(base, ...rel.split('/')), dados, optAtomico);
      }, optLock);
    },

    /**
     * Operação de leitura-e-escrita de vários arquivos sob UM lock (RF-107: fato e índice juntos).
     * `fn({ ler })` roda com o lock em mãos e devolve `[[caminho, conteudo], ...]`; tudo é validado
     * (caminho, segredos, contrato) antes de gravar o primeiro arquivo, então recusa nada grava.
     */
    async atualizar(fn) {
      return comLock(base, async () => {
        const lerSobLock = async (c) => {
          const rel = normalizar(c);
          await recusarLinks(rel);
          try {
            return await fs.readFile(resolve(base, ...rel.split('/')), 'utf8');
          } catch (e) {
            if (e?.code === 'ENOENT') return null;
            throw e;
          }
        };
        const pedidos = await fn({ ler: lerSobLock });
        const prontos = [];
        for (const [c, conteudo] of pedidos ?? []) prontos.push(await prepararEscrita(c, conteudo));
        for (const pronto of prontos) await conferirSoAcrescimo(pronto);
        for (const { rel, dados } of prontos) {
          await recusarLinks(rel);
          await escreverAtomico(resolve(base, ...rel.split('/')), dados, optAtomico);
        }
      }, optLock);
    },

    /** Leitura sem lock; `null` quando o arquivo não existe. */
    async ler(caminhoRelativo, { codificacao = 'utf8' } = {}) {
      const rel = normalizar(caminhoRelativo);
      await recusarLinks(rel);
      try {
        return await fs.readFile(resolve(base, ...rel.split('/')), codificacao === 'buffer' ? undefined : codificacao);
      } catch (e) {
        if (e?.code === 'ENOENT') return null;
        throw e;
      }
    },
  };
}
