// Escrita atômica em `.harness/` (RNF-102): temporário em `.harness/tmp/` (mesmo volume do destino),
// fsync, rename. Retenta rename em EPERM/EBUSY (Windows, antivírus). Temporário apagado em qualquer falha.
import { promises as fsReal } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, relative, resolve, isAbsolute, sep } from 'node:path';

const TRANSITORIOS = new Set(['EPERM', 'EBUSY']);
const esperaReal = (ms) => new Promise((r) => setTimeout(r, ms));

export class ErroEscrita extends Error {
  constructor(mensagem, { codigo, retentavel, causa } = {}) {
    super(mensagem);
    this.name = 'ErroEscrita';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.causa = causa;
  }

  /** Corpo de resposta no formato `{ erro, codigo, retentavel }`. */
  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel };
  }
}

/**
 * @param {string} destino caminho absoluto dentro de `dirHarness`
 * @param {string|Buffer} conteudo
 * @param {{dirHarness: string, fs?: object, esperar?: (ms:number)=>Promise<void>, tentativas?: number, atrasoMs?: number}} opcoes
 */
export async function escreverAtomico(destino, conteudo, opcoes = {}) {
  const { dirHarness, esperar = esperaReal, tentativas = 10, atrasoMs = 15 } = opcoes;
  const fs = { ...fsReal, ...(opcoes.fs ?? {}) };
  const base = resolve(dirHarness);
  const alvo = resolve(destino);
  const rel = relative(base, alvo);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new ErroEscrita('destino fora de .harness/', { codigo: 'fora_do_projeto', retentavel: false });
  }
  const dirTmp = join(base, 'tmp');
  const tmp = join(dirTmp, `${rel.split(sep).join('_')}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  let criado = false;
  try {
    await fs.mkdir(dirTmp, { recursive: true });
    await fs.mkdir(dirname(alvo), { recursive: true });
    const h = await fs.open(tmp, 'wx');
    criado = true;
    try {
      await h.writeFile(conteudo);
      await h.sync();
    } finally {
      await h.close();
    }
    for (let i = 1; ; i += 1) {
      try {
        await fs.rename(tmp, alvo);
        criado = false;
        return;
      } catch (e) {
        if (!TRANSITORIOS.has(e?.code) || i >= tentativas) throw e;
        await esperar(atrasoMs * i);
      }
    }
  } catch (e) {
    if (e instanceof ErroEscrita) throw e;
    const causa = e?.code ?? 'desconhecido';
    throw new ErroEscrita(`falha ao escrever ${rel}: ${e?.message ?? causa}`, {
      codigo: 'escrita_falhou', retentavel: TRANSITORIOS.has(causa), causa,
    });
  } finally {
    if (criado) await fs.rm(tmp, { force: true }).catch(() => {});
  }
}
