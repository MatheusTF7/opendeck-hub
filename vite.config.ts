import { defineConfig } from 'vite';
import { serviceWorker } from './pwa/plugin';
import { lanHost } from './server/lanHost';

// Caminhos relativos: o build poderá ser servido por qualquer host, inclusive o celular.
export default defineConfig({
  base: './',
  // Sem embutir as artes no código: cada aparelho baixa só o baralho que escolheu.
  build: { assetsInlineLimit: 0 },
  plugins: [lanHost(), serviceWorker()],
});
