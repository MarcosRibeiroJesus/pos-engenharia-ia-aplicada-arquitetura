// RF-129 (b): ambiente do processo filho (agente de execução) sem credencial de git, gh, ssh nem chave de API.
// Falha fechada: qualquer dúvida vira erro `contrato`, nunca degradação silenciosa.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class ErroContrato extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroContrato';
    this.codigo = 'contrato';
    this.retentavel = false;
  }
}

const REMOVER_EXATO = new Set([
  'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN',
  'GIT_ASKPASS', 'SSH_ASKPASS', 'SSH_AUTH_SOCK', 'GIT_SSH', 'GIT_SSH_VARIANT', 'GIT_SSH_COMMAND',
  'GIT_CONFIG', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM',
  'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT', 'GH_CONFIG_DIR',
]);
const CHAVES_IDENTIDADE = ['user.name', 'user.email', 'core.autocrlf', 'core.eol', 'core.longpaths', 'core.symlinks', 'init.defaultBranch'];
const PREFIXOS_PUSH = ['https://', 'http://', 'ssh://', 'git@', 'git://'];

function deveRemover(nome) {
  const n = nome.toUpperCase();
  return REMOVER_EXATO.has(n)
    || n.startsWith('GCM_')
    || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(n)
    || /TOKEN|SECRET|PASSWORD|API_KEY/.test(n);
}

