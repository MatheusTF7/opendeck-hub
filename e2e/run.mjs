// Joga de verdade em cada visualização: `npm run test:browser [filtro]`.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { openBrowser, sleep } from './browser.mjs';

const root = realpathSync.native(fileURLToPath(new URL('..', import.meta.url)));
const SCREENS = { 'em pé': [390, 844], deitado: [667, 375], computador: [1366, 768] };
const VIEWS = ['overhead', 'classic', 'outside', 'fixed', 'arena'];
const AT_ONCE = 6;

/** Abre um cenário na mesa, com funções para achar o que tocar. */
async function openTable(browser, address, size, saved, game, scenario) {
  const page = await browser.open(address, size);
  await page.until(`document.querySelector('.poster') !== null`, 20_000);
  await page.run(`
    for (const [key, value] of Object.entries(${JSON.stringify(saved)})) localStorage.setItem('opendeck:' + key + ':', value);
    const [{ localPort }, { tableOf }, scenarios] = await Promise.all(
      ['/src/ui/session.ts', '/src/ui/tables.ts', '/src/games/${game}/scenarios.ts'].map((path) => import(path)));
    window.match = scenarios['${game}Scenarios'][${scenario}].create();
    const names = ['Ana', 'Bruno', 'Carla', 'Davi'].slice(0, match.seatCount);
    window.table = tableOf(match.gameId).open(document.querySelector('#app'),
      localPort({ names, hideHands: false, match }, () => {}, { temporary: true }));
    window.view = () => match.viewFor(0);
    // O ponto de um elemento que o dedo alcança: as cartas se cobrem.
    window.spot = (selector) => {
      const element = [...document.querySelectorAll(selector)].at(-1);
      if (!element) return null;
      const { x, y, width, height } = element.getBoundingClientRect();
      for (const down of [0.5, 0.25, 0.12, 0.75, 0.9]) for (const across of [0.5, 0.15, 0.08, 0.85, 0.95]) {
        const point = { x: x + width * across, y: y + height * down };
        if (element.contains(document.elementFromPoint(point.x, point.y))) return point;
      }
      return null;
    };`);
  await page.until('!table.busy');
  await sleep(450);
  return page;
}

const cardAt = async (page, id) => {
  const point = await page.run(`return spot('[data-tap="${id}"]')`);
  if (!point) throw new Error(`${id} não pode ser tocada`);
  return point;
};
const expect = async (page, condition, message) => {
  if (!(await page.run(`return ${condition}`))) throw new Error(message);
};
/** Leva a carta para onde a mesa mostra que ela pode ser solta. */
async function play(page, id, [, height]) {
  const from = await cardAt(page, id);
  await page.drag(from, { x: from.x, y: from.y - height * 0.3 }, async () => {
    const at = await page.run(`
      const mark = document.querySelector('.drop');
      const { x, y, width, height } = mark.getBoundingClientRect();
      const card = parseFloat(document.querySelector('.scene').style.getPropertyValue('--card-w'));
      return mark.hidden ? null : { x: x + width / 2, y: y + height / 2 + card * 0.49 };`);
    if (!at) throw new Error(`a mesa não mostra onde soltar ${id}`);
    return at;
  });
  await expect(page, `!view().hand.includes('${id}')`, `${id} não saiu da mão`);
}
const settle = async (page) => {
  await page.until('!table.busy && !table.awaiting');
  await sleep(400);
};

const cases = [];
const add = (name, size, saved, game, scenario, steps) => cases.push({ name, size, saved, game, scenario, steps });

