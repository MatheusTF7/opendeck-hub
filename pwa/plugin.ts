import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Inclui no site publicado o service worker, com a lista de tudo o que foi gerado. */
export function serviceWorker(): Plugin {
  return {
    name: 'opendeck-service-worker',
    apply: (_, { command, mode }) => command === 'build' && (mode === 'web' || mode === 'pages'),
    writeBundle({ dir }) {
      const template = readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
      const files = readdirSync(dir!, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
        .map((entry) => join(entry.parentPath, entry.name).slice(join(dir!).length + 1).replaceAll('\\', '/'))
        .sort();
      const hash = createHash('sha256').update(template);
      for (const file of files) hash.update(file).update(readFileSync(join(dir!, file)));
      // A página é guardada como `./`, o endereço em que ela abre.
      const listed = files.filter((file) => file !== 'index.html');
      writeFileSync(
        join(dir!, 'sw.js'),
        template
          .replace('__VERSION__', hash.digest('hex').slice(0, 12))
          .replace('__FILES__', () => JSON.stringify(listed)),
      );
    },
  };
}
