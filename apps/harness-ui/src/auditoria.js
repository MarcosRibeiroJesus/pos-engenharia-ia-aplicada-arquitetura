// Auditoria só de acréscimo: `.harness/auditoria/trocas.jsonl` (RNF-106, RF-108, ADR-0003, ADR-0006).
//
// - Só acréscimo: a única porta de escrita acrescenta linhas. `gravarConteudo` (para quem recebe o
//   arquivo inteiro) só aceita texto que estende o atual byte a byte; reescrever ou apagar é recusado.
// - Cada acréscimo passa por: detector de segredos → contrato da linha (esquema `troca`) → lock do
//   store → escrita atômica (conteúdo atual + linha nova, temporário e `rename`). A escrita atômica
//   evita linha pela metade em queda; o lock evita perda de linha entre acréscimos concorrentes.
// - Leitura reduzida por `id`: a última linha de cada `id` vence; as anteriores ficam no arquivo.
// - Desvio frente ao `HEAD`: menos linhas que no último commit (ou linha do commit reescrita) vira
//   desvio no formato do contrato (`{ arquivo, campo, regra }`), mostrado pela tela de memória e plano.
//
// Integração com o store e o lock (T022): o lock chama `auditar(evento)` JÁ COM O LOCK EM MÃOS (evento
// `lock_tomado`). Por isso o `auditar` a entregar ao `criarStore`/`adquirirLock` é `auditarSobLock`,
// que não toma o lock de novo (tomar travaria até o timeout). `acrescentar` toma o lock sozinho.
//
// git, fs, relógio e gerador de ids são injetáveis (RNF-105). O git roda por `execFile` sem shell.
import { promises as fsReal } from 'node:fs';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { detectarSegredos, ErroSegredo } from './harness-store/segredos.js';
import { validarArquivo, validarLinhaAuditoria } from './harness-store/contrato.js';
import { comLock } from './harness-store/lock.js';
import { escreverAtomico } from './harness-store/atomico.js';

export const CAMINHO_AUDITORIA = 'auditoria/trocas.jsonl';
const LIMITE_SAIDA_GIT = 64 * 1024 * 1024;
const OPCOES_LOCK = ['agora', 'pid', 'esperar', 'pidVivo', 'esperaMaxMs', 'prazoAbandonoMs'];

// Mensagens do git que significam "não há versão no HEAD para comparar" (não é desvio).
const SEM_BASE_NO_HEAD = [
  /exists on disk, but not in '?HEAD'?/i,
  /does not exist in '?HEAD'?/i,
  /invalid object name '?HEAD'?/i,
  /bad revision '?HEAD'?/i,
  /unknown revision or path not in the working tree/i,
];

/** Erro estruturado: `{ erro, codigo, retentavel, detalhes }`. */
export class ErroAuditoria extends Error {
  constructor(mensagem, { codigo, detalhes, retentavel = false } = {}) {
    super(mensagem);
    this.name = 'ErroAuditoria';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.detalhes = detalhes;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel, detalhes: this.detalhes };
  }
}

const execFileP = promisify(execFile);

/** git padrão: `execFile` com `shell: false`, sem janela no Windows e saída limitada. */
async function gitPadrao(args, { cwd } = {}) {
  return execFileP('git', args, {
    cwd, shell: false, windowsHide: true, encoding: 'utf8', maxBuffer: LIMITE_SAIDA_GIT,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
  });
}

const separarLinhas = (texto) => {
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  if (linhas.at(-1) === '') linhas.pop();
  return linhas;
};

/**
 * @param {{
 *   dirHarness: string, dono?: string,
 *   git?: (args:string[], opcoes:{cwd:string}) => Promise<{stdout:string}>,
 *   gerarId?: (evento:object) => string, fs?: object,
 *   agora?: () => number, pid?: number, esperar?: (ms:number)=>Promise<void>,
 *   pidVivo?: (pid:number)=>boolean, esperaMaxMs?: number, prazoAbandonoMs?: number,
 * }} opcoes
 */
