import { h } from './dom';
import { linkCard } from './shell';

/** Só o Chrome, o Edge e parecidos têm este evento; ele não está nos tipos do TypeScript. */
interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

let prompt: InstallPrompt | null = null;
let refresh = () => {};

const isInstalled = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
/** O iPad se apresenta como um Mac, mas só ele tem tela de toque. */
const isApple = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);

/** Guarda o site no aparelho e escuta quando o navegador permite instalar. Só no site publicado. */
export function setUpInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    prompt = event as InstallPrompt;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    prompt = null;
    refresh();
  });
  // Não existe em páginas http, a não ser em localhost.
  navigator.serviceWorker?.register('./sw.js').catch((error) => console.warn('Sem uso offline:', error));
}

/** Convite para instalar; aparece quando o navegador permite, mesmo que a tela já esteja aberta. */
export function installCard(): HTMLElement {
  const card = linkCard('Instalar o OpenDeck', 'Fica na tela inicial e abre mesmo sem internet.', () => {
    if (!prompt) return showAppleSteps();
    // O navegador só deixa usar cada evento uma vez; se a pessoa recusar, ele pode mandar outro.
    void prompt.prompt();
    prompt = null;
    refresh();
  });
  refresh = () => {
    card.hidden = isInstalled() || !(prompt || isApple());
  };
  refresh();
  return card;
}

/** No iPhone e no iPad, só a própria pessoa pode instalar, pelo menu do navegador. */
function showAppleSteps(): void {
  const dialog: HTMLDialogElement = h(
    'dialog',
    { className: 'result', onclose: () => dialog.remove() },
    h('h2', {}, 'Instalar o OpenDeck'),
    h('p', {}, 'Toque em Compartilhar, no navegador, e escolha “Adicionar à Tela de Início”.'),
    h('button', { className: 'primary', type: 'button', onclick: () => dialog.close() }, 'Entendi'),
  );
  document.body.append(dialog);
  dialog.showModal();
}
