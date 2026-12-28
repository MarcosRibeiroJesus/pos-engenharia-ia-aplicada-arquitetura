// Funções puras de public/app.js (T082 a T085, RF-127, RF-128, RF-108). O bloco entre os marcadores
// `@puro` não toca DOM, rede nem relógio: é carregado aqui sem navegador, por node:test.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fonte = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const bloco = /\/\* @puro:inicio \*\/([\s\S]*?)\/\* @puro:fim \*\//.exec(fonte);
assert.ok(bloco, 'public/app.js precisa ter o bloco entre /* @puro:inicio */ e /* @puro:fim */');
const T = new Function(`${bloco[1]}; return HarnessTelas;`)();

describe('navegação sem recarregar (RF-127)', () => {
  test('hash vira tela e tela vira hash; hash desconhecido cai em projeto', () => {
    assert.deepEqual([...T.TELAS], ['projeto', 'sessao', 'tarefas', 'memoria']);
    for (const t of T.TELAS) assert.equal(T.telaDoHash(T.hashDaTela(t)), t);
    assert.equal(T.telaDoHash('#/nada'), 'projeto');
    assert.equal(T.telaDoHash(''), 'projeto');
    assert.equal(T.telaDoHash('#/__proto__'), 'projeto');
  });
});

describe('estado da tela: vazio, carregando e erro (RF-127)', () => {
  test('carregando vence; erro vem antes do vazio; lista com itens é pronta', () => {
    assert.equal(T.estadoDaTela({ carregando: true, erro: 'x', itens: [1] }).fase, 'carregando');
    assert.equal(T.estadoDaTela({ erro: 'falhou', itens: [1] }).fase, 'erro');
    assert.equal(T.estadoDaTela({ erro: 'falhou' }).mensagem, 'falhou');
    assert.equal(T.estadoDaTela({ itens: [] }).fase, 'vazio');
    assert.equal(T.estadoDaTela({}).fase, 'vazio');
    assert.equal(T.estadoDaTela({ itens: [1] }).fase, 'pronto');
  });
});

describe('T082 tela Projeto (H6.a, RF-127)', () => {
  const resp = {
    ativoId: 'dono/app',
    erros: [{ fonte: 'gh', mensagem: 'gh ausente' }],
    projetos: [
      { id: 'dono/app', origem: 'github', caminho: 'C:/x/app', temHarness: true },
      { id: 'dono/outro', origem: 'github', temHarness: false },
      { id: 'pasta-local', origem: 'local', caminho: 'C:/y', temHarness: false },
    ],
  };

  test('marca o ativo e se tem .harness/', () => {
    const m = T.modeloProjetos(resp, '');
    assert.equal(m.fase, 'pronto');
    assert.equal(m.itens.length, 3);
    assert.equal(m.itens[0].ativo, true);
    assert.equal(m.itens[0].harness, 'com .harness/');
    assert.equal(m.itens[1].ativo, false);
    assert.equal(m.itens[1].harness, 'sem .harness/');
    assert.equal(m.itens[2].origem, 'local');
    assert.deepEqual(m.avisos, ['gh: gh ausente']);
  });

  test('busca local por id, sem diferenciar maiúsculas', () => {
    assert.deepEqual(T.modeloProjetos(resp, 'OUTRO').itens.map((i) => i.id), ['dono/outro']);
    assert.equal(T.modeloProjetos(resp, 'zzz').fase, 'vazio');
  });

  test('resposta vazia ou ausente dá vazio, sem quebrar', () => {
    assert.equal(T.modeloProjetos({ projetos: [] }, '').fase, 'vazio');
    assert.equal(T.modeloProjetos(null, '').fase, 'vazio');
  });

  test('corpos das rotas de escolher: github divide owner/repo, local exige caminho absoluto, novo valida o nome', () => {
    assert.deepEqual(T.corpoAtivarGithub('dono/app'), { owner: 'dono', repo: 'app' });
    assert.equal(T.corpoAtivarGithub('sem-barra'), null);
    assert.deepEqual(T.corpoAtivarLocal('C:\\pasta\\x'), { caminho: 'C:\\pasta\\x' });
    assert.deepEqual(T.corpoAtivarLocal('/home/x'), { caminho: '/home/x' });
    assert.equal(T.corpoAtivarLocal('relativo/x'), null);
    assert.deepEqual(T.corpoProjetoNovo('meu-app', true), { nome: 'meu-app', github: { criar: true } });
    assert.deepEqual(T.corpoProjetoNovo('meu-app', false), { nome: 'meu-app' });
    for (const ruim of ['', '..', '-x', 'a b', 'a/b', 'con', 'x'.repeat(101)]) assert.equal(T.corpoProjetoNovo(ruim, false), null, ruim);
  });
});

