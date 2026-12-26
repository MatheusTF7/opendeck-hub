import { renderSVG } from 'uqr';
import type { QrInvite } from '../net/qrLink';
import { QrSignalError } from '../net/qrSignal';
import { h, wait } from './dom';

const SCAN_MS = 120;
/** Lado maior da imagem analisada: basta para o QR code e não pesa no celular. */
const SCAN_SIZE = 960;

/** Tela do anfitrião: mostra o convite e, embaixo, lê a resposta de cada convidado. */
export function openQrInvite(newInvite: () => Promise<QrInvite>): { close(): void } {
  const qr = h('div', { className: 'qr', role: 'img', ariaLabel: 'QR code do convite' });
  const video = h('video', { muted: true, playsInline: true, autoplay: true });
  const status = h('p', { role: 'status' }, 'Abrindo a câmera…');
  const retry = h('button', { className: 'primary', type: 'button', hidden: true }, 'Tentar de novo');
  const done = h('button', { className: 'secondary', type: 'button' }, 'Concluir');
  const steps = h(
    'ol',
    {},
    h('li', {}, 'O convidado aponta a câmera do celular para este QR code e abre o link.'),
    h('li', {}, 'O celular dele mostra outro QR code. Aponte a sua câmera para ele.'),
  );
  const dialog = h(
    'dialog',
    { className: 'result scan' },
    h('h2', {}, 'Ligar direto por QR code'),
    steps, qr, video, status, retry, done,
  );

  let closed = false;
  let camera: MediaStream | null = null;
  let invite: QrInvite | null = null;
  let joined = 0;
  /** Último QR code tratado: ele pode continuar na frente da câmera, já no convite seguinte. */
  let handled = '';

  const stopCamera = () => {
    camera?.getTracks().forEach((track) => track.stop());
    camera = null;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    stopCamera();
    invite?.cancel();
    dialog.remove();
  };

  const show = (next: QrInvite) => {
    invite = next;
    qr.innerHTML = renderSVG(next.url, { border: 2 });
  };

  const run = async () => {
    retry.hidden = true;
    qr.hidden = video.hidden = false;
    try {
      // A câmera vem antes do convite: com ela liberada, o navegador deixa de esconder o IP da
      // rede, e a ligação funciona mesmo em roteadores que bloqueiam os nomes `.local`.
      camera = await openCamera();
      if (closed) return stopCamera();
      video.srcObject = camera;
      await video.play();
      const scan = await scanner(video);
      let note = '';
      while (!closed) {
        const next = await newInvite();
        if (closed) return next.cancel();
        show(next);
        status.textContent = note || 'Esperando o QR code do convidado…';
        try {
          await acceptOne(next, scan);
          if (closed) return;
          joined++;
          note = `${joined === 1 ? '1 jogador entrou' : `${joined} jogadores entraram`}. Para chamar mais um, use o novo QR code.`;
        } catch (error) {
          next.cancel();
          note = messageOf(error);
        }
      }
    } catch (error) {
      if (closed) return;
      stopCamera();
      invite?.cancel();
      qr.hidden = video.hidden = true;
      status.textContent = messageOf(error);
      retry.hidden = false;
    }
  };

  /** Lê até achar a resposta deste convite; QR codes errados só geram um aviso. */
  const acceptOne = async (current: QrInvite, scan: () => string | null) => {
    while (!closed) {
      const text = scan();
      if (text && text !== handled) {
        handled = text;
        try {
          status.textContent = 'Ligando…';
          return await current.accept(text);
        } catch (error) {
          if (!(error instanceof QrSignalError)) throw error;
          status.textContent = error.message;
        }
      }
      await wait(SCAN_MS);
    }
  };

  retry.onclick = () => void run();
  done.onclick = close;
  dialog.addEventListener('close', close);
  document.body.append(dialog);
  dialog.showModal();
  void run();
  return { close };
}

async function openCamera(): Promise<MediaStream> {
  // Só existe em páginas HTTPS (ou localhost).
  if (!navigator.mediaDevices) throw new Error('A câmera só funciona no site com HTTPS.');
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError') {
      throw new Error('Libere a câmera para este site nas permissões do navegador: ela lê o QR code do convidado.');
    }
    if (name === 'NotFoundError') throw new Error('Este aparelho não tem câmera. Abra a sala em um celular.');
    throw new Error('Não deu para abrir a câmera. Feche outros apps que estejam usando ela.');
  }
}

/** O leitor só é baixado por quem hospeda. */
async function scanner(video: HTMLVideoElement): Promise<() => string | null> {
  const { default: decodeQR } = await import('qr/decode.js');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  return () => {
    const { videoWidth, videoHeight } = video;
    if (!videoWidth || !videoHeight) return null;
    const scale = Math.min(1, SCAN_SIZE / Math.max(videoWidth, videoHeight));
    const width = Math.round(videoWidth * scale);
    const height = Math.round(videoHeight * scale);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    context.drawImage(video, 0, 0, width, height);
    try {
      return decodeQR(context.getImageData(0, 0, width, height));
    } catch {
      return null; // Nenhum QR code neste quadro.
    }
  };
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
