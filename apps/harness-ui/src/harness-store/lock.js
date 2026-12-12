// Lock de `.harness/` (RNF-102, ADR-0004): `.harness/.lock` criado de forma exclusiva (`open 'wx'`)
// com `{ pid, dono, criadoEm }`. Quem não obtém o lock em 10 s falha com `lock_ocupado` (retentável).
// Lock com mais de 120 s E processo inexistente é abandonado: é tomado e auditado (`lock_tomado`).
//
// Protocolo contra a corrida clássica de lock abandonado (dois processos veem o abandono e ambos
// tomam, ou um apaga o lock novo do outro): ninguém apaga `.lock` direto. Quem quer retirá-lo
// (tomada ou liberação) primeiro o RENOMEIA para um nome único (`rename` é atômico: só um consegue
// mover aquele arquivo), relê o que moveu e só apaga se o conteúdo for exatamente o esperado. Se
// moveu o lock de outro, devolve-o com criação exclusiva. A criação do lock novo é sempre `wx`, então
// só um dos concorrentes vence. Risco residual documentado: com três ou mais concorrentes, se um
// terceiro criar `.lock` no instante em que o lock movido por engano está sendo devolvido, a
// devolução falha e o dono original perde o arquivo (D-088 limita a um agente de execução por
// projeto mais a sessão principal, ou seja, dois concorrentes).
//
// Relógio, espera, pid, verificação de pid vivo e fs são injetáveis (RNF-105).
import { promises as fsReal } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { validarLinhaAuditoria } from './contrato.js';

export const PRAZO_ABANDONO_MS = 120_000;
export const ESPERA_MAX_MS = 10_000;
const RECUO_INICIAL_MS = 25;
const RECUO_MAX_MS = 1_000;
const TRANSITORIOS = new Set(['EPERM', 'EBUSY', 'EACCES']);
const DATA_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

export class ErroLock extends Error {
  constructor(mensagem, { codigo, retentavel, causa } = {}) {
    super(mensagem);
    this.name = 'ErroLock';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.causa = causa;
  }

  /** Corpo de resposta no formato `{ erro, codigo, retentavel }`. */
  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel };
  }
}

/** Verificação portável de processo vivo: `kill(pid, 0)` não envia sinal; EPERM = existe sem permissão. */
export function pidVivoPadrao(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === 'EPERM';
  }
}

const esperaReal = (ms) => new Promise((r) => setTimeout(r, ms));
const dataIso = (ms) => new Date(ms).toISOString();