export function criarAuditoria(opcoes = {}) {
  const { dirHarness, dono = 'auditoria', git = gitPadrao, agora = Date.now } = opcoes;
  if (typeof dirHarness !== 'string' || dirHarness === '') throw new TypeError('criarAuditoria exige `dirHarness`');
  const base = resolve(dirHarness);
  const destino = join(base, ...CAMINHO_AUDITORIA.split('/'));
  const fs = { ...fsReal, ...(opcoes.fs ?? {}) };
  const gerarId = opcoes.gerarId ?? ((ev) => `${ev.tipo}-${randomBytes(6).toString('hex')}`);
  const optAtomico = { dirHarness: base, ...(opcoes.fs ? { fs: opcoes.fs } : {}), ...(opcoes.esperar ? { esperar: opcoes.esperar } : {}) };

  /** `.harness/`, `auditoria/` e o arquivo não podem ser link simbólico (escrita fora do projeto). */
  async function recusarLinks() {
    for (const alvo of [base, join(base, 'auditoria'), destino]) {
      let st;
      try {
        st = await fs.lstat(alvo);
      } catch (e) {
        if (e?.code === 'ENOENT') return;
        throw e;
      }
      if (st.isSymbolicLink()) {
        throw new ErroAuditoria(`caminho fora de .harness/: link simbólico recusado em ${CAMINHO_AUDITORIA}`, { codigo: 'caminho_invalido' });
      }
    }
  }

  async function lerTexto() {
    await recusarLinks();
    try {
      return await fs.readFile(destino, 'utf8');
    } catch (e) {
      if (e?.code === 'ENOENT') return null;
      throw e;
    }
  }

  /** Completa `id` e `data`, roda o detector de segredos e o contrato. Devolve a linha serializada. */
  function prepararLinha(evento) {
    if (evento === null || typeof evento !== 'object' || Array.isArray(evento)) {
      throw new ErroAuditoria('evento de auditoria precisa ser um objeto', { codigo: 'contrato' });
    }
    const completo = { ...evento };
    if (completo.id === undefined) completo.id = gerarId(completo);
    if (completo.data === undefined) completo.data = new Date(agora()).toISOString();
    const achados = detectarSegredos(completo);
    if (achados.length) throw new ErroSegredo(achados, CAMINHO_AUDITORIA);
    const desvios = validarLinhaAuditoria(completo);
    if (desvios.length) {
      throw new ErroAuditoria(`evento fora do contrato de ${CAMINHO_AUDITORIA}: ${desvios.map((d) => `${d.campo}:${d.regra}`).join(', ')}`,
        { codigo: 'contrato', detalhes: desvios });
    }
    return JSON.stringify(completo);
  }

  /** Confere segredo e contrato de um trecho de linhas novas (texto cru). */
  function validarTrecho(trecho) {
    const achados = detectarSegredos(trecho);
    if (achados.length) throw new ErroSegredo(achados, CAMINHO_AUDITORIA);
    const desvios = validarArquivo(CAMINHO_AUDITORIA, trecho);
    if (desvios.length) {
      throw new ErroAuditoria(`linhas novas fora do contrato de ${CAMINHO_AUDITORIA}`, { codigo: 'contrato', detalhes: desvios });
    }
  }

  /** Grava `atual + linhas` sem tocar nos bytes existentes. Exige o lock já em mãos. */
  async function acrescentarTextoSobLock(linhas) {
    const atual = (await lerTexto()) ?? '';
    const juncao = atual !== '' && !atual.endsWith('\n') ? '\n' : '';
    await recusarLinks();
    await escreverAtomico(destino, `${atual}${juncao}${linhas}`, optAtomico);
  }

  const optLock = () => ({
    dono, auditar: auditarSobLock, ...(opcoes.fs ? { fs: opcoes.fs } : {}),
    ...Object.fromEntries(OPCOES_LOCK.filter((k) => opcoes[k] !== undefined).map((k) => [k, opcoes[k]])),
  });

  /** `auditar` para o `criarStore` e o lock: chamado com o lock em mãos, não o toma de novo. */
  async function auditarSobLock(evento) {
    const linha = prepararLinha(evento);
    await acrescentarTextoSobLock(`${linha}\n`);
  }

  /** Acréscimo autônomo: valida fora do lock e grava sob o lock do store. */
  async function acrescentar(evento) {
    const linha = prepararLinha(evento);
    await recusarLinks();
    await comLock(base, () => acrescentarTextoSobLock(`${linha}\n`), optLock());
  }

  /**
   * Recebe o arquivo inteiro e só aceita se ele estender o atual byte a byte (RNF-106).
   * Reescrever ou apagar linha (inclusive a última, sem quebra) é recusado com `auditoria_so_acrescimo`.
   */
  async function gravarConteudo(texto) {
    if (typeof texto !== 'string') throw new ErroAuditoria('conteúdo da auditoria precisa ser texto', { codigo: 'contrato' });
    await recusarLinks();
    await comLock(base, async () => {
      const atual = (await lerTexto()) ?? '';
      const estendeUltima = atual !== '' && !atual.endsWith('\n') && texto.length > atual.length && texto[atual.length] !== '\n'
        && !(texto[atual.length] === '\r' && texto[atual.length + 1] === '\n');
      if (!texto.startsWith(atual) || estendeUltima) {
        throw new ErroAuditoria(`${CAMINHO_AUDITORIA} é só de acréscimo: reescrever ou apagar linhas é recusado`,
          { codigo: 'auditoria_so_acrescimo' });
      }
      const novo = texto.slice(atual.length);
      if (novo === '') return;
      validarTrecho(novo);
      await recusarLinks();
      await escreverAtomico(destino, texto, optAtomico);
    }, optLock());
  }

  /** Linhas brutas válidas (com o número) e os desvios do contrato. */
  async function lerLinhas() {
    const texto = (await lerTexto()) ?? '';
    const desvios = validarArquivo(CAMINHO_AUDITORIA, texto);
    const linhas = [];
    separarLinhas(texto).forEach((bruta, i) => {
      if (bruta.trim() === '') return;
      let valor;
      try { valor = JSON.parse(bruta); } catch { return; }
      if (validarLinhaAuditoria(valor).length === 0) linhas.push({ numero: i + 1, valor });
    });
    return { linhas, desvios, texto };
  }

  /** Compara com `git show HEAD:...`: linhas removidas ou reescritas viram desvio. */
  async function verificarHead(textoAtual) {
    const atual = separarLinhas(textoAtual ?? ((await lerTexto()) ?? ''));
    let head;
    try {
      ({ stdout: head } = await git(['show', '--no-textconv', `HEAD:./${CAMINHO_AUDITORIA}`], { cwd: base }));
    } catch (e) {
      const msg = `${e?.stderr ?? ''}\n${e?.message ?? ''}`;
      if (SEM_BASE_NO_HEAD.some((re) => re.test(msg))) return [];
      return [{ arquivo: CAMINHO_AUDITORIA, campo: '', regra: 'head_indisponivel', detalhe: { erro: String(e?.stderr || e?.message || e).slice(0, 300) } }];
    }
    const linhasHead = separarLinhas(String(head ?? ''));
    if (atual.length < linhasHead.length) {
      return [{ arquivo: CAMINHO_AUDITORIA, campo: '', regra: 'linhas_removidas', detalhe: { head: linhasHead.length, atual: atual.length } }];
    }
    const desvios = [];
    linhasHead.forEach((l, i) => {
      if (l !== atual[i]) desvios.push({ arquivo: CAMINHO_AUDITORIA, campo: `linha ${i + 1}`, regra: 'linhas_alteradas' });
    });
    return desvios;
  }

  /** Forma reduzida: uma entrada por `id` (última linha vence), na ordem da primeira aparição. */
  async function ler({ conferirHead = false } = {}) {
    const { linhas, desvios, texto } = await lerLinhas();
    const porId = new Map();
    for (const { valor } of linhas) porId.set(valor.id, valor);
    const extra = conferirHead ? await verificarHead(texto) : [];
    return { eventos: [...porId.values()], desvios: [...desvios, ...extra] };
  }

  return {
    acrescentar,
    auditarSobLock,
    gravarConteudo,
    ler,
    lerLinhas: async () => { const { linhas, desvios } = await lerLinhas(); return { linhas, desvios }; },
    verificarHead: () => verificarHead(),
    registrarEdicaoForaDaApi: ({ arquivo, detectadoPor }) => acrescentar({ tipo: 'edicao_fora_da_api', arquivo, detectadoPor }),
  };
}