describe('T083 tela Sessão principal (H6.b, RF-127)', () => {
  test('chat: vazio sem mensagens, pronto com histórico em ordem, papéis normalizados', () => {
    assert.equal(T.modeloSessao(null).chat.fase, 'vazio');
    assert.equal(T.modeloSessao({ chat: [] }).chat.fase, 'vazio');
    const m = T.modeloSessao({
      chat: [{ papel: 'usuario', texto: 'oi', em: 1 }, { papel: 'assistente', texto: '<b>x</b>', em: 2 }, { papel: 'estranho', texto: 'y' }],
      contexto: [{ tipo: 'arquivo', caminho: 'a.md', tamanho: 10 }, { tipo: 'texto', tamanho: 5 }],
      grill: { pendente: 'Qual o escopo?', respondidas: 2 },
    });
    assert.equal(m.chat.fase, 'pronto');
    assert.deepEqual(m.chat.itens.map((i) => i.papel), ['usuario', 'assistente', 'sistema']);
    assert.equal(m.chat.itens[1].texto, '<b>x</b>'); // texto cru: quem desenha usa textContent
    assert.deepEqual(m.contexto, ['arquivo a.md (10)', 'texto colado (5)']);
    assert.deepEqual(m.grill, { pendente: 'Qual o escopo?', respondidas: 2 });
  });

  test('indicador do modelo principal vem da configuração, ou diz que não está definido', () => {
    assert.equal(T.indicadorPrincipal({ papeis: { principal: { agente: 'claude', modelo: 'opus' } } }), 'Principal: claude · opus');
    assert.equal(T.indicadorPrincipal({ papeis: {} }), 'Principal: não definido');
    assert.equal(T.indicadorPrincipal(null), 'Principal: não definido');
  });

  test('cada ação só chega à própria rota; aprovar exige confirmação explícita e só ela chega a /aprovar', () => {
    assert.deepEqual(T.requisicaoSessao('enviar', { mensagem: ' oi ' }), { rota: '/api/sessao/enviar', corpo: { mensagem: 'oi' } });
    assert.equal(T.requisicaoSessao('enviar', { mensagem: '   ' }), null);
    assert.deepEqual(T.requisicaoSessao('quebrar'), { rota: '/api/sessao/quebrar', corpo: {} });
    assert.deepEqual(T.requisicaoSessao('revisar'), { rota: '/api/sessao/revisar', corpo: {} });
    assert.deepEqual(T.requisicaoSessao('pular', { etapa: 'grill' }), { rota: '/api/sessao/pular', corpo: { etapa: 'grill' } });
    assert.equal(T.requisicaoSessao('pular', { etapa: 'aprovar' }), null);
    assert.deepEqual(T.requisicaoSessao('aprovar', { confirmado: true }), { rota: '/api/sessao/aprovar', corpo: { confirmar: true } });
    for (const confirmado of [undefined, false, 'true', 1, 'sim']) assert.equal(T.requisicaoSessao('aprovar', { confirmado }), null);
    assert.equal(T.requisicaoSessao('aprovar'), null);
    assert.equal(T.requisicaoSessao('desconhecida'), null);
    assert.equal(T.requisicaoSessao('__proto__'), null);
    const aprovam = T.ACOES_SESSAO.filter((a) => T.requisicaoSessao(a, { confirmado: true, mensagem: 'x', etapa: 'grill', texto: 'y' })?.rota.endsWith('/aprovar'));
    assert.deepEqual(aprovam, ['aprovar']);
  });

  test('resumos de quebra e de revisão', () => {
    assert.equal(T.resumoQuebra({ criadas: ['T-001', 'T-002'], recusadas: [{ indice: 3, erros: [{ arquivo: 'propostas', campo: 'criterios', regra: 'x' }] }] }),
      '2 tarefas criadas (T-001, T-002); 1 recusada');
    assert.equal(T.resumoQuebra({ criadas: [], recusadas: [] }), 'Nenhuma tarefa criada');
    assert.equal(T.resumoRevisao({ resultado: 'aprovado', itens: [1, 2] }), 'Revisão: aprovado (2 itens)');
    assert.equal(T.resumoRevisao({}), 'Revisão sem resultado');
  });

  test('situação da aprovação em texto', () => {
    assert.equal(T.textoAprovacao({ estado: 'valida', etapasPuladas: [] }), 'Plano aprovado');
    assert.equal(T.textoAprovacao({ estado: 'invalida' }), 'Aprovação inválida: spec ou plano mudou depois de aprovar');
    assert.equal(T.textoAprovacao({ estado: 'ausente' }), 'Plano ainda não aprovado');
    assert.equal(T.textoAprovacao({ estado: 'rascunho', etapasPuladas: [{ etapa: 'grill' }] }), 'Plano ainda não aprovado (puladas: grill)');
  });
});

