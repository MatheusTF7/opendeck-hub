import { h, wait } from './dom';

const SCAN_MS = 120;
/** Lado maior da imagem analisada: basta para o QR code e não pesa no celular. */
const SCAN_SIZE = 960;

/** O que dizer quando a câmera não abre: depende de quem está lendo. */
export interface CameraTexts {
  /** Para que ela serve, depois de "Libere a câmera para este site nas permissões do navegador". */
  purpose: string;
  noCamera: string;
}

/** Câmera que lê QR codes. Só abre com `open`, e precisa de `close` para apagar. */
export class QrCamera {
  readonly video = h('video', { muted: true, playsInline: true, autoplay: true });
  private stream: MediaStream | null = null;
  private scan: () => string | null = () => null;
  private closed = false;

  constructor(private readonly texts: CameraTexts) {}

  /** Rejeita com uma mensagem para o jogador. Pode ser chamado de novo para tentar outra vez. */
  async open(): Promise<void> {
    this.stop();
    const stream = await openCamera(this.texts);
    this.stream = stream;
    if (this.closed) return this.stop();
    this.video.srcObject = stream;
    await this.video.play();
    this.scan = await scanner(this.video);
  }

  /** O próximo QR code diferente de `last`; null se a câmera for fechada antes. */
  async read(last: string): Promise<string | null> {
    while (!this.closed) {
      const text = this.scan();
      if (text && text !== last) return text;
      await wait(SCAN_MS);
    }
    return null;
  }

  close(): void {
    this.closed = true;
    this.stop();
  }

  /** Apaga a câmera; `open` a acende de novo. */
  stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.scan = () => null;
  }
}

async function openCamera({ purpose, noCamera }: CameraTexts): Promise<MediaStream> {
  // Só existe em páginas HTTPS (ou localhost).
  if (!navigator.mediaDevices) throw new Error('A câmera só funciona no site com HTTPS.');
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError') {
      throw new Error(`Libere a câmera para este site nas permissões do navegador: ${purpose}.`);
    }
    if (name === 'NotFoundError') throw new Error(noCamera);
    throw new Error('Não deu para abrir a câmera. Feche outros apps que estejam usando ela.');
  }
}

/** O leitor só é baixado por quem abre a câmera. */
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
