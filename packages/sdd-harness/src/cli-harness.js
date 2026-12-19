// Subcomandos `tarefa`, `memoria fato` e `harness` (T037; RF-126, RNF-109).
// A CLI é cliente fino dos módulos do harness-ui: nada grava em `.harness/` sem passar pela
// API do store. Ela nunca é o agente principal (`ehPrincipal` sempre falso), então nunca grava
// `concluida`. Dentro de um worktree o plano de controle é o do checkout principal.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const DIR_PACOTE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = (m) => import(pathToFileURL(join(DIR_PACOTE, 'dist', 'harness-ui', 'src', m)).href);
const MAX_LINHAS_HANDOFF = 200;

// ação -> { para, ator (coluna "quem" da tabela de estados) }
const ACOES = Object.freeze({
  iniciar: { para: 'em_andamento', ator: 'harness' },
  validar: { para: 'em_validacao', ator: 'agente' },
  devolver: { para: 'pendente', ator: 'harness' },
  bloquear: { para: 'bloqueada', ator: 'agente' },
  reprovar: { para: 'reprovada', ator: 'harness' },
  retomar: { para: 'em_andamento', ator: 'harness' },
});

class ErroCli extends Error {
  constructor(mensagem, codigo = 'uso') {
    super(mensagem);
    this.codigo = codigo;
  }
}

/** Raiz do checkout principal, a partir de qualquer worktree (`git rev-parse --git-common-dir`). */
export async function localizarRaizPrincipal(cwd) {
  let saida;
  try {
    ({ stdout: saida } = await execFileP('git', ['rev-parse', '--git-common-dir'], {
      cwd, shell: false, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    }));
  } catch {
    throw new ErroCli('fora de um repositório git: não há plano de controle (.harness/) para localizar', 'sem_repositorio');
  }
  return dirname(resolve(cwd, saida.trim()));
}

function lerFlags(lista, { booleanas = [] } = {}) {
  const flags = {};
  const posicionais = [];
  for (let i = 0; i < lista.length; i++) {
    const a = lista[i];
    if (!a.startsWith('--')) { posicionais.push(a); continue; }
    const nome = a.slice(2);
    if (booleanas.includes(nome)) { flags[nome] = true; continue; }
    if (lista[i + 1] === undefined || lista[i + 1].startsWith('--')) throw new ErroCli(`flag sem valor: ${a}`);
    flags[nome] = lista[++i];
  }
  return { flags, posicionais };
}

async function contexto(cwd) {
  const raiz = await localizarRaizPrincipal(cwd);
  const dirHarness = join(raiz, '.harness');
  const { criarAuditoria } = await UI('auditoria.js');
  const { criarStore } = await UI('harness-store/index.js');
  const auditoria = criarAuditoria({ dirHarness, dono: 'cli' });
  // `auditarSobLock` (nunca `acrescentar`, que tomaria o lock já em mãos).
  const store = criarStore({ dirHarness, dono: 'cli', auditar: auditoria.auditarSobLock });
  return { raiz, dirHarness, auditoria, store };
}

async function tarefa(args, cwd, io) {
  const { flags, posicionais } = lerFlags(args);
  const [id, acao] = posicionais;
  if (!id || !acao) throw new ErroCli('uso: sdd-harness tarefa <id> <acao> (iniciar|validar|devolver|bloquear|reprovar|retomar)');
  if (acao === 'concluir') {
    throw new ErroCli('a CLI nunca grava `concluida`: só o agente principal conclui, com a validação (RF-124, RF-126)', 'concluir_recusado');
  }
  const regra = ACOES[acao];
  if (!regra) throw new ErroCli(`ação desconhecida: ${acao}. Use: ${Object.keys(ACOES).join(', ')}`);

  const { dirHarness, auditoria, store } = await contexto(cwd);
  const { criarPlano } = await UI('plano.js');
  const { criarTarefas } = await UI('tarefas.js');
  const tarefas = criarTarefas({
    store, plano: criarPlano({ store }), auditar: auditoria.acrescentar, dirHarness, ehPrincipal: () => false,
  });

  const extra = { ator: regra.ator, por: flags.por ?? `cli:${acao}`, motivo: flags.motivo ?? acao };
  if (flags.agente || flags.modelo) {
    if (!flags.agente || !flags.modelo) throw new ErroCli('informe --agente e --modelo juntos');
    extra.responsavel = { agente: flags.agente, modelo: flags.modelo };
  }
  if (acao === 'bloquear') {
    if (!flags.motivo) throw new ErroCli('bloquear exige --motivo');
    extra.bloqueio = { motivo: flags.motivo, desde: new Date().toISOString() };
  }
  if (acao === 'devolver') {
    if (!flags.handoff) throw new ErroCli('devolver exige --handoff <arquivo> (contrato do handoff.md)');
    const texto = readFileSync(resolve(cwd, flags.handoff), 'utf8');
    const linhas = texto.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').length;
    if (linhas > MAX_LINHAS_HANDOFF) {
      throw new ErroCli(`handoff com ${linhas} linhas: acima de ${MAX_LINHAS_HANDOFF}; resuma antes de gravar (RNF-109)`, 'handoff_grande');
    }
    await store.escrever('handoff.md', texto);
  }
  const t = await tarefas.transicionar(id, regra.para, extra);
  io.out(`${JSON.stringify({ id: t.id, status: t.status, responsavel: t.responsavel })}\n`);
}

