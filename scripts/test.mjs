import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// No Windows, o terminal pode abrir a pasta como `c:\`. O Vitest carrega os módulos como `C:\` e
// acaba com duas cópias de si mesmo, sem achar nenhum teste: aqui a pasta vai sempre com o nome real.
const cwd = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const { status } = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
process.exit(status ?? 1);
