/**
 * Guarda o site no aparelho, para abrir sem internet. `plugin.ts` preenche VERSION e FILES.
 * Com internet, a página vem sempre da rede: anfitrião e convidados não ficam em versões diferentes.
 */
const VERSION = '__VERSION__';
const FILES = __FILES__;
const PREFIX = `opendeck:${registration.scope}:`;
const CACHE = PREFIX + VERSION;
const PAGE_WAIT_MS = 4_000;
/** Estes têm o hash do conteúdo no nome: o mesmo nome é sempre o mesmo arquivo. */
const HASHED = 'assets/';

addEventListener('install', (event) => event.waitUntil(install()));
addEventListener('activate', (event) => event.waitUntil(removeOld()));

async function install() {
  const cache = await caches.open(CACHE);
  const store = async (file) => {
    // De uma versão para outra, só baixa o que mudou.
    const hashed = file.startsWith(HASHED);
    // O `?v=` evita uma cópia velha no caminho. Nos scripts ele não pode entrar: o navegador os
    // trataria como outros módulos e carregaria o jogo duas vezes.
    const response =
      (hashed && (await caches.match(file))) ||
      (await (hashed ? fetch(file) : fetch(`${file}?v=${VERSION}`, { cache: 'no-cache' })));
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    await cache.put(file, response);
  };
  await Promise.all(['./', ...FILES].map(store));
}

async function removeOld() {
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  }
}

addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(registration.scope)) return;
  if (request.mode !== 'navigate') event.respondWith(fromCache(request));
  else if (url.pathname === new URL(registration.scope).pathname) event.respondWith(page(request));
});

async function fromCache(request) {
  const cache = await caches.open(CACHE);
  return (await cache.match(request, { ignoreVary: true })) ?? fetch(request);
}

/** Um Wi-Fi sem internet pode deixar o pedido no ar: depois de um tempo, abre a versão guardada. */
async function page(request) {
  try {
    const response = await fetch(request, { signal: AbortSignal.timeout(PAGE_WAIT_MS) });
    if (response.ok) return response;
  } catch {
    // Sem internet.
  }
  const cache = await caches.open(CACHE);
  return (await cache.match('./')) ?? fetch(request);
}