async function memoriaFato(args, cwd, io) {
  const { flags } = lerFlags(args);
  const { criarMemoria } = await UI('memoria.js');
  const { store } = await contexto(cwd);
  await criarMemoria({ store }).registrarFato({
    slug: flags.slug, titulo: flags.titulo, tipo: flags.tipo, fonte: flags.fonte,
    data: flags.data ?? new Date().toISOString().slice(0, 10), autor: flags.autor,
    substitui: flags.substitui, corpo: flags.corpo, resumo: flags.resumo,
  });
  io.out(`fato registrado: ${flags.slug}\n`);
}

function arquivosDe(dir, prefixo = '') {
  const saida = [];
  for (const nome of readdirSync(dir)) {
    const rel = prefixo ? `${prefixo}/${nome}` : nome;
    if (statSync(join(dir, nome)).isDirectory()) saida.push(...arquivosDe(join(dir, nome), rel));
    else saida.push(rel);
  }
  return saida;
}

async function harness(args, cwd, io) {
  const [sub, ...resto] = args;
  const { flags } = lerFlags(resto, { booleanas: ['confirmar'] });
  if (sub === 'iniciar') {
    if (flags.confirmar !== true) throw new ErroCli('a inicialização de .harness/ exige --confirmar', 'confirmacao_necessaria');
    const { inicializarHarness } = await UI('inicializar-harness.js');
    const raiz = await localizarRaizPrincipal(cwd);
    const { auditoria } = await contexto(cwd).catch(() => ({}));
    const dirModelos = [join(DIR_PACOTE, 'modelos', 'harness'), join(DIR_PACOTE, '..', '..', 'modelos', 'harness')].find(existsSync);
    const r = await inicializarHarness({ raiz, confirmar: true, auditar: auditoria?.auditarSobLock, ...(dirModelos ? { dirModelos } : {}) });
    io.out(`${JSON.stringify(r)}\n`);
    return;
  }
  if (sub === 'validar') {
    const { dirHarness } = await contexto(cwd);
    if (!existsSync(dirHarness)) throw new ErroCli('.harness/ não existe: rode `sdd-harness harness iniciar --confirmar`', 'sem_harness');
    const { validarArquivo, ehInterno } = await UI('harness-store/contrato.js');
    const desvios = [];
    for (const rel of arquivosDe(dirHarness)) {
      if (ehInterno(rel)) continue;
      desvios.push(...validarArquivo(rel, readFileSync(join(dirHarness, ...rel.split('/')))));
    }
    if (desvios.length) {
      throw new ErroCli(`.harness/ fora do contrato:\n${desvios.map((d) => `- ${d.arquivo} ${d.campo} ${d.regra}`).join('\n')}`, 'contrato');
    }
    io.out('.harness/ dentro do contrato\n');
    return;
  }
  throw new ErroCli('uso: sdd-harness harness <iniciar --confirmar|validar>');
}

/** Executa o subcomando e devolve o código de saída. */
export async function executarCli(comando, args, { cwd = process.cwd(), io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) } } = {}) {
  try {
    if (comando === 'tarefa') await tarefa(args, cwd, io);
    else if (comando === 'memoria') {
      if (args[0] !== 'fato') throw new ErroCli('uso: sdd-harness memoria fato --slug ... --titulo ... --tipo ... --fonte ... --autor ...');
      await memoriaFato(args.slice(1), cwd, io);
    } else if (comando === 'harness') await harness(args, cwd, io);
    else throw new ErroCli(`subcomando desconhecido: ${comando}`);
    return 0;
  } catch (e) {
    io.err(`erro${e?.codigo ? ` (${e.codigo})` : ''}: ${e?.message ?? e}\n`);
    return e instanceof ErroCli && e.codigo === 'uso' ? 2 : 1;
  }
}
