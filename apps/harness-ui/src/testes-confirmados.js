// Comandos de teste confirmados pelo usuário (ADR-0005 item 4, RF-124, Art. IV).
// Fronteira de segurança: os comandos de `testes` podem vir de tarefas propostas pelo modelo
// (e, por prompt injection, do conteúdo do repositório). Por isso:
//   1. o comando é tokenizado aqui, sem shell; qualquer operador de shell é recusado, mesmo
//      dentro de aspas (`;`, `&`, `|`, `` ` ``, `$`, `<`, `>`, quebra de linha, NUL);
//   2. só roda o que está em `testes_padrao` ou `testes_permitidos` do `config.json`,
//      comparado pelo argv tokenizado (prefixo não vale: argumento extra é comando novo);
//   3. comando novo só entra na lista com `confirmar: true` vindo do usuário, gravado pela
//      API do store (lock, detector de segredos, contrato);
//   4. a execução é `spawn` com `shell: false`, timeout e ambiente sem credenciais; ao estourar o
//      tempo, a árvore inteira morre (filho e netos), não só o filho direto (T081).
// execFile, resolução do executável, ambiente do pai e relógio são injetáveis (RNF-105).
import { execFile as execFileCb, spawn } from 'node:child_process';
import { resolverExecutavel as resolverPadrao } from './perfis.js';
import { detectarSegredos } from './harness-store/segredos.js';

export const TAMANHO_MAX_COMANDO = 500; // comum.json#/$defs/comando
const LIMITE_RESUMO = 2000;
const LIMITE_SAIDA = 10 * 1024 * 1024;
const TIMEOUT_PADRAO_MS = 10 * 60 * 1000;
// Depois do kill (ou da saída do filho), espera este tanto pelo fechamento dos pipes: um neto que
// herdou stdout/stderr não pode prender o gate para sempre.
const GRACA_PIPES_MS = 2000;

/**
 * Mata a árvore de processos de `pid` (T081). Windows: `taskkill /pid <pid> /T /F` por execFile sem
 * shell (o /T segue a relação pai e filho). POSIX: SIGKILL no grupo (`-pid`); o filho nasce com
 * `detached: true`, então é líder do próprio grupo e o sinal não atinge o harness. pid inválido
 * não faz nada: `kill(-0)` mataria o grupo do próprio harness.
 * @param {number} pid
 * @param {{ plataforma?: string, execFile?: Function, kill?: Function }} [deps]
 */
export function matarArvore(pid, { plataforma = process.platform, execFile = execFileCb, kill = process.kill.bind(process) } = {}) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (plataforma === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], { shell: false, windowsHide: true }, () => { /* já encerrado */ });
    return;
  }
  try { kill(-pid, 'SIGKILL'); } catch { try { kill(pid, 'SIGKILL'); } catch { /* já encerrado */ } }
}

/**
 * Mesmo contrato do `execFile` promisificado (resolve `{stdout, stderr}`; rejeita com `code`,
 * `killed`, `signal`, `stdout`, `stderr`), mas o timeout e o estouro de saída matam a árvore.
 */
