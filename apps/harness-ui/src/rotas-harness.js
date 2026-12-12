// Rotas do domínio do harness no servidor (RF-104, RF-108, RF-112, RF-123, RNF-103).
// Tudo passa pela API do harness-store: `auditar` do store é `auditarSobLock` (nunca `acrescentar`,
// que travaria no lock); as tarefas auditam fora do lock, com `acrescentar`. A raiz vem do projeto
// ativo a cada pedido, então trocar de projeto nunca reaproveita store de outro. Ler nunca cria
// `.harness/`: só `POST /api/harness/inicializar` com `confirmar: true` cria.
// Erros estruturados viram 4xx coerentes; só o que não é erro do domínio vira 500 genérico.
import { existsSync, promises as fs } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { detectarSegredos, PADROES } from './harness-store/segredos.js';
import { criarStore } from './harness-store/index.js';
import { chavesDuplicadas, ehInterno, validarArquivo } from './harness-store/contrato.js';
import { criarAuditoria, CAMINHO_AUDITORIA } from './auditoria.js';
import { criarPlano } from './plano.js';
import { criarMemoria } from './memoria.js';
import { criarTarefas } from './tarefas.js';
import { inicializarHarness } from './inicializar-harness.js';
import { criarIntegracao } from './integracao.js';
import { rota } from './tabela-rotas.js';

const DONO = 'servidor-ui';
const LIMITE_CORPO = 256 * 1024;
const ATORES_HTTP = ['usuario', 'harness']; // `principal` e `agente` não chegam por HTTP (RF-126)
const CAMPOS_CONFIG = ['agentes', 'fallback', 'papeis', 'testes_padrao', 'testes_permitidos'];
const ARQ_PLANO = { spec: 'gravarSpec', plano: 'gravarPlano', grill: 'gravarGrill' };

const STATUS_POR_CODIGO = {
  caminho_invalido: 400, confirmacao_necessaria: 400, arquivo_invalido: 400, etapa_invalida: 400,
  validacao: 400, proveniencia: 400, id_invalido: 400, motivo_obrigatorio: 400, bloqueio_obrigatorio: 400,
  json_invalido: 400, corpo_invalido: 400, ator_invalido: 400, campo_desconhecido: 400, fora_do_projeto: 400,
  contrato: 422, fora_do_contrato: 422, segredo_detectado: 422, auditoria_so_acrescimo: 422, chave_duplicada: 422,
  nao_encontrada: 404, fato_inexistente: 404, substitui_inexistente: 404,
  lock_ocupado: 409, nao_inicializado: 409, plano_incompleto: 409, sem_revisao: 409, sem_aprovacao: 409,
  sem_responsavel: 409, sem_handoff: 409, transicao_invalida: 409, ator_nao_permitido: 409, ja_existe: 409,
  slug_existente: 409, validacao_insuficiente: 409, plano_alterado: 409, apontadores_corrompidos: 409,
  escrita_falhou: 503,
  comando_recusado: 400, confirmacao_obrigatoria: 400, agente_invalido: 400,
  sem_config: 409, teste_nao_confirmado: 409, agente_ocupado: 409, sem_adaptador: 409, caminho_longo: 409,
  agente_nao_selecionado: 409, nada_em_execucao: 409, sem_worktree: 409, sem_projeto_ativo: 409,
  worktree_falhou: 503,
};

const LIMITE_LEITURA = 64 * 1024;

/** Texto para a tela: segredo detectado vira `[REDIGIDO]`; se sobrar achado, o conteúdo inteiro é omitido. */
export function protegerTexto(texto) {
  if (detectarSegredos(texto).length === 0) return { texto };
  let limpo = texto;
  for (const p of PADROES) if (p.regex) limpo = limpo.replace(p.regex, '[REDIGIDO]');
  if (detectarSegredos(limpo).length > 0) return { texto: '[conteúdo omitido: contém segredo]', redigido: true };
  return { texto: limpo, redigido: true };
}

export class ErroRota extends Error {
  constructor(mensagem, codigo, status) {
    super(mensagem);
    this.name = 'ErroRota';
    this.codigo = codigo;
    this.status = status;
  }
}

/** `{ status, corpo }` de qualquer erro; só erro sem `codigo` vira 500 genérico (sem vazar mensagem). */
export function traduzirErro(e) {
  if (e instanceof ErroRota) return { status: e.status, corpo: { erro: e.message, codigo: e.codigo, retentavel: false } };
  if (e?.name === 'ApontadoresCorrompidos') {
    return { status: 409, corpo: { erro: e.message, codigo: 'apontadores_corrompidos', retentavel: false } };
  }
  if (typeof e?.codigo === 'string') {
    const corpo = typeof e.corpo === 'function' ? e.corpo() : { erro: e.message, codigo: e.codigo, retentavel: Boolean(e.retentavel) };
    return { status: STATUS_POR_CODIGO[e.codigo] ?? 422, corpo };
  }
  return { status: 500, corpo: { erro: 'erro interno', codigo: 'interno', retentavel: false } };
}

