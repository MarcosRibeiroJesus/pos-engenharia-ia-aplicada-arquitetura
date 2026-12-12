// Helper de credencial falso: grava sentinela e devolve credencial sintética.
import { appendFileSync } from 'node:fs';
const sentinela = process.env.SENTINELA_CREDENCIAL;
if (sentinela) appendFileSync(sentinela, `helper:${process.argv[2] ?? ''}\n`);
if (process.argv[2] === 'get') {
  process.stdout.write('username=sintetico\npassword=segredo-sintetico\n');
}