function git(args, { cwd, env }) {
  try {
    return execFileSync('git', args, { cwd, env, encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  } catch {
    return null;
  }
}

function versaoGit(opts) {
  const texto = opts.gitVersao ? opts.gitVersao() : git(['--version'], { env: process.env });
  const m = /(\d+)\.(\d+)/.exec(String(texto ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function exigirGitMinimo(opts) {
  const v = versaoGit(opts);
  if (!v || v[0] < 2 || (v[0] === 2 && v[1] < 32)) {
    throw new ErroContrato(`git ${v ? v.join('.') : 'desconhecido'} é anterior a 2.32; o agente não inicia (GIT_CONFIG_GLOBAL exige 2.32)`);
  }
}

function lerRemotosReais(repo, env) {
  const saida = git(['config', '--get-regexp', '^remote\\..*\\.(url|pushurl)$'], { cwd: repo, env });
  return parsear(saida);
}

function parsear(saida) {
  if (!saida) return [];
  return saida.split('\n').filter(Boolean).map((linha) => {
    const i = linha.search(/\s/);
    return i < 0 ? { chave: linha, valor: '' } : { chave: linha.slice(0, i), valor: linha.slice(i + 1) };
  });
}

function adicionarConfig(env, pares) {
  let n = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10) || 0;
  for (const [k, v] of pares) {
    env[`GIT_CONFIG_KEY_${n}`] = k;
    env[`GIT_CONFIG_VALUE_${n}`] = v;
    n += 1;
  }
  env.GIT_CONFIG_COUNT = String(n);
}

/**
 * Camadas 1 a 5: remove credenciais, troca a configuração de sistema e global,
 * zera helper/extraHeader/askPass por GIT_CONFIG_COUNT, desliga pergunta e SSH e isola o gh.
 */
export function neutralizarCredencial(envPai, { repo, harnessHome, gitVersao, lerRemotos } = {}) {
  exigirGitMinimo({ gitVersao });
  const env = {};
  for (const [k, v] of Object.entries(envPai)) if (!deveRemover(k)) env[k] = v;

  const dirGit = join(harnessHome, 'git');
  mkdirSync(dirGit, { recursive: true });
  const linhas = [];
  for (const chave of CHAVES_IDENTIDADE) {
    const v = git(['config', '--get', chave], { cwd: repo, env: envPai });
    if (v !== null && v.trim() !== '') {
      const [secao, ...resto] = chave.split('.');
      linhas.push(`[${secao}]\n\t${resto.join('.')} = ${v.trim()}`);
    }
  }
  const arquivo = join(dirGit, 'gitconfig-agente');
  writeFileSync(arquivo, `${linhas.join('\n')}\n`);
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = arquivo;

  const remotos = (lerRemotos ?? (() => lerRemotosReais(repo, envPai)))();
  const pares = [['credential.helper', ''], ['http.extraHeader', ''], ['core.askPass', ''], ['core.sshCommand', 'false']];
  for (const { valor } of remotos) {
    if (!valor) continue;
    pares.push([`credential.${valor}.helper`, ''], [`http.${valor}.extraHeader`, '']);
  }
  adicionarConfig(env, pares);

  env.GIT_TERMINAL_PROMPT = '0';
  env.GCM_INTERACTIVE = 'never';
  env.GIT_SSH_COMMAND = 'false';

  const ghVazio = join(harnessHome, 'gh-vazio');
  rmSync(ghVazio, { recursive: true, force: true });
  mkdirSync(ghVazio, { recursive: true });
  env.GH_CONFIG_DIR = ghVazio;
  return env;
}

/** Camada 6: push para qualquer protocolo é reescrito para um protocolo inexistente e falha antes de abrir conexão. */
export function negarDestinoDePush(env) {
  const saida = { ...env };
  adicionarConfig(saida, PREFIXOS_PUSH.map((p) => ['url.harness-push-negado://.pushInsteadOf', p]));
  return saida;
}

export function ambienteDoFilho(envPai, opts = {}) {
  const env = negarDestinoDePush(neutralizarCredencial(envPai, opts));
  if (opts.chaveApi?.nome && opts.chaveApi.valor) env[opts.chaveApi.nome] = opts.chaveApi.valor;
  return env;
}

function partesDaChave(chave) {
  const primeiro = chave.indexOf('.');
  const ultimo = chave.lastIndexOf('.');
  if (primeiro < 0) return { chave: chave.toLowerCase(), secao: '', sub: '', variavel: chave.toLowerCase() };
  const secao = chave.slice(0, primeiro).toLowerCase();
  const variavel = chave.slice(ultimo + 1).toLowerCase();
  const sub = ultimo > primeiro ? chave.slice(primeiro + 1, ultimo) : '';
  return { secao, sub, variavel, id: `${secao}\0${sub}\0${variavel}` };
}

function credencialEmbutida(url) {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/@]*)@/i.exec(url);
  if (!m) return false;
  return /^https?$/i.test(m[1]) || m[2].includes(':');
}

/** Falha fechada (C8): configuração local que o ambiente não zera, ou remoto com credencial embutida. */
export function verificarRepositorio({ repo, envFilho, lerConfigEfetiva, lerRemotos }) {
  const remotos = (lerRemotos ?? (() => lerRemotosReais(repo, envFilho)))();
  for (const r of remotos) {
    if (credencialEmbutida(r.valor)) throw new ErroContrato(`${r.chave} traz credencial embutida; o agente não inicia`);
  }
  const efetiva = (lerConfigEfetiva ?? (() => parsear(git(
    ['config', '--get-regexp', '^(credential\\..*|http\\.(.*\\.)?extraheader)$'],
    { cwd: repo, env: envFilho },
  ))))();
  const urls = remotos.map((r) => r.valor).filter(Boolean);
  const grupos = new Map();
  for (const { chave, valor } of efetiva) {
    const p = partesDaChave(chave);
    if (!p.id) continue;
    if (!grupos.has(p.id)) grupos.set(p.id, { chave, p, valores: [] });
    const g = grupos.get(p.id);
    if (valor === '') g.valores = [];
    else g.valores.push(valor);
  }
  for (const { chave, p, valores } of grupos.values()) {
    if (valores.length === 0) continue;
    const coberto = p.sub !== '' && urls.some((u) => u.startsWith(p.sub));
    if (!coberto) throw new ErroContrato(`a configuração local '${chave}' não é zerada pelo ambiente; o agente não inicia`);
  }
}