for (const [screen, size] of Object.entries(SCREENS)) for (const view of VIEWS) {
  const saved = { 'table-view': view };
  add(`tressete, ${screen}, ${view}: joga e recusa`, size, saved, 'tressete', 0, async (page) => {
    const blocked = await cardAt(page, 'AH');
    await page.drag(blocked, { x: blocked.x, y: blocked.y - size[1] * 0.3 });
    await expect(page, `view().hand.includes('AH')`, 'jogou uma carta fora do naipe');
    await settle(page);
    await play(page, '2S', size);
  });
  add(`batidinha, ${screen}, ${view}: descarta`, size, saved, 'batidinha', 0, (page) => play(page, '2D', size));
  add(`buraco, ${screen}, ${view}: baixa, levanta e descarta`, size, saved, 'buraco', 0, async (page) => {
    for (const card of ['3S', '4S', '5S']) await page.click(await cardAt(page, card));
    await page.drag(await cardAt(page, '4S'), await page.run(`
      const { x, y, width, height } = document.querySelector('.zone').getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };`));
    await settle(page);
    await expect(page, 'view().melds[0].length === 1', 'não baixou');
    await page.drag(await page.run(`return spot('.meld.movable')`), await cardAt(page, 'QD'));
    await settle(page);
    await expect(page, 'view().melds[0].length === 0', 'não levantou');
    await play(page, 'QD', size);
  });
  add(`buraco, ${screen}, ${view}: compra`, size, saved, 'buraco', 2, async (page) => {
    await page.drag(await cardAt(page, 'stock'), await cardAt(page, 'KH'));
    await expect(page, 'view().phase !== "draw"', 'não comprou');
  });
}

add('tressete: a vaza aparece nas últimas jogadas', SCREENS['em pé'], {}, 'tressete', 0, async (page) => {
  await play(page, '2S', SCREENS['em pé']);
  await page.until(`!table.busy && document.querySelector('.controls .tool') !== null`);
  await page.click(await page.run(`return spot('.controls .tool:first-child')`));
  await expect(page, `document.querySelectorAll('.plays li:first-child figure').length === 4`, 'a vaza não tem as quatro cartas');
});
for (const size of [[320, 568], [667, 375]]) for (const position of ['above', 'below']) for (const game of ['tressete', 'batidinha', 'buraco']) {
  add(`${game}: botões inteiros, ${size.join('x')}, ${position}`, size, { [`${game}-actions-position`]: position }, game, 0, async (page) => {
    await page.run(`document.querySelector('.prompt').scrollIntoView({ block: 'end' })`);
    const cut = await page.run(`return [...document.querySelectorAll('.controls button')]
      .filter((button) => button.scrollWidth > button.clientWidth + 1).map((button) => button.textContent)`);
    if (cut.length > 0) throw new Error(`texto cortado: ${cut.join(', ')}`);
    await expect(page, `spot('.controls button') !== null`, 'os botões não respondem ao toque');
  });
}

add('buraco: as opções do menu mudam a mesa', SCREENS['em pé'], {}, 'buraco', 1, async (page) => {
  const choose = (name, label) => page.run(`[...document.querySelectorAll('input[name="${name}"]')]
    .find((input) => input.closest('label').textContent.startsWith('${label}')).click()`);
  await expect(page, `document.querySelector('.canasta-clean') !== null`, 'a borda da canastra não aparece');
  await choose('canasta-indicator', 'Texto');
  await sleep(100);
  await expect(page, `document.querySelector('.canasta-clean') === null && document.querySelector('.meld .clean').textContent === 'Limpa'`, 'a canastra não mudou para texto');
  await choose('meld-style', 'Inteiras, em colunas');
  await sleep(100);
  await expect(page, `document.querySelector('.meld.column') !== null`, 'os jogos não ficaram em colunas');
  await expect(page, `localStorage.getItem('opendeck:buraco-canasta-indicator:') === 'label'`, 'a opção não foi guardada');
});

const filter = process.argv[2] ?? '';
const queue = cases.filter(({ name }) => name.includes(filter));
const total = queue.length;
const failures = [];
const server = await createServer({ root, configLoader: 'runner', logLevel: 'error', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const address = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await openBrowser();
try {
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { name, size, saved, game, scenario, steps } = next;
      let page;
      try {
        page = await openTable(browser, address, size, saved, game, scenario);
        await steps(page);
        if (page.errors.length > 0) throw new Error(page.errors.join('\n'));
      } catch (error) {
        failures.push(`${name}\n  ${error.message}`);
      } finally {
        await page?.close();
      }
    }
  }));
} finally {
  await browser.close();
  await server.close();
}
for (const failure of failures) console.error(`FALHA ${failure}`);
console.log(`${total - failures.length} de ${total} passaram`);
process.exit(failures.length > 0 || total === 0 ? 1 : 0);
