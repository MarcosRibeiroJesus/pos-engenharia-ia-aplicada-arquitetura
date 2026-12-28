#!/usr/bin/env node
// Gravador das saídas reais dos CLIs de agentes (F1, T010). Fica fora do dist/ e do pacote publicado.
//
// Roda um CLI com um prompt inofensivo, num diretório descartável, sempre por execFile sem shell,
// sanitiza a saída (e-mail, ids de conta, caminhos do usuário e tokens viram marcadores) e grava
// { origem, versaoCli, argv, stdout, stderr, codigo } em <destino>/<agente>/<cenario>.json.
// Antes de escrever, o detector reexamina o registro: se sobrar qualquer dado sensível, nada é gravado.
//
// Uso:
//   node scripts/gravar-cli.js --agente claude --cenario ok --executavel <caminho> \
//     [--cwd <repo-descartavel>] [--destino <dir>] [--origem real|sintetica] -- -p {PROMPT} --output-format json
// O marcador {PROMPT} é trocado pelo PROMPT_INOFENSIVO; argv sem ele é recusado.
import { execFile as execFileNode } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const PROMPT_INOFENSIVO = 'Responda apenas com a palavra ok. Não leia, crie nem altere arquivos.';
export const MARCADOR_PROMPT = '{PROMPT}';
export const ORIGENS = Object.freeze(['real', 'sintetica']);

const AQUI = dirname(fileURLToPath(import.meta.url));
export const DESTINO_PADRAO = resolve(AQUI, '..', '..', '..', 'apps', 'harness-ui', 'test', 'fixtures', 'cli');

const NOME_SEGURO = /^[a-z0-9][a-z0-9_-]*$/;

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Variantes de um caminho como aparecem em saídas: separador original, barra normal e JSON escapado.
function variantesDeCaminho(caminho) {
  if (!caminho) return [];
  const partes = caminho.split(/[\\/]+/).filter(Boolean);
  const prefixo = caminho.startsWith('/') ? '/' : '';
  const variantes = new Set([
    caminho,
    prefixo + partes.join('/'),
    prefixo + partes.join('\\'),
    prefixo + partes.join('\\\\'),
  ]);
  return [...variantes].sort((a, b) => b.length - a.length);
}