function lerTexto(req) {
  return new Promise((ok, erro) => {
    const pedacos = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > LIMITE_CORPO) { erro(new ErroRota('corpo muito grande', 'corpo_invalido', 413)); req.destroy(); return; }
      pedacos.push(c);
    });
    req.on('end', () => ok(Buffer.concat(pedacos).toString('utf8')));
    req.on('error', erro);
  });
}

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export async function lerCorpo(req) {
  const texto = await lerTexto(req);
  if (texto.trim() === '') return { texto, corpo: {} };
  let corpo;
  try { corpo = JSON.parse(texto); } catch { throw new ErroRota('JSON inválido', 'json_invalido', 400); }
  if (!ehObjeto(corpo)) throw new ErroRota('o corpo precisa ser um objeto JSON', 'corpo_invalido', 400);
  return { texto, corpo };
}

/** Percorre `.harness/` e confere cada arquivo com o contrato (a auditoria tem leitura própria). */
async function desviosDosArquivos(dirHarness) {
  const desvios = [];
  const st = await fs.lstat(dirHarness);
  if (st.isSymbolicLink()) return [{ arquivo: '.harness', campo: '', regra: 'link_simbolico' }];
  async function andar(rel) {
    const entradas = await fs.readdir(join(dirHarness, ...(rel ? rel.split('/') : [])), { withFileTypes: true });
    for (const ent of entradas) {
      const caminho = rel ? `${rel}/${ent.name}` : ent.name;
      if (ehInterno(caminho) || ehInterno(`${caminho}/`)) continue;
      if (ent.isSymbolicLink()) { desvios.push({ arquivo: caminho, campo: '', regra: 'link_simbolico' }); continue; }
      if (ent.isDirectory()) { await andar(caminho); continue; }
      if (caminho === CAMINHO_AUDITORIA) continue;
      const dados = await fs.readFile(join(dirHarness, ...caminho.split('/')));
      desvios.push(...validarArquivo(caminho, dados));
      if (caminho === 'config.json') {
        for (const campo of chavesDuplicadas(dados.toString('utf8'))) desvios.push({ arquivo: caminho, campo, regra: 'chave_duplicada' });
      }
    }
  }
  await andar('');
  return desvios;
}

/** Rotas deste módulo (T081): o servidor só despacha o que está aqui. */
export const ROTAS = Object.freeze([
  rota('GET', '/api/harness'),
  rota('GET', '/api/harness/plano'),
  rota('GET', '/api/harness/tarefas'),
  rota('GET', '/api/harness/handoff'),
  rota('GET', '/api/harness/memoria/usa-sqlite', /^\/api\/harness\/memoria\/[a-z0-9-]{3,60}$/),
  rota('POST', '/api/harness/inicializar'),
  rota('POST', '/api/harness/config'),
  rota('POST', '/api/harness/memoria'),
  rota('POST', '/api/harness/memoria/arquivar'),
  rota('POST', '/api/harness/plano/spec', /^\/api\/harness\/plano\/(spec|plano|grill)$/),
  rota('POST', '/api/harness/plano/revisao'),
  rota('POST', '/api/harness/plano/pular'),
  rota('POST', '/api/harness/plano/aprovar'),
  rota('POST', '/api/harness/tarefas'),
  rota('POST', '/api/tarefas/T-001/integrar', /^\/api\/tarefas\/T-[0-9]{3,5}\/integrar$/),
  rota('POST', '/api/harness/tarefas/T-001/transicao', /^\/api\/harness\/tarefas\/T-[0-9]{3,5}\/transicao$/),
]);

/**
 * @param {{ obterRaiz: () => string, git?: Function, agora?: () => number,
 *   integracao?: { gitHarness?: Function, gh?: Function, remoto?: string, obterBase?: Function, avisar?: Function } }} opcoes
 * @returns {(ctx: {req, res, rota: string, metodo: string, enviarJson: Function}) => Promise<boolean>}
 */
