// Um Chrome sem janela, controlado pelo protocolo de depuração. Sem dependências: usa o navegador instalado.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChrome() {
  const { CHROME_PATH, PROGRAMFILES, LOCALAPPDATA } = process.env;
  const found = [
    CHROME_PATH,
    PROGRAMFILES && join(PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
    LOCALAPPDATA && join(LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find((path) => path && existsSync(path));
  if (!found) throw new Error('Chrome não encontrado. Informe o caminho em CHROME_PATH.');
  return found;
}

export async function openBrowser() {
  const profile = mkdtempSync(join(tmpdir(), 'opendeck-e2e-'));
  const chrome = spawn(findChrome(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', 'about:blank',
  ]);
  const exited = new Promise((resolve) => chrome.once('exit', resolve));
  const url = await new Promise((resolve, reject) => {
    let text = '';
    chrome.once('error', reject);
    chrome.once('exit', () => reject(new Error(`O Chrome não abriu. ${text}`)));
    chrome.stderr.on('data', (data) => {
      text += data;
      const match = text.match(/ws:\/\/\S+/);
      if (match) resolve(match[0]);
    });
  });
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => Object.assign(socket, { onopen: resolve, onerror: reject }));
  let last = 0;
  const waiting = new Map();
  const errors = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error, method, params, sessionId } = JSON.parse(data);
    if (id) {
      const { resolve, reject } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    } else if (method === 'Runtime.exceptionThrown') {
      errors.get(sessionId)?.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    socket.send(JSON.stringify({ id: last, method, params, sessionId }));
  });

  return {
    /** Uma página com armazenamento próprio. */
    async open(address, [width, height]) {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      errors.set(sessionId, []);
      const call = (method, params) => send(method, params, sessionId);
      const mouse = (type, { x, y }) =>
        call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
      const page = {
        errors: errors.get(sessionId),
        async run(body) {
          const { result, exceptionDetails } = await call('Runtime.evaluate', {
            expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true,
          });
          if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
          return result.value;
        },
        async until(condition, ms = 10_000) {
          for (const end = Date.now() + ms; !(await page.run(`return ${condition}`)); await sleep(50)) {
            if (Date.now() > end) throw new Error(`Tempo esgotado: ${condition}`);
          }
        },
        async click(point) {
          await mouse('mousePressed', point);
          await mouse('mouseReleased', point);
          await sleep(60);
        },
        /** `aim`, com o dedo já em `to`, pode devolver o ponto exato onde soltar. */
        async drag(from, to, aim = async () => null) {
          await mouse('mousePressed', from);
          for (let i = 1; i <= 5; i++) {
            await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 5, y: from.y + ((to.y - from.y) * i) / 5 });
          }
          await sleep(120);
          const end = (await aim()) ?? to;
          await mouse('mouseMoved', end);
          await sleep(100);
          await mouse('mouseReleased', end);
          await sleep(80);
        },
        close: () => send('Target.disposeBrowserContext', { browserContextId }),
      };
      await call('Page.enable');
      await call('Runtime.enable');
      await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await call('Page.navigate', { url: address });
      return page;
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await exited;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
