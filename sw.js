/**
 * Guarda o site no aparelho, para abrir sem internet. `plugin.ts` preenche VERSION e FILES.
 * Com internet, a página vem sempre da rede: anfitrião e convidados não ficam em versões diferentes.
 */
const VERSION = 'f142626d39be';
const FILES = ["apple-touch-icon.png","assets/back-black-large-_1imjy7e.svg","assets/back-blue-custom-CnaGW6tm.svg","assets/back-neutral-blue-C_4hDVcm.svg","assets/back-neutral-red-yzDq6Fuw.svg","assets/back-red-custom-C0Hx7Z2p.svg","assets/back-red-large-TeVSS4yn.svg","assets/bricolage-grotesque-extra-wght-normal-U9yILKb3.woff2","assets/bricolage-grotesque-latin-ext-wght-normal-DXDYb96W.woff2","assets/bricolage-grotesque-latin-wght-normal-BLIUlAo3.woff2","assets/bricolage-grotesque-vietnamese-wght-normal-DVsC2uaW.woff2","assets/clubs-1-BunsYaFa.svg","assets/clubs-1-CMZQv9Hu.svg","assets/clubs-1-CiB8iPFS.svg","assets/clubs-10-BJWaD9X5.svg","assets/clubs-10-BVPTg_Ah.svg","assets/clubs-10-DqxpZszI.svg","assets/clubs-11-7gWV5cl0.svg","assets/clubs-11-DBpMyc0M.svg","assets/clubs-11-tMoXutBE.svg","assets/clubs-12-B44ol30m.svg","assets/clubs-12-Bxc2NxrR.svg","assets/clubs-12-DTf3VR2x.svg","assets/clubs-13-Bq_uSnlo.svg","assets/clubs-13-CwRrCLVF.svg","assets/clubs-13-D_DwDNcI.svg","assets/clubs-2-8fRyUAI5.svg","assets/clubs-2-Bv4RUNyq.svg","assets/clubs-2-DsAS7M0n.svg","assets/clubs-3-B6EuqXVT.svg","assets/clubs-3-B_26lIF1.svg","assets/clubs-3-WiIOPi3v.svg","assets/clubs-4-CueSHKLg.svg","assets/clubs-4-DYND7Wzb.svg","assets/clubs-4-exVoV-Jc.svg","assets/clubs-5-Bcf4LYKf.svg","assets/clubs-5-BxwcOdof.svg","assets/clubs-5-DVccYQnU.svg","assets/clubs-6-CPCSe3mC.svg","assets/clubs-6-Cx7c1LdS.svg","assets/clubs-6-D3EGBVek.svg","assets/clubs-7-BVTn_se0.svg","assets/clubs-7-DgLc8Zfn.svg","assets/clubs-7-fGnxP3us.svg","assets/clubs-8-Bf9xghtA.svg","assets/clubs-8-CRFmWYVc.svg","assets/clubs-8-Qt75_Ml8.svg","assets/clubs-9-5bCTLQ-u.svg","assets/clubs-9-CNwNFLa0.svg","assets/clubs-9-Cl1tqPA9.svg","assets/decode-4VWk8pe8.js","assets/diamonds-1-CRRUbHL3.svg","assets/diamonds-1-CySm3zOP.svg","assets/diamonds-1-DpEcr9Ik.svg","assets/diamonds-10-BNkITGhP.svg","assets/diamonds-10-CZGg_hqn.svg","assets/diamonds-10-DQrId5al.svg","assets/diamonds-11-B_zNE0DM.svg","assets/diamonds-11-DrRNsvjF.svg","assets/diamonds-11-DvIXDBff.svg","assets/diamonds-12-DVzXE-6P.svg","assets/diamonds-12-Dk0WQvyQ.svg","assets/diamonds-12-aPFZHYpK.svg","assets/diamonds-13-BSEfe01m.svg","assets/diamonds-13-CbVloOTI.svg","assets/diamonds-13-b8-k_z1c.svg","assets/diamonds-2-B0xG5e-4.svg","assets/diamonds-2-D0pLkxOZ.svg","assets/diamonds-2-MGL_iS0p.svg","assets/diamonds-3-CW7ooYQ0.svg","assets/diamonds-3-DmDdekpp.svg","assets/diamonds-3-DmKWMn8p.svg","assets/diamonds-4-Bf3nwchy.svg","assets/diamonds-4-C5Q2lugg.svg","assets/diamonds-4-CDiQ6rCc.svg","assets/diamonds-5-BoQUf81V.svg","assets/diamonds-5-DV8quO32.svg","assets/diamonds-5-D_yhaAlW.svg","assets/diamonds-6-CFUvMd4c.svg","assets/diamonds-6-CYf2dAhb.svg","assets/diamonds-6-DJH7zrpL.svg","assets/diamonds-7-BMWFFqga.svg","assets/diamonds-7-CTc58lcf.svg","assets/diamonds-7-Ch0sp5S4.svg","assets/diamonds-8-BeGlsAXh.svg","assets/diamonds-8-BiFDDwnt.svg","assets/diamonds-8-CsXMbbgr.svg","assets/diamonds-9-B1PrlS_T.svg","assets/diamonds-9-BqFC3cV7.svg","assets/diamonds-9-DFEIFGny.svg","assets/hearts-1-Btsx4KWc.svg","assets/hearts-1-D08WoyoE.svg","assets/hearts-1-GXjD1SCq.svg","assets/hearts-10-1--cyAuU.svg","assets/hearts-10-Bu-pSCdX.svg","assets/hearts-10-D1gEKvYY.svg","assets/hearts-11-DQWHLpxd.svg","assets/hearts-11-DgTyFBw4.svg","assets/hearts-11-DsV00_Es.svg","assets/hearts-12-C_HttC30.svg","assets/hearts-12-CtdgM3Zz.svg","assets/hearts-12-yo3K3rZA.svg","assets/hearts-13-BCajmRqQ.svg","assets/hearts-13-BPp6ZiXc.svg","assets/hearts-13-BnmftgQ-.svg","assets/hearts-2-CV0wem-Q.svg","assets/hearts-2-UbYH0kXU.svg","assets/hearts-2-Y5Ps8gBK.svg","assets/hearts-3-B55Rx97I.svg","assets/hearts-3-COHfndwY.svg","assets/hearts-3-D0Jcbj9t.svg","assets/hearts-4-BLvhgwGm.svg","assets/hearts-4-DP20ZTYr.svg","assets/hearts-4-XXqnAjlj.svg","assets/hearts-5-DGM7MGCA.svg","assets/hearts-5-DJn-ClF2.svg","assets/hearts-5-DQVcT_P5.svg","assets/hearts-6-DPm5Z6nI.svg","assets/hearts-6-DYihs1-9.svg","assets/hearts-6-DvWtjMfC.svg","assets/hearts-7-Barj4RR6.svg","assets/hearts-7-Cqom2Ujc.svg","assets/hearts-7-YOLu6Dsi.svg","assets/hearts-8-BEjGrsVS.svg","assets/hearts-8-CsTbrGoT.svg","assets/hearts-8-oZ-4jscM.svg","assets/hearts-9-Be5TQC6p.svg","assets/hearts-9-C1ihVQTH.svg","assets/hearts-9-I2Vb6Bmk.svg","assets/index-B5tW-kbQ.js","assets/index-BWETDKUb.css","assets/joker-black-CFLEe3VO.svg","assets/joker-red-CQcqTFff.svg","assets/spades-1-B3WVJsNH.svg","assets/spades-1-CYpEPPcb.svg","assets/spades-1-aaYIfnzZ.svg","assets/spades-10-B-IV3ZiL.svg","assets/spades-10-DRNqgPXO.svg","assets/spades-10-GaWo1Ql-.svg","assets/spades-11-Bcchrgu8.svg","assets/spades-11-BkDXKNKp.svg","assets/spades-11-CKOJDjqz.svg","assets/spades-12-CMAkO4ZB.svg","assets/spades-12-D5zuCm4a.svg","assets/spades-12-DKZGanGy.svg","assets/spades-13-3RvAY4Q6.svg","assets/spades-13-CD3Jg6YY.svg","assets/spades-13-WKTiIEMe.svg","assets/spades-2-2CiJ5C0o.svg","assets/spades-2-CXdAeNFA.svg","assets/spades-2-Cto6d_-5.svg","assets/spades-3-BJDru3Ak.svg","assets/spades-3-CHud4osT.svg","assets/spades-3-izXDSstk.svg","assets/spades-4-B5opUiOj.svg","assets/spades-4-BLVn1Q0O.svg","assets/spades-4-CP-Rl8w9.svg","assets/spades-5-94UHXfie.svg","assets/spades-5-Cu6gd_hf.svg","assets/spades-5-DaaeE79C.svg","assets/spades-6-C5fF1hkl.svg","assets/spades-6-D8_LUyCc.svg","assets/spades-6-fj8sFXOH.svg","assets/spades-7-DUPjGAsT.svg","assets/spades-7-DW-T8S79.svg","assets/spades-7-DZ___8pR.svg","assets/spades-8-B3eTOXjz.svg","assets/spades-8-Bv5rYpag.svg","assets/spades-8-VmrN6gld.svg","assets/spades-9-4TrsHAFV.svg","assets/spades-9-BXBusi5W.svg","assets/spades-9-DLgPXUuF.svg","assets/verso-listrado-azul-CZ6pUR7G.svg","assets/verso-listrado-vermelho-CG74vJOe.svg","icon-192.png","icon-512.png","icon-maskable-512.png","icon.svg","manifest.webmanifest"];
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
