// Observador de `tasks/*.json` (RF-125, H5.f, T073). Reage ao evento de arquivo e delega a
// autocorreção a `tarefas.ler`, que já corrige `concluida` sem validação e audita
// `conclusao_invalida` uma vez por ocorrência (idempotente). Aqui não há lógica de tarefa.
import { watch as watchReal } from 'node:fs';
import { join } from 'node:path';

const NOME_TAREFA = /^(T-[0-9]{3,5})\.json$/;

/**
 * @param {{ tarefas: {ler:(id:string)=>Promise<unknown>, listar?:()=>Promise<unknown>}, dirHarness: string,
 *   watch?: Function, agendar?: Function, cancelar?: Function, debounceMs?: number,
 *   aoErro?: (e:Error)=>void }} opcoes
 */
export function criarObservadorTarefas({
  tarefas, dirHarness, watch = watchReal, agendar = setTimeout, cancelar = clearTimeout,
  debounceMs = 100, aoErro = () => {},
} = {}) {
  if (!tarefas || !dirHarness) throw new TypeError('criarObservadorTarefas exige `tarefas` e `dirHarness`');
  let watcher = null;
  const pendentes = new Map(); // id (ou '*') -> timer
  let fila = Promise.resolve(); // leituras em série: a correção grava sob o lock

  async function examinar(id) {
    try {
      if (id === '*') await tarefas.listar(); else await tarefas.ler(id);
    } catch (e) { aoErro(e); }
  }

  function agendarLeitura(id) {
    if (pendentes.has(id)) cancelar(pendentes.get(id));
    pendentes.set(id, agendar(() => {
      pendentes.delete(id);
      fila = fila.then(() => examinar(id));
      return fila;
    }, debounceMs));
  }

  function aoEvento(_tipo, nome) {
    if (nome == null) return agendarLeitura('*');
    const m = NOME_TAREFA.exec(String(nome));
    if (m) agendarLeitura(m[1]);
  }

  return {
    iniciar() {
      if (watcher) return;
      try { watcher = watch(join(dirHarness, 'tasks'), { persistent: false }, aoEvento); } catch (e) {
        watcher = null;
        if (e?.code !== 'ENOENT') aoErro(e);
      }
    },
    parar() {
      if (watcher) { try { watcher.close(); } catch { /* já fechado */ } watcher = null; }
      for (const t of pendentes.values()) cancelar(t);
      pendentes.clear();
    },
    ativo: () => watcher !== null,
  };
}
