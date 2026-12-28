// Rotas da sessão do agente principal (T056, RF-109, RF-110, RF-114, RF-117, RNF-103), delegadas pelo
// servidor depois do gate de token. Cada rota é uma casca fina sobre os módulos já testados:
// chat e contexto (sessao-principal), grill e geração (grill), revisão (revisao), quebra (quebra-tarefas)
// e aprovação/pulo (plano). Pontos que não se negociam:
// - a revisão do plano roda em SESSÃO NOVA (sem o session_id do chat e sem gravar no chat), para o
//   revisor não herdar o raciocínio de quem escreveu o plano (independência, tarefa 4.6 da prova);
// - a pergunta pendente do grill e as respostas ficam no estado local do projeto, para sobreviver a
//   reinício do servidor (o `plan/grill.md` é só a vitrine legível);
// - aprovar só com `confirmar === true` (booleano literal) vindo do usuário pela rota;
// - erro do motor (valor com `categoria` e `retentavel`) vira status coerente com mensagem fixa, sem
//   vazar texto interno; o que não for erro do domínio vira 500 genérico.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { criarStore } from './harness-store/index.js';
import { criarAuditoria } from './auditoria.js';
import { criarPlano } from './plano.js';
import { criarTarefas } from './tarefas.js';
import { criarSessaoPrincipal } from './sessao-principal.js';
import { criarGrill } from './grill.js';
import { criarRevisor } from './revisao.js';
import { criarQuebrador } from './quebra-tarefas.js';
import { criarMotorCli } from './motor-chat/motor-cli.js';
import { traduzirErro } from './rotas-harness.js';
import { rota } from './tabela-rotas.js';

const DONO = 'servidor-ui';
const LIMITE_CORPO = 256 * 1024;

const STATUS_MOTOR = { validacao: 400, sessao_inexistente: 409, cota_esgotada: 429, autenticacao: 403, fora_do_esquema: 502 };
const MENSAGEM_MOTOR = {
  sessao_inexistente: 'a sessão do agente não existe mais; inicie uma nova conversa',
  cota_esgotada: 'a cota do agente acabou; tente depois ou troque de agente',
  autenticacao: 'o agente não está autenticado; entre pelo CLI do agente',
  fora_do_esquema: 'o agente respondeu fora do formato esperado',
};

class ErroSessao extends Error {
  constructor(mensagem, codigo, status) {
    super(mensagem);
    this.codigo = codigo;
    this.status = status;
  }
}

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function lerTexto(req) {
  return new Promise((ok, falha) => {
    const partes = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > LIMITE_CORPO) { falha(new ErroSessao('corpo muito grande', 'corpo_invalido', 413)); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    req.on('error', falha);
  });
}

async function lerCorpo(req) {
  const texto = await lerTexto(req);
  if (texto.trim() === '') return {};
  let corpo;
  try { corpo = JSON.parse(texto); } catch { throw new ErroSessao('JSON inválido', 'json_invalido', 400); }
  if (!ehObjeto(corpo)) throw new ErroSessao('o corpo precisa ser um objeto JSON', 'corpo_invalido', 400);
  return corpo;
}

/** Falha do motor (valor) -> { status, corpo } sem texto interno. `validacao` vem do nosso próprio código. */
function falhaDoMotor(r) {
  const categoria = Object.hasOwn(STATUS_MOTOR, r?.categoria) ? r.categoria : null;
  if (!categoria) return { status: 500, corpo: { erro: 'erro interno', codigo: 'interno', retentavel: false } };
  const msg = categoria === 'validacao' ? String(r.mensagem ?? 'pedido inválido') : MENSAGEM_MOTOR[categoria];
  return { status: STATUS_MOTOR[categoria], corpo: { erro: msg, codigo: categoria, retentavel: Boolean(r.retentavel) } };
}

/** Estado local descartável da sessão do revisor: nunca lê nem grava o chat, nem guarda session_id. */
const ESTADO_EFEMERO = Object.freeze({
  carregar: async () => undefined,
  salvar: async () => {},
  anexarChat: async () => {},
  lerChat: async () => [],
});

