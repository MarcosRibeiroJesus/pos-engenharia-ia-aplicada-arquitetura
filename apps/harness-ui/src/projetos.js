import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Campos válidos confirmados na T011 (gh 2.105.0).
export const CAMPOS_GH = 'nameWithOwner,url,isPrivate';

function execGhPadrao(cmd, args) {
  return execFileAsync(cmd, args, { timeout: 60_000, windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
}

function temHarnessPadrao(caminho) {
  return typeof caminho === 'string' && caminho.length > 0 && existsSync(join(caminho, '.harness'));
}

function itemGithub(id, { temHarnessFn = temHarnessPadrao } = {}) {
  return {
    id,
    origem: 'github',
    caminho: null,
    remoto: `https://github.com/${id}`,
    temHarness: false,
    _fn: temHarnessFn,
  };
}

function limpar({ _fn, ...resto }) {
  return resto;
}

/** Forma (a) pela API da base: saída de ConectorGitHub.listarRepositorios(). */
export function normalizarDaApi(lista, opts = {}) {
  return (Array.isArray(lista) ? lista : [])
    .map((r) => String(r?.nomeCompleto || r?.id || '').trim())
    .filter(Boolean)
    .map((id) => limpar(itemGithub(id, opts)));
}

/** Forma (a) pelo gh: stdout JSON de `gh repo list --json nameWithOwner,...`. */
export function normalizarDoGh(stdout, opts = {}) {
  const brutos = typeof stdout === 'string' ? JSON.parse(stdout) : stdout;
  if (!Array.isArray(brutos)) throw new Error('Saída do gh fora do formato esperado');
  return brutos
    .map((r) => String(r?.nameWithOwner || '').trim())
    .filter(Boolean)
    .map((id) => limpar(itemGithub(id, opts)));
}

export async function listarDoGh({ execFileFn = execGhPadrao, limite = 100, ...opts } = {}) {
  const { stdout } = await execFileFn('gh', ['repo', 'list', '--json', CAMPOS_GH, '--limit', String(limite)]);
  return normalizarDoGh(stdout, opts);
}

/** Forma (b): diretórios registrados na base (GerenciadorWorkspaces.listar().repositorios). */
export function normalizarLocais(registrados, { temHarnessFn = temHarnessPadrao } = {}) {
  return (Array.isArray(registrados) ? registrados : []).map((r) => {
    const caminho = r.caminhoLocal || null;
    const item = {
      id: String(r.id),
      origem: r.origem === 'github' ? 'github' : 'local',
      caminho,
      temHarness: Boolean(caminho && temHarnessFn(caminho)),
    };
    if (item.origem === 'github') item.remoto = `https://github.com/${item.id}`;
    return item;
  });
}

/**
 * Junta as fontes. Falha de uma fonte vira entrada em `erros` e não esconde as outras.
 * Duplicatas por id: registro local prevalece (traz caminho e temHarness).
 */
export async function listarProjetos({
  listarApi = async () => [],
  listarGh = async () => [],
  locais = [],
  temHarnessFn = temHarnessPadrao,
} = {}) {
  const erros = [];
  const tentar = async (fonte, fn) => {
    try { return await fn(); } catch (e) { erros.push({ fonte, mensagem: String(e?.message || e) }); return []; }
  };
  const [daApi, doGh] = await Promise.all([tentar('api', listarApi), tentar('gh', listarGh)]);
  const porId = new Map();
  for (const p of [...daApi, ...doGh]) if (!porId.has(p.id)) porId.set(p.id, p);
  for (const l of normalizarLocais(locais, { temHarnessFn })) {
    const existente = porId.get(l.id);
    porId.set(l.id, existente ? { ...existente, ...l } : l);
  }
  return { projetos: [...porId.values()], erros };
}
