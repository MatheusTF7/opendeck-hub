import { renderSVG } from 'uqr';
import { QrGuest } from '../net/qrLink';
import { QrSignalError } from '../net/qrSignal';
import { h } from './dom';
import { keepScreenOn } from './wakeLock';

interface QrJoinOptions {
  offer: string;
  onJoin(guest: QrGuest): void;
  onExit(): void;
}

/** Tela do convidado: a resposta que o anfitrião precisa ler. */
export function renderQrJoin(root: HTMLElement, { offer, onJoin, onExit }: QrJoinOptions): { close(): void } {
  const letScreenSleep = keepScreenOn();
  const guest = new QrGuest(() => {
    letScreenSleep();
    onJoin(guest);
  });
  const qr = h('div', { className: 'qr', role: 'img', ariaLabel: 'QR code para o anfitrião ler', hidden: true });
  const status = h('p', { role: 'status' }, 'Preparando…');
  const close = () => {
    letScreenSleep();
    guest.close();
  };
  const exit = () => {
    close();
    onExit();
  };
  root.replaceChildren(
    h(
      'div',
      { className: 'home' },
      h(
        'div',
        { className: 'row' },
        h('h1', {}, 'Entrar'),
        h('button', { className: 'exit', type: 'button', onclick: exit }, 'Sair'),
      ),
      h('section', { className: 'invite' }, h('h2', {}, 'Mostre este QR code ao anfitrião'), qr, status),
    ),
  );
  guest.answer(offer).then(
    (answer) => {
      qr.innerHTML = renderSVG(answer, { border: 2 });
      qr.hidden = false;
      status.textContent = 'O jogo abre sozinho quando a câmera dele ler o código. Deixe esta tela aberta.';
    },
    (error: unknown) => {
      status.textContent =
        error instanceof QrSignalError
          ? `${error.message}. Peça um novo QR code ao anfitrião.`
          : 'Este navegador não conseguiu abrir a ligação direta.';
    },
  );
  return { close };
}