describe('T084 tela Tarefas e agentes (H6.c, RF-127, RF-128)', () => {
  const tarefas = [
    { id: 'T-001', titulo: 'Primeira', status: 'em_andamento', responsavel: { agente: 'claude', modelo: 'sonnet' },
      criterios: [{ id: 'c1' }, { id: 'c2' }], historico: [{ de: 'pendente', para: 'em_andamento', por: 'harness', data: '2026-12-12T10:00:00Z', motivo: 'iniciada' }] },
    { id: 'T-002', titulo: 'Segunda', status: 'pendente', responsavel: null, criterios: [], historico: [{ de: null, para: 'pendente', por: 'harness', data: '2026-12-12T09:00:00Z', motivo: 'criada' }] },
    { id: 'T-003', titulo: 'Terceira', status: 'concluida', responsavel: { agente: 'codex', modelo: 'gpt' }, criterios: [{ id: 'c1' }], validacao: { criterios: [{ id: 'c1', atendido: true, evidencia: 'ok' }] }, historico: [] },
  ];

  test('agrupa por estado na ordem de trabalho, sem grupos vazios; mostra responsável, critérios e último evento', () => {
    const m = T.modeloTarefas(tarefas);
    assert.equal(m.fase, 'pronto');
    assert.deepEqual(m.grupos.map((g) => g.estado), ['em_andamento', 'pendente', 'concluida']);
    const t1 = m.grupos[0].itens[0];
    assert.equal(t1.responsavel, 'claude · sonnet');
    assert.equal(t1.criterios, '0/2 critérios atendidos');
    assert.match(t1.ultimoEvento, /pendente → em_andamento · harness · iniciada/);
    assert.equal(m.grupos[1].itens[0].responsavel, 'sem responsável');
    assert.equal(m.grupos[2].itens[0].criterios, '1/1 critérios atendidos');
    assert.equal(m.grupos[2].itens[0].ultimoEvento, 'sem eventos');
  });

  test('estados vazio, carregando e erro', () => {
    assert.equal(T.modeloTarefas([]).fase, 'vazio');
    assert.equal(T.modeloTarefas(null).fase, 'vazio');
    assert.equal(T.estadoDaTela({ carregando: true }).fase, 'carregando');
    assert.equal(T.estadoDaTela({ erro: 'HTTP 500' }).fase, 'erro');
  });

  test('evento de troca recebido atualiza responsável e avisos sem recarregar (RF-128)', () => {
    let s = T.estadoInicialAoVivo(tarefas);
    s = T.aplicarEvento(s, { id: 1, tipo: 'troca', em: '2026-12-12T11:00:00Z',
      dados: { tarefa: 'T-001', anterior: { agente: 'claude', modelo: 'sonnet' }, proximo: { agente: 'codex', modelo: 'gpt' }, motivo: 'cota', resultado: 'trocado', trocaId: 'x1' } });
    assert.equal(s.tarefas.find((t) => t.id === 'T-001').responsavel.agente, 'codex');
    assert.equal(s.avisos.length, 1);
    assert.equal(s.avisos[0].texto, 'T-001: troca de claude · sonnet para codex · gpt (cota)');
    assert.equal(T.modeloTarefas(s.tarefas).grupos[0].itens[0].responsavel, 'codex · gpt');
    assert.equal(tarefas[0].responsavel.agente, 'claude', 'o reducer não muda a entrada');
  });

  test('troca sem próximo vira aviso de parada; evento de tarefa muda o estado; evento repetido é ignorado', () => {
    let s = T.estadoInicialAoVivo(tarefas);
    s = T.aplicarEvento(s, { id: 5, tipo: 'troca', em: 'e', dados: { tarefa: 'T-001', anterior: { agente: 'claude', modelo: 'sonnet' }, proximo: null, motivo: 'cota', resultado: 'parado' } });
    assert.equal(s.avisos[0].texto, 'T-001: parada de claude · sonnet (cota)');
    s = T.aplicarEvento(s, { id: 6, tipo: 'tarefa', em: 'e2', dados: { tarefa: 'T-002', status: 'em_andamento', agente: 'claude' } });
    assert.equal(s.tarefas.find((t) => t.id === 'T-002').status, 'em_andamento');
    assert.match(s.ultimoPorTarefa['T-002'], /em_andamento/);
    const repetido = T.aplicarEvento(s, { id: 6, tipo: 'tarefa', em: 'e3', dados: { tarefa: 'T-002', status: 'concluida' } });
    assert.equal(repetido, s);
    const antigo = T.aplicarEvento(s, { id: 2, tipo: 'tarefa', em: 'e3', dados: { tarefa: 'T-002', status: 'concluida' } });
    assert.equal(antigo, s);
  });

  test('evento de agente guarda a situação; tarefa desconhecida pede recarga; tipo desconhecido é ignorado', () => {
    let s = T.estadoInicialAoVivo(tarefas);
    s = T.aplicarEvento(s, { id: 1, tipo: 'agente', em: 'e', dados: { tarefa: 'T-001', situacao: 'iniciado', agente: 'claude' } });
    assert.equal(s.situacaoPorTarefa['T-001'], 'iniciado');
    const novo = T.aplicarEvento(s, { id: 2, tipo: 'tarefa', em: 'e', dados: { tarefa: 'T-099', status: 'pendente' } });
    assert.equal(novo.recarregar, true);
    const ignorado = T.aplicarEvento(s, { id: 3, tipo: 'qualquer', em: 'e', dados: {} });
    assert.equal(ignorado.tarefas, s.tarefas);
    assert.equal(T.aplicarEvento(s, null), s);
  });

  test('avisos guardam só os últimos 20', () => {
    let s = T.estadoInicialAoVivo(tarefas);
    for (let i = 1; i <= 25; i += 1) {
      s = T.aplicarEvento(s, { id: i, tipo: 'troca', em: 'e', dados: { tarefa: 'T-001', anterior: { agente: 'a', modelo: 'm' }, proximo: { agente: 'b', modelo: 'm' }, motivo: 'cota' } });
    }
    assert.equal(s.avisos.length, 20);
  });

  test('handoff da tarefa ativa: a última troca daquela tarefa', () => {
    let s = T.estadoInicialAoVivo(tarefas);
    assert.equal(T.passagemDaTarefa(s, 'T-001'), null);
    s = T.aplicarEvento(s, { id: 1, tipo: 'troca', em: 'e', dados: { tarefa: 'T-001', anterior: { agente: 'claude', modelo: 'sonnet' }, proximo: { agente: 'codex', modelo: 'gpt' }, motivo: 'cota', resultado: 'trocado' } });
    assert.match(T.passagemDaTarefa(s, 'T-001'), /claude · sonnet → codex · gpt/);
  });

  test('ações da tarefa: cada uma só nos estados que a rota aceita, com corpo validado', () => {
    assert.deepEqual(T.acoesDaTarefa({ status: 'pendente' }), ['delegar', 'iniciar']);
    assert.deepEqual(T.acoesDaTarefa({ status: 'reprovada' }), ['delegar', 'iniciar']);
    assert.deepEqual(T.acoesDaTarefa({ status: 'em_andamento' }), ['parar', 'redirecionar']);
    assert.deepEqual(T.acoesDaTarefa({ status: 'em_validacao' }), ['concluir']);
    assert.deepEqual(T.acoesDaTarefa({ status: 'concluida' }), ['integrar']);
    assert.deepEqual(T.acoesDaTarefa({ status: 'cancelada' }), []);
    assert.deepEqual(T.requisicaoTarefa('delegar', 'T-001', { agente: 'claude', modelo: 'sonnet' }), { rota: '/api/tarefas/T-001/delegar', corpo: { agente: 'claude', modelo: 'sonnet' } });
    assert.equal(T.requisicaoTarefa('delegar', 'T-001', { agente: 'claude' }), null);
    assert.deepEqual(T.requisicaoTarefa('redirecionar', 'T-001', { agente: 'codex', modelo: 'gpt' }), { rota: '/api/tarefas/T-001/redirecionar', corpo: { para: { agente: 'codex', modelo: 'gpt' } } });
    assert.deepEqual(T.requisicaoTarefa('iniciar', 'T-001'), { rota: '/api/tarefas/T-001/iniciar', corpo: {} });
    assert.deepEqual(T.requisicaoTarefa('integrar', 'T-010'), { rota: '/api/tarefas/T-010/integrar', corpo: {} });
    assert.equal(T.requisicaoTarefa('iniciar', '../x'), null);
    assert.equal(T.requisicaoTarefa('iniciar', 'T-1'), null);
    assert.equal(T.requisicaoTarefa('merge', 'T-001'), null);
  });

  test('agentes: ordem de fallback editável e perfil amplo só com confirmação', () => {
    const resp = { agentes: [{ agente: 'claude', ordem: 1, modelo: 'sonnet' }, { agente: 'codex', ordem: 2, modelo: 'gpt' }], emExecucao: 'T-001', perfilAmplo: { habilitado: false } };
    const m = T.modeloAgentes(resp);
    assert.deepEqual(m.itens.map((a) => a.rotulo), ['1. claude · sonnet', '2. codex · gpt']);
    assert.equal(m.emExecucao, 'T-001');
    assert.equal(m.perfilAmplo, false);
    assert.equal(T.modeloAgentes({ agentes: [] }).fase, 'vazio');
    assert.deepEqual(T.corpoOrdemAgentes(resp.agentes, 1, -1), { agentes: ['codex', 'claude'] });
    assert.equal(T.corpoOrdemAgentes(resp.agentes, 0, -1), null);
    assert.equal(T.corpoOrdemAgentes(resp.agentes, 1, 1), null);
    assert.deepEqual(T.corpoPerfilAmplo('habilitar', true), { acao: 'habilitar', confirmar: true });
    assert.equal(T.corpoPerfilAmplo('habilitar', false), null);
    assert.equal(T.corpoPerfilAmplo('habilitar', 'true'), null);
    assert.deepEqual(T.corpoPerfilAmplo('desabilitar', false), { acao: 'desabilitar' });
    assert.equal(T.corpoPerfilAmplo('outra', true), null);
  });

  test('endereço do canal ao vivo leva o token codificado e o esquema ws/wss', () => {
    assert.equal(T.urlEventos({ protocol: 'http:', host: '127.0.0.1:4310' }, 'a b'), 'ws://127.0.0.1:4310/ws/eventos?token=a%20b');
    assert.equal(T.urlEventos({ protocol: 'https:', host: 'x' }, 't'), 'wss://x/ws/eventos?token=t');
  });
});

