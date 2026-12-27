import { renderSVG } from 'uqr';
import { QrGuest } from '../net/qrLink';
import { QrSignalError } from '../net/qrSignal';
import { h } from './dom';
import { linkDetails } from './linkDetails';
import { screen } from './shell';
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
  const heading = h('h2', { className: 'heading' }, 'Agora mostre este código para quem criou a sala');
  const status = h('p', { className: 'status', role: 'status' }, 'Convite lido! Preparando o seu código…');
  const details = linkDetails('Convidado');
  details.add(guest.log);
  const close = () => {
    letScreenSleep();
    guest.close();
  };
  const exit = () => {
    close();
    onExit();
  };
  root.replaceChildren(
    screen('answer', 'Falta um passo', exit, h('section', {}, heading, qr, status), details.element),
  );
  guest.answer(offer).then(
    (answer) => {
      qr.innerHTML = renderSVG(answer, { border: 2 });
      qr.hidden = false;
      status.textContent = 'A sala abre sozinha quando a câmera dele ler o código. Deixe esta tela aberta.';
    },
    (error: unknown) => {
      guest.log.add(`erro: ${String(error)}`);
      heading.textContent = 'Não deu certo';
      status.textContent =
        error instanceof QrSignalError
          ? `${error.message}. Peça um novo QR code ao anfitrião.`
          : 'Este navegador não conseguiu abrir a ligação direta.';
    },
  );
  return { close };
}