const TOKENS = [
  /\bsk-ant-[A-Za-z0-9_-]{10,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bA(?:KIA|SIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

// Cada categoria troca o que encontra por um marcador e é idempotente sobre o texto já sanitizado:
// o detector usa a mesma regra (categoria com efeito = dado sensível presente).
const CATEGORIAS = [
  {
    nome: 'token',
    aplicar(texto) {
      let out = texto;
      for (const re of TOKENS) out = out.replace(re, '<TOKEN>');
      out = out.replace(/(Bearer\s+)(?!<)[A-Za-z0-9._~+/-]{16,}=*/g, '$1<TOKEN>');
      out = out.replace(
        /((?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|senha)["']?\s*[:=]\s*["']?)(?!<)[^\s"',]{8,}/gi,
        '$1<TOKEN>',
      );
      return out;
    },
  },
  {
    nome: 'email',
    aplicar: (texto) => texto.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<EMAIL>'),
  },
  {
    nome: 'id_conta',
    aplicar(texto) {
      let out = texto.replace(
        /("(?:account[_-]?(?:id|uuid)|accountId|org(?:anization)?[_-]?(?:id|uuid)|orgId|organizationId|user[_-]?(?:id|uuid)|userId|login|username)"\s*:\s*")([^"<][^"]*)"/gi,
        '$1<ID_CONTA>"',
      );
      out = out.replace(/(Logged in to \S+ (?:account|as) )([^\s<(]+)/g, '$1<ID_CONTA>');
      out = out.replace(/(?<![\d.])\d{12}(?![\d.])/g, '<ID_CONTA>');
      return out;
    },
  },
  {
    nome: 'home',
    aplicar(texto, ctx) {
      let out = texto;
      for (const v of variantesDeCaminho(ctx.home)) {
        out = out.replace(new RegExp(escaparRegex(v), 'gi'), '<HOME>');
      }
      out = out.replace(/[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)[^\\/"'\s:<>]+/gi, '<HOME>');
      out = out.replace(/\/(?:home|Users)\/[^/"'\s:<>]+/g, '<HOME>');
      return out;
    },
  },
  {
    nome: 'usuario',
    aplicar(texto, ctx) {
      if (!ctx.usuario || ctx.usuario.length < 3) return texto;
      const re = new RegExp(`(?<![A-Za-z0-9_-])${escaparRegex(ctx.usuario)}(?![A-Za-z0-9_-])`, 'gi');
      return texto.replace(re, '<USUARIO>');
    },
  },
];

function contextoPadrao(ctx = {}) {
  let usuario = ctx.usuario;
  if (usuario === undefined) {
    try {
      usuario = userInfo().username;
    } catch {
      usuario = '';
    }
  }
  return { home: ctx.home ?? homedir(), usuario };
}

export function sanitizar(texto, ctx) {
  const c = contextoPadrao(ctx);
  return CATEGORIAS.reduce((acc, cat) => cat.aplicar(acc, c), String(texto ?? ''));
}

export function encontrarSensiveis(texto, ctx) {
  const c = contextoPadrao(ctx);
  const s = String(texto ?? '');
  return CATEGORIAS.filter((cat) => cat.aplicar(s, c) !== s).map((cat) => cat.nome);
}

function validarRegistro(registro) {
  const { origem, versaoCli, argv, stdout, stderr, codigo } = registro ?? {};
  if (!ORIGENS.includes(origem)) throw new Error(`origem inválida: ${origem}`);
  if (typeof versaoCli !== 'string' || !versaoCli) throw new Error('versaoCli ausente');
  if (!Array.isArray(argv) || !argv.every((a) => typeof a === 'string')) throw new Error('argv inválido');
  if (typeof stdout !== 'string' || typeof stderr !== 'string') throw new Error('stdout/stderr inválidos');
  if (codigo !== null && !Number.isInteger(codigo)) throw new Error('codigo inválido');
}

// Única porta de escrita das fixtures: recusa registro que ainda tenha dado sensível.
export function escreverFixture(caminho, registro, ctx) {
  validarRegistro(registro);
  const campos = [registro.versaoCli, registro.stdout, registro.stderr, ...registro.argv];
  const achados = [...new Set(campos.flatMap((campo) => encontrarSensiveis(campo, ctx)))];
  if (achados.length) {
    throw new Error(`saída sem sanitização não é gravada (${achados.join(', ')})`);
  }
  const { origem, versaoCli, argv, stdout, stderr, codigo } = registro;
  mkdirSync(dirname(caminho), { recursive: true });
  writeFileSync(caminho, `${JSON.stringify({ origem, versaoCli, argv, stdout, stderr, codigo }, null, 2)}\n`, 'utf8');
  return caminho;
}

function executar(execFile, arquivo, args, opcoes) {
  return new Promise((resolver, rejeitar) => {
    execFile(arquivo, args, { ...opcoes, shell: false }, (err, stdout = '', stderr = '') => {
      if (!err) return resolver({ stdout: String(stdout), stderr: String(stderr), codigo: 0 });
      if (Number.isInteger(err.code)) return resolver({ stdout: String(stdout), stderr: String(stderr), codigo: err.code });
      if (err.killed || err.signal) return resolver({ stdout: String(stdout), stderr: String(stderr), codigo: null });
      rejeitar(new Error(`CLI não executou (${err.code ?? err.message}): ${arquivo}`));
    });
  });
}

export async function gravarCenario({
  agente,
  cenario,
  argv,
  executaveis,
  execFile = execFileNode,
  destino = DESTINO_PADRAO,
  cwd,
  origem = 'real',
  argvVersao = ['--version'],
  timeoutMs = 120_000,
  home,
  usuario,
}) {
  if (typeof agente !== 'string' || !NOME_SEGURO.test(agente)) throw new Error(`agente inválido: ${agente}`);
  if (typeof cenario !== 'string' || !NOME_SEGURO.test(cenario)) throw new Error(`cenario inválido: ${cenario}`);
  if (!ORIGENS.includes(origem)) throw new Error(`origem inválida: ${origem}`);
  const executavel = executaveis?.[agente];
  if (typeof executavel !== 'string' || !executavel) throw new Error(`executável não injetado para ${agente}`);
  if (!Array.isArray(argv) || argv.filter((a) => a === MARCADOR_PROMPT).length !== 1) {
    throw new Error(`argv precisa conter ${MARCADOR_PROMPT} exatamente uma vez`);
  }

  const ctx = { home, usuario };
  const argvReal = argv.map((a) => (a === MARCADOR_PROMPT ? PROMPT_INOFENSIVO : a));
  const opcoes = { cwd, timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, windowsHide: true };

  const versao = await executar(execFile, executavel, argvVersao, opcoes);
  const versaoCli = (versao.stdout.trim() || versao.stderr.trim()).split(/\r?\n/)[0] || 'desconhecida';
  const saida = await executar(execFile, executavel, argvReal, opcoes);

  const registro = {
    origem,
    versaoCli: sanitizar(versaoCli, ctx),
    argv: argvReal.map((a) => sanitizar(a, ctx)),
    stdout: sanitizar(saida.stdout, ctx),
    stderr: sanitizar(saida.stderr, ctx),
    codigo: saida.codigo,
  };
  return escreverFixture(join(destino, agente, `${cenario}.json`), registro, ctx);
}

async function principal() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      agente: { type: 'string' },
      cenario: { type: 'string' },
      executavel: { type: 'string' },
      cwd: { type: 'string' },
      destino: { type: 'string' },
      origem: { type: 'string', default: 'real' },
    },
  });
  const caminho = await gravarCenario({
    agente: values.agente,
    cenario: values.cenario,
    argv: positionals,
    executaveis: { [values.agente]: values.executavel },
    cwd: values.cwd,
    destino: values.destino ?? DESTINO_PADRAO,
    origem: values.origem,
  });
  process.stdout.write(`gravado: ${caminho}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  });
}