describe('T085 tela Memória e plano (H6.d, RF-127, RF-108)', () => {
  const indice = [
    '# Índice', '', '## Ativos',
    '- [Banco local](banco-local.md) · decisao · 2026-12-01 · usa SQLite',
    '- [Sem resumo](sem-resumo.md) · fato · 2026-12-02 · ',
    '', '## Arquivados',
    '- [Antigo](antigo.md) · decisao · 2026-11-01 · substituído',
  ].join('\n');

  test('índice da memória separa ativos e arquivados, com slug, tipo e data', () => {
    const m = T.modeloMemoria(indice);
    assert.equal(m.fase, 'pronto');
    assert.deepEqual(m.ativos.map((f) => f.slug), ['banco-local', 'sem-resumo']);
    assert.deepEqual(m.ativos[0], { titulo: 'Banco local', slug: 'banco-local', tipo: 'decisao', data: '2026-12-01', resumo: 'usa SQLite' });
    assert.equal(m.arquivados.length, 1);
    assert.equal(m.arquivados[0].titulo, 'Antigo');
  });

  test('memória vazia ou ausente é vazio; linha malformada é ignorada', () => {
    assert.equal(T.modeloMemoria(null).fase, 'vazio');
    assert.equal(T.modeloMemoria('').fase, 'vazio');
    assert.equal(T.modeloMemoria('## Ativos\n- lixo sem link\n').fase, 'vazio');
  });

  test('desvio do contrato aparece com arquivo, campo e regra (RF-108)', () => {
    const m = T.modeloDesvios([
      { arquivo: 'tasks/T-001.json', campo: 'criterios', regra: 'campo_obrigatorio' },
      { arquivo: '.harness', campo: '', regra: 'link_simbolico' },
    ]);
    assert.equal(m.fase, 'pronto');
    assert.deepEqual(m.itens[0], { arquivo: 'tasks/T-001.json', campo: 'criterios', regra: 'campo_obrigatorio', texto: 'tasks/T-001.json · campo criterios · regra campo_obrigatorio' });
    assert.equal(m.itens[1].texto, '.harness · arquivo inteiro · regra link_simbolico');
    assert.equal(T.modeloDesvios([]).fase, 'vazio');
    assert.equal(T.modeloDesvios(undefined).fase, 'vazio');
  });

  test('plano: spec, plano, revisão, aprovação e etapas puladas', () => {
    const m = T.modeloPlano({
      spec: '# Spec', plano: null,
      revisao: { resultado: 'com_achados', itens: [{ ok: false, criterio: 'c1', motivo: 'faltou' }, { ok: true, criterio: 'c2' }] },
      aprovacao: { estado: 'rascunho', etapasPuladas: [{ etapa: 'grill', data: '2026-12-12' }] },
    });
    assert.equal(m.spec, '# Spec');
    assert.equal(m.plano, null);
    assert.equal(m.revisao.resumo, 'Revisão: com_achados (2 itens)');
    assert.deepEqual(m.revisao.linhas, ['reprovado · c1 · faltou', 'ok · c2']);
    assert.equal(m.aprovacao, 'Plano ainda não aprovado (puladas: grill)');
    assert.deepEqual(m.puladas, ['grill (2026-12-12)']);
    const vazio = T.modeloPlano(null);
    assert.equal(vazio.spec, null);
    assert.equal(vazio.revisao.resumo, 'Sem revisão registrada');
  });

  test('projeto sem .harness/ vira estado vazio explicativo, não erro', () => {
    assert.equal(T.modeloHarness({ inicializado: false, raiz: 'C:/x' }).fase, 'vazio');
    assert.equal(T.modeloHarness({ inicializado: true }).fase, 'pronto');
    assert.equal(T.modeloHarness(null).fase, 'vazio');
  });
});