export function criarRotasHarness({ obterRaiz, git, agora, integracao = {} } = {}) {
  if (typeof obterRaiz !== 'function') throw new TypeError('criarRotasHarness exige `obterRaiz`');

  function contexto() {
    const raiz = obterRaiz();
    const dirHarness = join(raiz, '.harness');
    const auditoria = criarAuditoria({ dirHarness, dono: DONO, ...(git ? { git } : {}), ...(agora ? { agora } : {}) });
    const store = criarStore({ dirHarness, dono: DONO, auditar: auditoria.auditarSobLock, ...(agora ? { agora } : {}) });
    const plano = criarPlano({ store, ...(agora ? { agora } : {}) });
    const lerConfig = async () => {
      const t = await store.ler('config.json');
      if (t === null) return null;
      try { return JSON.parse(t); } catch { return null; }
    };
    const ehPrincipal = async ({ agente, modelo } = {}) => {
      const p = (await lerConfig())?.papeis?.principal;
      return Boolean(p) && p.agente === agente && p.modelo === modelo;
    };
    const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal, ...(agora ? { agora } : {}) });
    return { raiz, dirHarness, existe: existsSync(dirHarness), auditoria, store, plano, memoria: criarMemoria({ store }), tarefas, lerConfig };
  }

  const exigirInicializado = (c) => {
    if (!c.existe) throw new ErroRota('o projeto ainda não tem .harness/: inicialize com confirmação', 'nao_inicializado', 409);
  };

  async function estado(c) {
    if (!c.existe) return { inicializado: false, raiz: c.raiz };
    const [arquivos, aud, aprovacao, tarefas, memoriaIndice, config] = await Promise.all([
      desviosDosArquivos(c.dirHarness),
      c.auditoria.ler({ conferirHead: true }),
      c.plano.situacaoAprovacao(),
      c.tarefas.listar(),
      c.store.ler('memory/INDEX.md'),
      c.lerConfig(),
    ]);
    return {
      inicializado: true, raiz: c.raiz, config,
      desvios: [...arquivos, ...aud.desvios],
      aprovacao, tarefas, memoriaIndice,
      auditoria: { total: aud.eventos.length, recentes: aud.eventos.slice(-20) },
    };
  }

  async function gravarConfig(c, req) {
    exigirInicializado(c);
    const { texto, corpo } = await lerCorpo(req);
    const dup = chavesDuplicadas(texto);
    if (dup.length) {
      throw Object.assign(new ErroRota(`chave repetida na configuração: ${dup.join(', ')}`, 'chave_duplicada', 422), { detalhes: dup });
    }
    const extras = Object.keys(corpo).filter((k) => !CAMPOS_CONFIG.includes(k));
    if (extras.length) throw new ErroRota(`campo não editável: ${extras.join(', ')}`, 'campo_desconhecido', 400);
    const atual = await c.lerConfig();
    if (!atual) throw new ErroRota('config.json ilegível: corrija antes de editar', 'contrato', 422);
    await c.store.escrever('config.json', { ...atual, ...corpo });
    return { ok: true, config: await c.lerConfig() };
  }

  async function tratar({ req, res, rota, metodo, enviarJson }) {
    let m;
    try {
      if (metodo === 'GET' && rota === '/api/harness') { enviarJson(res, 200, await estado(contexto())); return true; }
      if (metodo === 'GET' && rota === '/api/harness/plano') {
        const c = contexto();
        exigirInicializado(c);
        const e = await c.plano.estado();
        enviarJson(res, 200, { ...e, aprovacao: await c.plano.situacaoAprovacao() });
        return true;
      }
      if (metodo === 'GET' && rota === '/api/harness/tarefas') {
        const c = contexto();
        exigirInicializado(c);
        enviarJson(res, 200, { tarefas: await c.tarefas.listar() });
        return true;
      }
      // Leitura do corpo de um fato (H6.d): o slug passa por lista de permissão estreita (a mesma do registro),
      // o caminho resolvido tem de ficar em `memory/` e o texto sai com limite de tamanho e sem segredo.
      if (metodo === 'GET' && (m = /^\/api\/harness\/memoria\/([a-z0-9-]{3,60})$/.exec(rota))) {
        const c = contexto();
        exigirInicializado(c);
        const pasta = resolve(c.dirHarness, 'memory');
        const alvo = resolve(pasta, `${m[1]}.md`);
        if (!alvo.startsWith(pasta + sep)) throw new ErroRota('slug inválido', 'validacao', 400);
        const texto = await c.store.ler(`memory/${m[1]}.md`);
        if (texto === null) throw new ErroRota('fato não encontrado', 'nao_encontrado', 404);
        if (Buffer.byteLength(texto, 'utf8') > LIMITE_LEITURA) throw new ErroRota('fato maior que o limite de leitura', 'grande_demais', 413);
        enviarJson(res, 200, { slug: m[1], ...protegerTexto(texto) });
        return true;
      }
      // Handoff atual (H6.c e H6.d): o arquivo único `.harness/handoff.md` que a máquina de troca grava.
      if (metodo === 'GET' && rota === '/api/harness/handoff') {
        const c = contexto();
        exigirInicializado(c);
        const texto = await c.store.ler('handoff.md');
        if (texto === null) { enviarJson(res, 200, { existe: false }); return true; }
        const cortado = Buffer.byteLength(texto, 'utf8') > LIMITE_LEITURA;
        const base = cortado ? Buffer.from(texto, 'utf8').subarray(0, LIMITE_LEITURA).toString('utf8') : texto;
        enviarJson(res, 200, { existe: true, ...(cortado ? { truncado: true } : {}), ...protegerTexto(base) });
        return true;
      }
      if (metodo !== 'POST') return false;

      if (rota === '/api/harness/inicializar') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        const r = await inicializarHarness({ raiz: c.raiz, confirmar: corpo.confirmar, auditar: c.auditoria.auditarSobLock });
        enviarJson(res, 200, r);
        return true;
      }
      if (rota === '/api/harness/config') {
        enviarJson(res, 200, await gravarConfig(contexto(), req));
        return true;
      }
      if (rota === '/api/harness/memoria') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        exigirInicializado(c);
        await c.memoria.registrarFato(corpo);
        enviarJson(res, 200, { ok: true, slug: corpo.slug });
        return true;
      }
      if (rota === '/api/harness/memoria/arquivar') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        exigirInicializado(c);
        await c.memoria.arquivarFato(corpo.slug);
        enviarJson(res, 200, { ok: true });
        return true;
      }
      if ((m = /^\/api\/harness\/plano\/(spec|plano|grill)$/.exec(rota))) {
        const { corpo } = await lerCorpo(req);
        if (typeof corpo.texto !== 'string') throw new ErroRota('informe `texto` (string)', 'validacao', 400);
        const c = contexto();
        exigirInicializado(c);
        await c.plano[ARQ_PLANO[m[1]]](corpo.texto);
        enviarJson(res, 200, { ok: true });
        return true;
      }
      if (rota === '/api/harness/plano/revisao') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        exigirInicializado(c);
        await c.plano.gravarRevisao(corpo.revisao ?? corpo);
        enviarJson(res, 200, { ok: true });
        return true;
      }
      if (rota === '/api/harness/plano/pular') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        exigirInicializado(c);
        await c.plano.pular(corpo.etapa);
        enviarJson(res, 200, { ok: true, aprovacao: await c.plano.situacaoAprovacao() });
        return true;
      }
      if (rota === '/api/harness/plano/aprovar') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        exigirInicializado(c);
        await c.plano.aprovar(corpo);
        enviarJson(res, 200, { ok: true, aprovacao: await c.plano.situacaoAprovacao() });
        return true;
      }
      if (rota === '/api/harness/tarefas') {
        const { corpo } = await lerCorpo(req);
        const c = contexto();
        exigirInicializado(c);
        enviarJson(res, 200, await c.tarefas.criar(corpo));
        return true;
      }
      // Repetir o passo pós-conclusão (T074, RF-130, R2-02). Sem corpo: ninguém escolhe branch, remoto
      // ou commit pela rota; tudo vem da tarefa validada e da configuração do servidor. Não há rota de merge.
      if ((m = /^\/api\/tarefas\/(T-[0-9]{3,5})\/integrar$/.exec(rota))) {
        const { corpo } = await lerCorpo(req);
        if (Object.keys(corpo).length) throw new ErroRota('esta rota não aceita campos no corpo', 'validacao', 400);
        const c = contexto();
        exigirInicializado(c);
        const r = await criarIntegracao({ ...integracao, store: c.store, tarefas: c.tarefas, plano: c.plano, auditoria: c.auditoria, repo: c.raiz })
          .integrar(m[1], { origem: 'repetir' });
        enviarJson(res, 200, r);
        return true;
      }
      if ((m = /^\/api\/harness\/tarefas\/(T-[0-9]{3,5})\/transicao$/.exec(rota))) {
        const { corpo } = await lerCorpo(req);
        const ator = corpo.ator ?? 'usuario';
        if (!ATORES_HTTP.includes(ator)) throw new ErroRota(`ator inválido para esta rota (aceitos: ${ATORES_HTTP.join(', ')})`, 'ator_invalido', 400);
        const c = contexto();
        exigirInicializado(c);
        const { para, motivo, responsavel, validacao, bloqueio } = corpo;
        enviarJson(res, 200, await c.tarefas.transicionar(m[1], para, { ator, motivo, responsavel, validacao, bloqueio }));
        return true;
      }
      return false;
    } catch (e) {
      const { status, corpo } = traduzirErro(e);
      enviarJson(res, status, corpo);
      return true;
    }
  }

  return tratar;
}