function execFileArvore(arquivo, args, opcoes = {}) {
  const { timeout = 0, maxBuffer = LIMITE_SAIDA, encoding = 'utf8', ...resto } = opcoes;
  const posix = process.platform !== 'win32';
  return new Promise((ok, falha) => {
    let filho;
    try {
      filho = spawn(arquivo, args, { ...resto, stdio: ['ignore', 'pipe', 'pipe'], detached: posix, shell: false });
    } catch (e) { falha(e); return; }
    const partes = { stdout: [], stderr: [] };
    let total = 0;
    let motivo = null;
    let saida = null;
    let encerrado = false;
    let relogio = null;
    let graca = null;
    const texto = (k) => Buffer.concat(partes[k]).toString(encoding);
    const fim = (erroSpawn) => {
      if (encerrado) return;
      encerrado = true;
      clearTimeout(relogio);
      clearTimeout(graca);
      const stdout = texto('stdout');
      const stderr = texto('stderr');
      if (erroSpawn) { Object.assign(erroSpawn, { stdout, stderr }); falha(erroSpawn); return; }
      const [code, signal] = saida ?? [null, null];
      if (!motivo && code === 0) { ok({ stdout, stderr }); return; }
      const e = new Error(motivo === 'tempo' ? `tempo esgotado (${timeout} ms)`
        : motivo === 'saida' ? `saída acima de ${maxBuffer} bytes`
          : `comando terminou com código ${code ?? signal}`);
      Object.assign(e, {
        code: motivo === 'saida' ? 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' : motivo === 'tempo' ? null : code,
        killed: motivo === 'tempo',
        signal: motivo === 'tempo' ? 'SIGKILL' : signal,
        stdout,
        stderr,
      });
      falha(e);
    };
    const esperarPipes = () => {
      if (graca) return;
      graca = setTimeout(() => { matarArvore(filho.pid); filho.stdout?.destroy(); filho.stderr?.destroy(); fim(); }, GRACA_PIPES_MS);
    };
    const encerrar = (m) => {
      if (motivo) return;
      motivo = m;
      matarArvore(filho.pid);
      esperarPipes();
    };
    for (const k of ['stdout', 'stderr']) {
      filho[k].on('data', (pedaco) => {
        total += pedaco.length;
        if (total > maxBuffer) { encerrar('saida'); return; }
        partes[k].push(pedaco);
      });
    }
    if (timeout > 0) relogio = setTimeout(() => encerrar('tempo'), timeout);
    filho.once('error', (e) => { clearTimeout(relogio); fim(e); });
    filho.once('exit', (code, signal) => { saida = [code, signal]; esperarPipes(); });
    filho.once('close', (code, signal) => { saida ??= [code, signal]; fim(); });
  });
}

/** Erro estruturado `{ erro, codigo, retentavel, detalhes }` (tarefa 2.2). */
export class ErroComando extends Error {
  constructor(mensagem, { codigo, detalhes, retentavel = false } = {}) {
    super(mensagem);
    this.name = 'ErroComando';
    this.codigo = codigo;
    this.retentavel = retentavel;
    this.detalhes = detalhes;
  }

  corpo() {
    return { erro: this.message, codigo: this.codigo, retentavel: this.retentavel, detalhes: this.detalhes };
  }
}

