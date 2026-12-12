import { execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { inicializarHarness } from './inicializar-harness.js';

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

// ---- Projeto novo (T041 · RF-102, D-086, Art. IV) ----

export const PADRAO_NOME_PROJETO = /^[A-Za-z0-9_.-]{1,100}$/;
// Nomes de dispositivo do Windows: criar a pasta falha ou aponta para o dispositivo.
const RESERVADOS_WINDOWS = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

export class ErroProjeto extends Error {
  constructor(mensagem, codigo, retentavel = false) {
    super(mensagem);
    this.name = 'ErroProjeto';
    this.codigo = codigo;
    this.retentavel = retentavel;
  }
}

/** Valida o nome antes de qualquer comando. Devolve o nome ou lança `ErroProjeto` (`validacao`). */
export function validarNomeProjeto(nome) {
  const invalido = (motivo) => new ErroProjeto(`nome de projeto inválido: ${motivo}`, 'validacao');
  if (typeof nome !== 'string' || !PADRAO_NOME_PROJETO.test(nome)) throw invalido('use só A-Z, a-z, 0-9, "_", "." e "-" (1 a 100)');
  if (/^\.+$/.test(nome)) throw invalido('"." e ".." não são nomes');
  if (nome.startsWith('-')) throw invalido('não pode começar com "-"');
  if (nome.endsWith('.')) throw invalido('não pode terminar com "."');
  if (RESERVADOS_WINDOWS.test(nome)) throw invalido('nome reservado do sistema');
  return nome;
}

// Remove credenciais de mensagens antes de devolvê-las (tokens do GitHub e userinfo em URL).
export function semCredencial(texto) {
  return String(texto)
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{10,}|github_pat_[A-Za-z0-9_]{10,})\b/g, '[redigido]')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[redigido]@');
}

/** Só aceita `https://github.com/<dono>/<nome>` sem credencial, porta, query ou fragmento. */
function urlRemotaSegura(saida, nome) {
  const linhas = String(saida || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bruto = linhas.at(-1) || '';
  let u;
  try { u = new URL(bruto); } catch { throw new ErroProjeto('saída do gh sem URL do repositório', 'remoto_falhou', true); }
  if (u.username || u.password) throw new ErroProjeto('URL do remoto com credencial recusada', 'remoto_falhou', false);
  const partes = u.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.port || u.search || u.hash
      || partes.length !== 2 || partes[1] !== nome || !/^[A-Za-z0-9-]{1,39}$/.test(partes[0])) {
    throw new ErroProjeto('URL do remoto fora do formato https://github.com/<dono>/<nome>', 'remoto_falhou', false);
  }
  return `https://github.com/${partes[0]}/${nome}`;
}

function execPadrao(cmd, args, opts = {}) {
  return execFileAsync(cmd, args, { timeout: 60_000, windowsHide: true, maxBuffer: 1024 * 1024, ...opts, shell: false });
}

/**
 * Cria projeto novo: valida o nome, `git init`, `.harness/` (T031) e, se pedido, `gh repo create`
 * privado por padrão e sem `--push`. Falha remota não desfaz o local: `remoto: null` + `erroRemoto`.
 * @returns {Promise<{ projeto: object, erroRemoto?: { erro: string, codigo: string, retentavel: boolean } }>}
 */
export async function criarProjetoNovo({
  nome,
  dirBase,
  github = {},
  execFileFn = execPadrao,
  inicializar = inicializarHarness,
  registrar = async () => {},
  auditar = async () => {},
} = {}) {
  validarNomeProjeto(nome);
  const criarRemoto = github?.criar === true;
  const visibilidade = github?.visibilidade ?? 'private';
  if (visibilidade !== 'private' && visibilidade !== 'public') {
    throw new ErroProjeto('visibilidade deve ser "private" ou "public"', 'validacao');
  }
  if (typeof dirBase !== 'string' || !isAbsolute(dirBase)) throw new ErroProjeto('dirBase deve ser caminho absoluto', 'validacao');
  const caminho = resolve(dirBase, nome);
  if (dirname(caminho) !== resolve(dirBase)) throw new ErroProjeto('caminho fora de dirBase', 'validacao');
  if (existsSync(caminho)) throw new ErroProjeto(`já existe: ${caminho}`, 'ja_existe');

  const exec = (cmd, args) => execFileFn(cmd, args, { cwd: caminho, shell: false, windowsHide: true });
  mkdirSync(resolve(dirBase), { recursive: true }); // primeira vez numa instalação limpa: a pasta base ainda não existe
  mkdirSync(caminho, { recursive: false });
  await exec('git', ['init', '--quiet']);
  await inicializar({
    raiz: caminho, confirmar: true, auditar,
    remoto: criarRemoto ? async () => ({ visibilidade }) : undefined,
  });

  const projeto = { id: nome, origem: 'novo', caminho, remoto: null, temHarness: true };
  let erroRemoto;
  if (criarRemoto) {
    try {
      const { stdout } = await exec('gh', ['repo', 'create', nome, visibilidade === 'public' ? '--public' : '--private']);
      const url = urlRemotaSegura(stdout, nome);
      await exec('git', ['remote', 'add', 'origin', url]);
      projeto.remoto = url;
    } catch (e) {
      erroRemoto = {
        erro: semCredencial(e?.message || e),
        codigo: 'remoto_falhou',
        retentavel: e instanceof ErroProjeto ? e.retentavel : true,
      };
    }
  }
  await registrar({ ...projeto });
  return erroRemoto ? { projeto, erroRemoto } : { projeto };
}
