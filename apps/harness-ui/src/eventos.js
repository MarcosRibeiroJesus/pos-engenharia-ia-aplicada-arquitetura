// Barramento interno de eventos (T067, RF-120). Só a parte interna: emitir e assinar.
// O upgrade de WebSocket `/ws/eventos` (T080) assina este barramento e repassa os eventos; nada de rede aqui.
// Cada evento: { id, tipo, dados, em } com `em` vindo do relógio injetado.

export function criarBarramento({ agora = Date.now } = {}) {
  const assinantes = new Set();
  let seq = 0;

  /** @returns {() => void} função que cancela a assinatura */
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