/** Rotas deste módulo (T081): o servidor só despacha o que está aqui. */
export const ROTAS = Object.freeze([
  rota('GET', '/api/sessao'),
  ...['enviar', 'contexto', 'contexto/limpar', 'grill/proxima', 'grill/responder', 'grill/pular-pergunta',
    'gerar', 'revisar', 'quebrar', 'aprovar', 'pular'].map((p) => rota('POST', `/api/sessao/${p}`)),
]);

/**
 * @param {{ obterRaiz: () => string, estadoLocal: object, motor?: object, criarMotor?: (raiz: string) => object,
 *   git?: Function, agora?: () => number }} o
 */
export function criarRotasSessao({ obterRaiz, estadoLocal, motor, criarMotor, git, agora } = {}) {
  if (typeof obterRaiz !== 'function' || !estadoLocal) throw new TypeError('criarRotasSessao exige `obterRaiz` e `estadoLocal`');
  const fabricaMotor = criarMotor ?? ((raiz) => criarMotorCli({ cwd: raiz }));
  const motores = new Map();
  const motorDe = (raiz) => {
    if (motor) return motor;
    if (!motores.has(raiz)) motores.set(raiz, fabricaMotor(raiz));
    return motores.get(raiz);
  };
  const vivas = new Map(); // `${projeto}\0${raiz}` -> { sessao, grill? }

  function contexto() {
    const projetoId = estadoLocal.ativoId();
    if (!projetoId) throw new ErroSessao('nenhum projeto ativo: ative um projeto antes', 'sem_projeto_ativo', 409);
    const raiz = obterRaiz();
    const dirHarness = join(raiz, '.harness');
    const auditoria = criarAuditoria({ dirHarness, dono: DONO, ...(git ? { git } : {}), ...(agora ? { agora } : {}) });
    const store = criarStore({ dirHarness, dono: DONO, auditar: auditoria.auditarSobLock, ...(agora ? { agora } : {}) });
    const plano = criarPlano({ store, ...(agora ? { agora } : {}) });
    const lerConfig = async () => {
      const t = await store.ler('config.json');
      try { return t === null ? null : JSON.parse(t); } catch { return null; }
    };
    const ehPrincipal = async ({ agente, modelo } = {}) => {
      const p = (await lerConfig())?.papeis?.principal;
      return Boolean(p) && p.agente === agente && p.modelo === modelo;
    };
    const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal, ...(agora ? { agora } : {}) });
    return { projetoId, raiz, dirHarness, existe: existsSync(dirHarness), plano, tarefas, lerConfig, chave: `${projetoId}\0${raiz}` };
  }

  const exigirInicializado = (c) => {
    if (!c.existe) throw new ErroSessao('o projeto ainda não tem .harness/: inicialize com confirmação', 'nao_inicializado', 409);
  };

  function sessaoViva(c) {
    let v = vivas.get(c.chave);
    if (!v) {
      v = { sessao: criarSessaoPrincipal({ motor: motorDe(c.raiz), estado: estadoLocal, projetoId: c.projetoId, raiz: c.raiz }) };
      vivas.set(c.chave, v);
    }
    return v;
  }

  async function grillVivo(c) {
    const v = sessaoViva(c);
    if (!v.grill) {
      const salvo = await estadoLocal.carregar(c.projetoId, 'sessao.json');
      v.grill = criarGrill({ sessao: v.sessao, plano: c.plano, inicial: salvo?.grill ?? null });
    }
    return v.grill;
  }

  async function persistirGrill(c, grill) {
    const salvo = (await estadoLocal.carregar(c.projetoId, 'sessao.json')) ?? {};
    await estadoLocal.salvar(c.projetoId, 'sessao.json', { ...salvo, grill: grill.estado() });
  }

  async function revisorIndependente(c) {
    const p = (await c.lerConfig())?.papeis?.principal;
    const sessaoNova = criarSessaoPrincipal({ motor: motorDe(c.raiz), estado: ESTADO_EFEMERO, projetoId: c.projetoId, raiz: c.raiz });
    return criarRevisor({
      sessao: sessaoNova, plano: c.plano,
      revisor: { agente: p?.agente ?? 'claude-code', modelo: p?.modelo ?? 'desconhecido' },
      ...(agora ? { agora } : {}),
    });
  }

  async function tratar({ req, res, rota, metodo, enviarJson }) {
    if (rota !== '/api/sessao' && !rota.startsWith('/api/sessao/')) return false;
    const enviarMotor = (r, extras = {}) => {
      if (r?.ok === true) enviarJson(res, 200, { ok: true, ...extras });
      else { const f = falhaDoMotor(r); enviarJson(res, f.status, f.corpo); }
    };
    try {
      if (metodo === 'GET' && rota === '/api/sessao') {
        const c = contexto();
        const salvo = await estadoLocal.carregar(c.projetoId, 'sessao.json');
        const viva = vivas.get(c.chave)?.sessao;
        enviarJson(res, 200, {
          projetoId: c.projetoId,
          chat: await estadoLocal.lerChat(c.projetoId),
          contexto: (viva?.contexto() ?? []).map((i) => ({ tipo: i.tipo, ...(i.caminho ? { caminho: i.caminho } : {}), tamanho: i.texto.length })),
          grill: { pendente: salvo?.grill?.pendente ?? null, respondidas: salvo?.grill?.itens?.length ?? 0 },
        });
        return true;
      }
      if (metodo !== 'POST') return false;
      const corpo = await lerCorpo(req);
      const c = contexto();

      if (rota === '/api/sessao/enviar') {
        const r = await sessaoViva(c).sessao.enviar(corpo.mensagem);
        enviarMotor(r, r?.ok ? { texto: r.texto, custoUsd: r.custoUsd ?? null, ...(r.aviso ? { aviso: r.aviso } : {}) } : {});
        return true;
      }
      if (rota === '/api/sessao/contexto') {
        const { sessao } = sessaoViva(c);
        let r;
        if (typeof corpo.texto === 'string') r = sessao.colarTexto(corpo.texto);
        else if (typeof corpo.arquivo === 'string') r = await sessao.indicarArquivo(corpo.arquivo);
        else throw new ErroSessao('informe `texto` ou `arquivo`', 'validacao', 400);
        enviarMotor(r, { itens: sessao.contexto().length });
        return true;
      }
      if (rota === '/api/sessao/contexto/limpar') {
        sessaoViva(c).sessao.limparContexto();
        enviarJson(res, 200, { ok: true });
        return true;
      }

      exigirInicializado(c);

      if (rota === '/api/sessao/grill/proxima') {
        const g = await grillVivo(c);
        const r = await g.proximaPergunta();
        if (r.ok) await persistirGrill(c, g);
        enviarMotor(r, { pergunta: r.pergunta });
        return true;
      }
      if (rota === '/api/sessao/grill/responder' || rota === '/api/sessao/grill/pular-pergunta') {
        const g = await grillVivo(c);
        const r = rota.endsWith('/responder') ? await g.responder(corpo.texto) : await g.pularPergunta();
        if (r.ok) await persistirGrill(c, g);
        enviarMotor(r);
        return true;
      }
      if (rota === '/api/sessao/gerar') {
        enviarMotor(await (await grillVivo(c)).gerar());
        return true;
      }
      if (rota === '/api/sessao/revisar') {
        const r = await (await revisorIndependente(c)).revisar();
        enviarMotor(r, { resultado: r.resultado, itens: r.itens });
        return true;
      }
      if (rota === '/api/sessao/quebrar') {
        const r = await criarQuebrador({ sessao: sessaoViva(c).sessao, plano: c.plano, tarefas: c.tarefas }).quebrar();
        enviarMotor(r, { criadas: r.criadas, recusadas: r.recusadas });
        return true;
      }
      if (rota === '/api/sessao/aprovar') {
        // só o booleano literal `true`, vindo do usuário nesta rota, chega ao plano como confirmação
        await c.plano.aprovar({ confirmar: corpo.confirmar === true });
        enviarJson(res, 200, { ok: true, aprovacao: await c.plano.situacaoAprovacao() });
        return true;
      }
      if (rota === '/api/sessao/pular') {
        await c.plano.pular(corpo.etapa);
        enviarJson(res, 200, { ok: true, aprovacao: await c.plano.situacaoAprovacao() });
        return true;
      }
      return false;
    } catch (e) {
      if (e instanceof ErroSessao) {
        enviarJson(res, e.status, { erro: e.message, codigo: e.codigo, retentavel: false });
      } else {
        const { status, corpo } = traduzirErro(e);
        enviarJson(res, status, corpo);
      }
      return true;
    }
  }

  return tratar;
}
