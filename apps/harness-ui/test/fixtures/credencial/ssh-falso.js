// Substitui o ssh: grava sentinela e falha.
import { appendFileSync } from 'node:fs';
if (process.env.SENTINELA_SSH) appendFileSync(process.env.SENTINELA_SSH, 'ssh-chamado\n');
process.exit(255);
