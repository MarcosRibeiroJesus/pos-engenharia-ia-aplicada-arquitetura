// Estado local por projeto (RF-103): <SDD_HARNESS_HOME>/projetos/<pasta>/ com sessao.json,
// agentes-estado.json, execucao.json e chat.jsonl. Pasta 0700, arquivos 0600, fora do repositório (D-091).
// Trocar de projeto muda só o `ativoId`; nada em `.harness/` é tocado.
import { promises as fsReal, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { escreverAtomico } from './harness-store/atomico.js';

const ARQUIVOS = new Set(['sessao.json', 'agentes-estado.json', 'execucao.json', 'chat.jsonl']);
const MAX_NOME = 100;

/** `owner/repo` ou caminho local -> nome de pasta: só [A-Za-z0-9_-] e %XX, prefixo `p-` (evita CON/NUL, `.` e `..`). */
export function nomeSeguro(id) {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('id de projeto inválido');
  const cod = [...Buffer.from(id, 'utf8')]
    .map((b) => {
      const c = String.fromCharCode(b);
      return /[A-Za-z0-9_-]/.test(c) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    })
    .join('');
  if (cod.length + 2 <= MAX_NOME) return `p-${cod}`;
  const h = createHash('sha256').update(id).digest('hex').slice(0, 16);
  return `p-${cod.slice(0, MAX_NOME - 20)}-${h}`;
}

export function criarEstadoLocal({ homeDir = process.env.SDD_HARNESS_HOME || join(homedir(), '.sdd-harness'), fs = fsReal } = {}) {
  const raiz = join(homeDir, 'projetos');
  const arqAtivo = join(homeDir, 'ativo.json');
  let ativo = null;
  try {
    // leitura síncrona única na criação: recupera o ativo da execução anterior
    const t = JSON.parse(readFileSync(arqAtivo, 'utf8'));
    if (typeof t?.ativoId === 'string') ativo = t.ativoId;
  } catch { /* sem ativo anterior */ }

  const pastaDoProjeto = (id) => join(raiz, nomeSeguro(id));
  const arquivo = (nome) => {
    if (!ARQUIVOS.has(nome)) throw new Error(`arquivo de estado não permitido: ${nome}`);
    return nome;
  };
  // 0600 já na criação do temporário (o rename preserva o modo)
  const fsPriv = { open: (p, f) => fs.open(p, f, 0o600) };

  async function garantirPasta(id) {
    const dir = pastaDoProjeto(id);
    await fs.mkdir(raiz, { recursive: true, mode: 0o700 });
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.chmod(dir, 0o700).catch(() => {});
    return dir;
  }

  async function gravar(dir, destino, conteudo) {
    await escreverAtomico(destino, conteudo, { dirHarness: dir, fs: fsPriv });
    await fs.chmod(destino, 0o600).catch(() => {});
  }

  return {
    pastaDoProjeto,
    ativoId: () => ativo,
    /** Troca de projeto: cria a pasta se faltar e muda só `ativoId`. */
    async ativar(id) {
      const dir = await garantirPasta(id);
      const sessao = join(dir, 'sessao.json');
      if (!(await fs.stat(sessao).catch(() => null))) await gravar(dir, sessao, JSON.stringify({ session_id: null }));
      ativo = id;
      await fs.mkdir(homeDir, { recursive: true, mode: 0o700 });
      await escreverAtomico(arqAtivo, JSON.stringify({ ativoId: id }), { dirHarness: homeDir, fs: fsPriv });
      return id;
    },
    async carregar(id, nome) {
      const f = join(pastaDoProjeto(id), arquivo(nome));
      try {
        return JSON.parse(await fs.readFile(f, 'utf8'));
      } catch (e) {
        if (e.code === 'ENOENT') return undefined;
        throw e;
      }
    },
    async salvar(id, nome, dados) {
      const dir = await garantirPasta(id);
      await gravar(dir, join(dir, arquivo(nome)), JSON.stringify(dados, null, 2));
    },
    async anexarChat(id, linha) {
      const dir = await garantirPasta(id);
      const f = join(dir, 'chat.jsonl');
      const atual = await fs.readFile(f, 'utf8').catch((e) => (e.code === 'ENOENT' ? '' : Promise.reject(e)));
      await gravar(dir, f, `${atual}${JSON.stringify(linha)}\n`);
    },
    async lerChat(id) {
      const t = await fs.readFile(join(pastaDoProjeto(id), 'chat.jsonl'), 'utf8').catch((e) => (e.code === 'ENOENT' ? '' : Promise.reject(e)));
      return t.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    },
  };
}