describe('rotas de leitura das telas (H6.c, H6.d)', () => {
  test('agentes: situação real por agente (conectado, cota esgotada até, indisponível)', () => {
    const resp = { agentes: [
      { agente: 'claude-code', ordem: 1, modelo: 'sonnet', estado: 'conectado' },
      { agente: 'codex', ordem: 2, modelo: 'gpt', estado: 'cota_esgotada', ate: '2026-12-12T20:00:00.000Z' },
      { agente: 'copilot', ordem: 3, modelo: null, estado: 'cota_esgotada', ate: null },
      { agente: 'antigravity', ordem: 4, modelo: null, estado: 'indisponivel', motivo: 'desconhecido' },
      { agente: 'x', ordem: 5, modelo: null },
    ] };
    assert.deepEqual(T.modeloAgentes(resp).itens.map((a) => a.situacao), [
      'conectado', 'cota esgotada até 2026-12-12T20:00:00.000Z', 'cota esgotada, sem previsão de volta', 'indisponível (desconhecido)', 'estado desconhecido']);
  });

  test('trocas recentes viram linhas de texto, da mais nova para a mais antiga', () => {
    const m = T.modeloTrocas([
      { id: 'a', tipo: 'troca', tarefa: 'T-001', de: { agente: 'claude-code', modelo: 'sonnet' }, para: { agente: 'codex', modelo: 'gpt' }, motivo: 'cota_esgotada', resultado: 'trocado' },
      { id: 'b', tipo: 'troca', tarefa: 'T-002', de: { agente: 'codex', modelo: 'gpt' }, para: null, motivo: 'cota_esgotada', resultado: 'parado' },
    ]);
    assert.equal(m.fase, 'pronto');
    assert.equal(m.itens[0], 'T-002: codex · gpt para ninguém · cota_esgotada · parado');
    assert.equal(m.itens[1], 'T-001: claude-code · sonnet para codex · gpt · cota_esgotada · trocado');
    assert.equal(T.modeloTrocas([]).fase, 'vazio');
    assert.equal(T.modeloTrocas(undefined).fase, 'vazio');
  });

  test('handoff: vazio sem arquivo, aviso quando cortado ou redigido', () => {
    assert.equal(T.modeloHandoff({ existe: false }).fase, 'vazio');
    assert.equal(T.modeloHandoff(null).fase, 'vazio');
    const m = T.modeloHandoff({ existe: true, texto: '## Falta\nx', truncado: true, redigido: true });
    assert.equal(m.fase, 'pronto');
    assert.equal(m.texto, '## Falta\nx');
    assert.deepEqual(m.avisos, ['texto cortado no limite de leitura', 'segredo redigido pelo servidor']);
    assert.deepEqual(T.modeloHandoff({ existe: true, texto: 't' }).avisos, []);
  });

  test('rota do corpo do fato só para slug válido', () => {
    assert.equal(T.rotaDoFato('usa-sqlite'), '/api/harness/memoria/usa-sqlite');
    for (const ruim of ['../x', 'a/b', 'AB', 'ab', 'x.md', '', null, undefined, 'a'.repeat(61)]) assert.equal(T.rotaDoFato(ruim), null, String(ruim));
  });
});
