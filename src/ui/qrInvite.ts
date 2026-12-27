import { renderSVG } from 'uqr';
import { LinkLog } from '../net/linkLog';
import type { QrInvite } from '../net/qrLink';
import { QrSignalError } from '../net/qrSignal';
import { h } from './dom';
import { linkDetails } from './linkDetails';
import { QrCamera } from './qrCamera';
import { action, screen } from './shell';

/** Tela do anfitrião: mostra o convite e, embaixo, lê a resposta de cada convidado. */
export function openQrInvite(newInvite: (log: LinkLog) => Promise<QrInvite>): { close(): void; readonly isOpen: boolean } {
  const qr = h('div', { className: 'qr', role: 'img', ariaLabel: 'QR code do convite' });
  const camera = new QrCamera({
    purpose: 'ela lê o QR code do convidado',
    noCamera: 'Este aparelho não tem câmera. Abra a sala em um celular.',
  });
  const { video } = camera;
  const status = h('p', { className: 'status', role: 'status' }, 'Abrindo a câmera…');
  const retry = action('Tentar de novo', () => void run());
  const details = linkDetails('Anfitrião');
  const steps = h(
    'ol',
    { className: 'steps' },
    h('li', {}, h('h2', {}, 'O convidado lê este QR code'), h('p', {}, 'Ele toca em Entrar em uma sala.'), qr),
    h(
      'li',
      {},
      h('h2', {}, 'Você lê o que aparecer na tela dele'),
      h('div', { className: 'viewfinder' }, video, h('span', { className: 'aim' })),
    ),
  );
  const dialog = h(
    'dialog',
    { className: 'sheet' },
    screen(
      'direct',
      'Ligar por QR code',
      () => close(),
      h('p', { className: 'about' }, 'Um convidado por vez, todos no mesmo Wi-Fi. A partida não usa internet.'),
      steps,
      details.element,
      h('footer', {}, status, retry, action('Concluir', () => close(), 'plain')),
    ),
  );

  let closed = false;
  let invite: QrInvite | null = null;
  let joined = 0;
  /** Último QR code tratado: ele pode continuar na frente da câmera, já no convite seguinte. */
  let handled = '';

  const close = () => {
    if (closed) return;
    closed = true;
    camera.close();
    invite?.cancel();
    dialog.remove();
  };

  /** Chama um convidado. A câmera só fica acesa até ler o QR code dele. */
  const run = async () => {
    const log = new LinkLog();
    details.add(log);
    invite = null;
    qr.replaceChildren();
    retry.hidden = true;
    steps.hidden = false;
    status.textContent = 'Abrindo a câmera…';
    log.add('abrindo a câmera');
    try {
      // A câmera vem antes do convite: com ela liberada, o navegador deixa de esconder o IP da
      // rede, e a ligação funciona mesmo em roteadores que bloqueiam os nomes `.local`.
      await camera.open();
      if (closed) return;
      status.textContent = 'Preparando o convite…';
      log.add('câmera aberta, preparando o convite');
      const next = await newInvite(log);
      if (closed) return next.cancel();
      invite = next;
      qr.innerHTML = renderSVG(next.url, { border: 2 });
      status.textContent = 'Esperando o QR code do convidado…';
      log.add('esperando a leitura da resposta');
      await acceptOne(next, log);
      if (closed) return;
      joined++;
      rest(joined === 1 ? '1 jogador entrou.' : `${joined} jogadores entraram.`, 'Chamar mais um');
    } catch (error) {
      if (closed) return;
      const message = messageOf(error);
      log.add(`erro: ${message}`);
      invite?.cancel();
      rest(message, 'Tentar de novo');
    }
  };

  const putCameraAway = () => {
    camera.stop();
    steps.hidden = true;
  };

  /** Parado, até o anfitrião pedir outro convite. */
  const rest = (text: string, next: string) => {
    putCameraAway();
    status.textContent = text;
    retry.textContent = next;
    retry.hidden = false;
  };

  /** Lê até achar a resposta deste convite; QR codes errados só geram um aviso. */
  const acceptOne = async (current: QrInvite, log: LinkLog) => {
    for (;;) {
      const text = await camera.read(handled);
      if (text === null) return;
      handled = text;
      try {
        return await current.accept(text, () => {
          putCameraAway();
          status.textContent = 'QR code lido! Ligando os aparelhos…';
        });
      } catch (error) {
        if (!(error instanceof QrSignalError)) throw error;
        log.add(`QR code recusado: ${error.message}`);
        status.textContent = error.message;
      }
    }
  };

  dialog.addEventListener('close', close);
  document.body.append(dialog);
  dialog.showModal();
  void run();
  return {
    close,
    get isOpen() {
      return !closed;
    },
  };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