/** Conteúdo do lock lido do disco é entrada não confiável: só vale se casar com o contrato. */
function interpretar(texto) {
  let v;
  try { v = JSON.parse(texto); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const { pid, dono, criadoEm } = v;
  if (!Number.isSafeInteger(pid) || pid < 1) return null;
  if (typeof dono !== 'string' || dono.length > 200) return null;
  if (typeof criadoEm !== 'string' || !DATA_ISO.test(criadoEm) || Number.isNaN(Date.parse(criadoEm))) return null;
  return { pid, dono, criadoEm };
}

/**
 * Obtém o lock de `dirHarness`.
 * @param {string} dirHarness pasta `.harness/`
 * @param {{
 *   dono: string,
 *   auditar: (evento: object) => Promise<void>|void,
 *   pid?: number, agora?: () => number, esperar?: (ms:number)=>Promise<void>,
 *   pidVivo?: (pid:number)=>boolean, fs?: object, esperaMaxMs?: number, prazoAbandonoMs?: number,
 *   idadeArquivo?: (caminho:string)=>Promise<number>, aleatorio?: () => number,
 * }} opcoes
 * @returns {Promise<{ registro: {pid:number,dono:string,criadoEm:string}, liberar: () => Promise<boolean> }>}
 */
export async function adquirirLock(dirHarness, opcoes = {}) {
  const {
    dono, auditar, pid = process.pid, agora = Date.now, esperar = esperaReal, pidVivo = pidVivoPadrao,
    esperaMaxMs = ESPERA_MAX_MS, prazoAbandonoMs = PRAZO_ABANDONO_MS, aleatorio = Math.random,
  } = opcoes;
  if (typeof dono !== 'string' || dono.length < 1 || dono.length > 200 || /[\u0000-\u001f]/.test(dono)) {
    throw new ErroLock('dono do lock inválido (texto de 1 a 200 caracteres, sem controle)', { codigo: 'validacao', retentavel: false });
  }
  if (typeof auditar !== 'function') {
    throw new ErroLock('registrador de auditoria obrigatório: tomada de lock nunca é silenciosa', { codigo: 'validacao', retentavel: false });
  }
  if (!Number.isSafeInteger(pid) || pid < 1) {
    throw new ErroLock('pid inválido', { codigo: 'validacao', retentavel: false });
  }
  const fs = { ...fsReal, ...(opcoes.fs ?? {}) };
  const base = resolve(dirHarness);
  const caminho = join(base, '.lock');
  const idadeArquivo = opcoes.idadeArquivo ?? (async (c) => agora() - (await fs.stat(c)).mtimeMs);
  const unico = () => `${caminho}.${pid}.${randomBytes(6).toString('hex')}`;

  /** Cria `.lock` com `wx`. true = criado; false = já existe (ou bloqueio transitório do Windows). */
  async function criarExclusivo(texto) {
    let h;
    try {
      h = await fs.open(caminho, 'wx');
    } catch (e) {
      if (e?.code === 'EEXIST' || TRANSITORIOS.has(e?.code)) return false;
      throw e;
    }
    try {
      await h.writeFile(texto);
      await h.sync();
    } finally {
      await h.close();
    }
    return true;
  }

  /** Lê `.lock`. undefined = ausente; null = momentaneamente ilegível (Windows); senão o texto. */
  async function ler(alvo = caminho) {
    try {
      return await fs.readFile(alvo, 'utf8');
    } catch (e) {
      if (e?.code === 'ENOENT') return undefined;
      if (TRANSITORIOS.has(e?.code)) return null;
      throw e;
    }
  }

  /**
   * Retira `.lock` só se o conteúdo for `esperado`: move para nome único, confere e apaga;
   * se moveu o lock de outro, devolve com criação exclusiva.
   * @returns {Promise<'retirado'|'diferente'|'ausente'|'ocupado'>}
   */
  async function retirarSeIgual(esperado) {
    const movido = unico();
    try {
      await fs.rename(caminho, movido);
    } catch (e) {
      if (e?.code === 'ENOENT') return 'ausente';
      if (TRANSITORIOS.has(e?.code)) return 'ocupado';
      throw e;
    }
    const texto = await fs.readFile(movido, 'utf8');
    if (texto === esperado) {
      await fs.rm(movido, { force: true });
      return 'retirado';
    }
    try {
      await criarExclusivo(texto); // falha só se um terceiro criou `.lock` neste instante (risco residual)
    } finally {
      await fs.rm(movido, { force: true });
    }
    return 'diferente';
  }

  await fs.mkdir(base, { recursive: true });
  const inicio = agora();
  let pendente = null; // tomada já feita por nós e ainda não auditada (o `wx` seguinte pode perder)
  for (let tentativa = 0; ; tentativa += 1) {
    const criadoEm = dataIso(agora());
    const registro = { pid, dono, criadoEm };
    const texto = JSON.stringify(registro);
    if (await criarExclusivo(texto)) {
      const lock = criarAlca(registro, texto);
      if (pendente) {
        const evento = { id: `lock-${randomBytes(6).toString('hex')}`, tipo: 'lock_tomado', data: criadoEm, anterior: pendente, dono };
        try {
          const desvios = validarLinhaAuditoria(evento);
          if (desvios.length) throw new ErroLock(`evento lock_tomado fora do contrato: ${JSON.stringify(desvios)}`, { codigo: 'contrato', retentavel: false });
          await auditar(evento); // roda com o lock em mãos: a escrita do evento fica sob lock
        } catch (e) {
          await lock.liberar();
          throw e;
        }
      }
      return lock;
    }

    const atual = await ler();
    if (typeof atual === 'string') {
      const anterior = interpretar(atual);
      if (anterior) {
        const velho = agora() - Date.parse(anterior.criadoEm) > prazoAbandonoMs;
        if (velho && !pidVivo(anterior.pid)) {
          const r = await retirarSeIgual(atual);
          if (r === 'retirado') pendente = anterior;
          if (r === 'retirado' || r === 'ausente') continue; // tenta criar já, sem esperar
        }
      } else if (await idadeArquivo(caminho).catch(() => 0) > prazoAbandonoMs) {
        // Ilegível e antigo: não dá para provar que o processo morreu, nem auditar quem era o dono.
        throw new ErroLock('.harness/.lock ilegível há mais de 120 s; confira e remova manualmente', {
          codigo: 'lock_ocupado', retentavel: false, causa: 'lock_corrompido',
        });
      }
    } else if (atual === undefined) {
      continue; // liberado entre o `wx` e a leitura
    }

    const decorrido = agora() - inicio;
    if (decorrido >= esperaMaxMs) {
      const erro = new ErroLock(`.harness/.lock ocupado há mais de ${Math.round(esperaMaxMs / 1000)} s; tente de novo`, {
        codigo: 'lock_ocupado', retentavel: true, causa: 'timeout',
      });
      if (pendente) erro.tomadaNaoAuditada = pendente;
      throw erro;
    }
    const recuo = Math.min(RECUO_INICIAL_MS * 2 ** tentativa, RECUO_MAX_MS);
    const comVariacao = Math.max(1, Math.round(recuo * (0.75 + aleatorio() * 0.25)));
    await esperar(Math.min(comVariacao, esperaMaxMs - decorrido));
  }

  function criarAlca(registro, texto) {
    let liberado = false;
    return {
      registro,
      /** Remove o lock só se ainda for nosso. true = removido; false = já não era nosso (ou já liberado). */
      async liberar() {
        if (liberado) return false;
        liberado = true;
        for (let i = 0; i < 5; i += 1) {
          const atual = await ler();
          if (atual === texto) {
            const r = await retirarSeIgual(texto);
            if (r === 'retirado') return true;
            if (r === 'diferente') return false;
          } else if (typeof atual === 'string') {
            return false;
          }
          // ausente (pode estar sendo devolvido por quem o moveu por engano) ou ocupado: tenta de novo
          await esperar(RECUO_INICIAL_MS * (i + 1));
        }
        return false;
      },
    };
  }
}

/** Executa `fn` sob o lock e libera sempre, inclusive em erro. */
export async function comLock(dirHarness, fn, opcoes) {
  const lock = await adquirirLock(dirHarness, opcoes);
  try {
    return await fn(lock);
  } finally {
    await lock.liberar();
  }
}
