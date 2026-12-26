import { defineConfig } from 'vite';
import { lanHost } from './server/lanHost';

// Caminhos relativos: o build poderá ser servido por qualquer host, inclusive o celular.
export default defineConfig({ base: './', plugins: [lanHost()] });
