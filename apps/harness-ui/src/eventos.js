// Barramento interno de eventos (T067, RF-120). Só a parte interna: emitir e assinar.
// O upgrade de WebSocket `/ws/eventos` (T080) assina este barramento e repassa os eventos; nada de rede aqui.
// Cada evento: { id, tipo, dados, em } com `em` vindo do relógio injetado.

export function criarBarramento({ agora = Date.now } = {}) {
  const assinantes = new Set();
  let seq = 0;

  /** @returns {() => void} função que cancela a inscrição do ouvinte */
  function assinar(fn, { tipo } = {}) {
    if (typeof fn !== 'function') throw new TypeError('assinar exige uma função');
    const item = { fn, tipo };
    assinantes.add(item);
    return () => { assinantes.delete(item); };
  }

  function emitir(tipo, dados = {}) {
    const evento = Object.freeze({ id: ++seq, tipo, dados, em: new Date(agora()).toISOString() });
    for (const a of [...assinantes]) {
      if (a.tipo && a.tipo !== tipo) continue;
      try { a.fn(evento); } catch { /* um assinante com defeito não derruba os demais */ }
    }
    return evento;
  }

  return { emitir, assinar };
}

export const TIPOS_TRANSMITIDOS = Object.freeze(['tarefa', 'agente', 'troca']);
export const LIMITE_BUFFER_PADRAO = 1024 * 1024; // 1 MiB por cliente

/**
 * Liga um WebSocket ao barramento (T080, RF-128). Só repassa os tipos de TIPOS_TRANSMITIDOS, em JSON.
 * Cliente lento (`bufferedAmount` acima do limite) é fechado: não segura memória do servidor.
 * Ao fechar o socket a inscrição do ouvinte é cancelada. Devolve a função de cancelar.
 */
export function transmitirParaSocket(barramento, ws, { limiteBuffer = LIMITE_BUFFER_PADRAO } = {}) {
  const cancelamentos = [];
  const cancelar = () => { while (cancelamentos.length) cancelamentos.pop()(); };
  const enviar = (evento) => {
    if (ws.readyState !== 1) return;
    if ((ws.bufferedAmount ?? 0) > limiteBuffer) {
      cancelar();
      try { ws.close(1013, 'cliente lento'); } catch { /* já fechado */ }
      return;
    }
    ws.send(JSON.stringify({ id: evento.id, tipo: evento.tipo, dados: evento.dados, em: evento.em }));
  };
  for (const tipo of TIPOS_TRANSMITIDOS) cancelamentos.push(barramento.assinar(enviar, { tipo }));
  ws.on('close', cancelar);
  ws.on('error', cancelar);
  return cancelar;
}