// Caracteres com significado para algum shell (sh, bash, cmd, PowerShell) que um comando de
// teste não precisa. `$` cobre `$(`, `${` e `$VAR`; `&` cobre `&&` e `&`; `^` é o escape do cmd.
const PROIBIDOS = /[;&|`$<>\r\n\0^]/;

/**
 * Tokeniza um comando em argv sem interpretar nada além de aspas.
 * Aspas simples e duplas só agrupam (sem escape, sem expansão); a barra invertida é literal
 * (caminhos do Windows). Aspa sem fechar, vazio e operador de shell são recusados.
 * @param {string} comando
 * @returns {string[]}
 */
export function tokenizarComando(comando) {
  if (typeof comando !== 'string' || comando.trim() === '') {
    throw new ErroComando('comando de teste vazio ou inválido', { codigo: 'comando_recusado', detalhes: ['vazio'] });
  }
  if (comando.length > TAMANHO_MAX_COMANDO) {
    throw new ErroComando(`comando de teste com mais de ${TAMANHO_MAX_COMANDO} caracteres`, { codigo: 'comando_recusado', detalhes: ['tamanho'] });
  }
  const achado = comando.match(PROIBIDOS);
  if (achado) {
    throw new ErroComando(
      `operador de shell recusado no comando de teste (${JSON.stringify(achado[0])}); divida em comandos ou use um script do projeto`,
      { codigo: 'comando_recusado', detalhes: ['operador_de_shell', achado[0]] });
  }
  const argv = [];
  let atual = '';
  let emToken = false;
  let aspa = null;
  for (const ch of comando) {
    if (aspa) {
      if (ch === aspa) aspa = null;
      else atual += ch;
    } else if (ch === '"' || ch === "'") {
      aspa = ch;
      emToken = true;
    } else if (/\s/.test(ch)) {
      if (emToken) { argv.push(atual); atual = ''; emToken = false; }
    } else {
      atual += ch;
      emToken = true;
    }
  }
  if (aspa) throw new ErroComando('aspa sem fechar no comando de teste', { codigo: 'comando_recusado', detalhes: ['aspa_aberta'] });
  if (emToken) argv.push(atual);
  if (argv.length === 0 || argv[0] === '') {
    throw new ErroComando('comando de teste sem executável', { codigo: 'comando_recusado', detalhes: ['vazio'] });
  }
  return argv;
}

const chave = (argv) => JSON.stringify(argv);

// Variáveis que carregam credencial por nome ou por convenção, além das declaradas em `segredos`.
const CREDENCIAL = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|ACCESS_KEY|ASKPASS|SSH_AUTH_SOCK|_PAT$)/i;

/**
 * Ambiente do processo de teste: o do pai sem as variáveis declaradas em `config.segredos`
 * (`env:NOME`) e sem as que parecem credencial; nunca pergunta senha ao git.
 * Não altera `envPai`.
 */
export function ambienteDoTeste(envPai = process.env, config = null) {
  const declarados = new Set((config?.segredos ?? [])
    .map((s) => (typeof s?.onde === 'string' && s.onde.startsWith('env:') ? s.onde.slice(4) : null))
    .filter(Boolean)
    .map((n) => n.toUpperCase()));
  const env = {};
  for (const [k, v] of Object.entries(envPai ?? {})) {
    if (v === undefined) continue;
    if (declarados.has(k.toUpperCase()) || CREDENCIAL.test(k)) continue;
    env[k] = v;
  }
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

function resumir(texto) {
  const t = String(texto ?? '').replace(/\r\n/g, '\n').trim();
  const corte = t.length > LIMITE_RESUMO ? `…${t.slice(-LIMITE_RESUMO)}` : t;
  if (detectarSegredos(corte).length) return '[resumo omitido: a saída contém possível segredo]';
  return corte;
}

const juntar = (stdout, stderr) => [stdout, stderr].map((s) => String(s ?? '')).filter((s) => s.trim() !== '').join('\n');

/**
 * @param {{
 *   store: { ler: Function, atualizar: Function },
 *   execFile?: (arquivo:string, args:string[], opcoes:object) => Promise<{stdout:string, stderr:string}>,
 *   resolverExecutavel?: (comando:string, opts?:object) => object,
 *   envPai?: Record<string,string>, ambiente?: (envPai:object, config:object|null) => object,
 *   timeoutMs?: number,
 * }} opcoes
 */
export function criarTestesConfirmados(opcoes = {}) {
  const { store } = opcoes;
  if (!store || typeof store.ler !== 'function' || typeof store.atualizar !== 'function') {
    throw new TypeError('criarTestesConfirmados exige `store` do harness-store');
  }
  const execFile = opcoes.execFile ?? execFileArvore;
  const resolver = opcoes.resolverExecutavel ?? resolverPadrao;
  const envPai = opcoes.envPai ?? process.env;
  const ambiente = opcoes.ambiente ?? ambienteDoTeste;
  const timeoutMs = opcoes.timeoutMs ?? TIMEOUT_PADRAO_MS;

  async function lerConfig() {
    const texto = await store.ler('config.json');
    if (texto === null) return null;
    return JSON.parse(texto);
  }

  function chavesConfirmadas(config) {
    const chaves = new Set();
    for (const c of [...(config?.testes_padrao ?? []), ...(config?.testes_permitidos ?? [])]) {
      try { chaves.add(chave(tokenizarComando(c))); } catch { /* entrada inválida na config não confirma nada */ }
    }
    return chaves;
  }

  /** Separa os comandos de uma tarefa; `aviso` não nulo quando falta confirmação do usuário. */
  async function classificar(comandos) {
    const confirmadas = chavesConfirmadas(await lerConfig());
    const confirmados = [];
    const naoConfirmados = [];
    const recusados = [];
    for (const comando of comandos ?? []) {
      try {
        if (confirmadas.has(chave(tokenizarComando(comando)))) confirmados.push(comando);
        else naoConfirmados.push(comando);
      } catch (e) {
        if (!(e instanceof ErroComando)) throw e;
        recusados.push({ comando, codigo: e.codigo, erro: e.message });
      }
    }
    const aviso = naoConfirmados.length || recusados.length ? 'teste não confirmado' : null;
    return { confirmados, naoConfirmados, recusados, aviso };
  }

  /**
   * Acrescenta o comando a `testes_permitidos`. Só com `confirmar === true` (ação do usuário na
   * tela); o modelo propõe, nunca confirma. Idempotente pelo argv.
   */
  async function confirmar(comando, { confirmar: ok } = {}) {
    const argv = tokenizarComando(comando);
    if (ok !== true) {
      throw new ErroComando('comando de teste novo exige confirmação explícita do usuário', { codigo: 'confirmacao_obrigatoria' });
    }
    let gravou = false;
    await store.atualizar(async ({ ler }) => {
      const texto = await ler('config.json');
      if (texto === null) {
        throw new ErroComando('config.json ausente: inicialize o harness antes de confirmar testes', { codigo: 'sem_config' });
      }
      const config = JSON.parse(texto);
      if (chavesConfirmadas(config).has(chave(argv))) return [];
      gravou = true;
      return [['config.json', { ...config, testes_permitidos: [...(config.testes_permitidos ?? []), comando.trim()] }]];
    });
    return { comando, gravado: gravou };
  }

  /**
   * Roda um comando confirmado no `cwd` (worktree da tarefa). Nunca lança por código de saída:
   * devolve `{ comando, codigo, resumo }` no formato de `validacao.testes[]`.
   */
  async function executar(comando, { cwd } = {}) {
    const argv = tokenizarComando(comando);
    if (typeof cwd !== 'string' || cwd === '') throw new TypeError('executar exige `cwd`');
    const config = await lerConfig();
    if (!chavesConfirmadas(config).has(chave(argv))) {
      throw new ErroComando('comando de teste não confirmado pelo usuário: confirme na tela antes de rodar',
        { codigo: 'teste_nao_confirmado', detalhes: [comando] });
    }
    const env = ambiente(envPai, config);
    const alvo = resolver(argv[0], { env: envPai });
    if (!alvo?.ok) {
      throw new ErroComando(`executável do teste recusado: ${alvo?.erro ?? 'não resolvido'}`,
        { codigo: alvo?.codigo === 'nao_encontrado' ? 'nao_encontrado' : 'comando_recusado', detalhes: alvo?.detalhes });
    }
    const args = [...(alvo.args ?? []), ...argv.slice(1)];
    try {
      const { stdout, stderr } = await execFile(alvo.comando, args, {
        cwd, env, shell: false, windowsHide: true, timeout: timeoutMs, maxBuffer: LIMITE_SAIDA, encoding: 'utf8',
      });
      return { comando, codigo: 0, resumo: resumir(juntar(stdout, stderr)) };
    } catch (e) {
      let codigo;
      let extra = '';
      if (Number.isInteger(e?.code) && e.code !== 0) codigo = e.code;
      else if (e?.killed || e?.signal) { codigo = 124; extra = `tempo esgotado ou processo encerrado (${e?.signal ?? 'kill'})`; }
      else if (e?.code === 'ENOENT') { codigo = 127; extra = `executável não encontrado: ${argv[0]}`; }
      else { codigo = 1; extra = String(e?.message ?? e); }
      return { comando, codigo, resumo: resumir(juntar(juntar(e?.stdout, e?.stderr), extra)) };
    }
  }

  return { classificar, confirmar, executar };
}
