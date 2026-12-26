import type { OpenPipe } from './pipe';
import { webSocketUrl } from './pipe';
import { SIGNAL_PATH, type RtcSignal, type SignalReply, type SignalRequest } from './signalProtocol';

/**
 * Na mesma rede, os celulares se acham sozinhos. O servidor STUN só informa a cada um o próprio
 * endereço público, o que ajuda quando o roteador esconde os aparelhos uns dos outros.
 */
const RTC_CONFIG: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] };
const CONNECT_MS = 15_000;
const WAITING_MS = 60_000;
const WAITING = 'Esperando o anfitrião abrir a sala…';

/** Endereço do serviço quando ele não está junto do site, como no GitHub Pages. */
const SIGNAL_ORIGIN = import.meta.env.VITE_SIGNAL_URL?.replace(/^http/, 'ws').replace(/\/+$/, '');

/** O modo `pages` publica só arquivos: sem um endereço à parte, não há serviço. */
export const HAS_SIGNAL = import.meta.env.MODE === 'web' || !!SIGNAL_ORIGIN;

export const signalUrl = (code: string) =>
  SIGNAL_ORIGIN ? SIGNAL_ORIGIN + SIGNAL_PATH + code : webSocketUrl(SIGNAL_PATH + code);

/** Uma ponta da ligação direta, já com a troca de mensagens de apresentação em ordem. */
class Call {
  readonly peer = new RTCPeerConnection(RTC_CONFIG);
  private steps = Promise.resolve();

  constructor(
    private readonly signal: (data: RtcSignal) => void,
    private readonly onFail: () => void,
  ) {
    this.peer.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      const { candidate: text, sdpMid, sdpMLineIndex } = candidate;
      signal({ candidate: { candidate: text, sdpMid, sdpMLineIndex } });
    };
    this.peer.onconnectionstatechange = () => {
      if (this.peer.connectionState === 'failed') onFail();
    };
  }

  offer(): void {
    this.step(() => this.describe('offer'));
  }

  /** Um passo por vez: um endereço só vale depois da descrição que veio antes dele. */
  receive(data: RtcSignal): void {
    this.step(async () => {
      if ('candidate' in data) return this.peer.addIceCandidate(data.candidate);
      await this.peer.setRemoteDescription(data.sdp);
      if (data.sdp.type === 'offer') await this.describe('answer');
    });
  }

  private async describe(type: 'offer' | 'answer'): Promise<void> {
    await this.peer.setLocalDescription();
    this.signal({ sdp: { type, sdp: this.peer.localDescription!.sdp } });
  }

  private step(run: () => Promise<void>): void {
    this.steps = this.steps.then(run).catch(() => this.onFail());
  }
}

/** Convidado: acha o anfitrião pelo código e abre um canal direto com ele. */
export const guestPipe =
  (code: string): OpenPipe =>
  (events) => {
    const signal = new WebSocket(signalUrl(code));
    const say = (message: SignalRequest) => {
      if (signal.readyState === WebSocket.OPEN) signal.send(JSON.stringify(message));
    };
    let call: Call | null = null;
    let channel: RTCDataChannel | null = null;
    let done = false;
    const finish = (problem?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.close();
      call?.peer.close();
      // Sempre depois de quem chamou terminar, como nos eventos do navegador.
      queueMicrotask(() => events.onClose(problem));
    };
    let answered = false;
    const noRoute = () =>
      finish(
        answered
          ? 'Não deu para ligar ao anfitrião. Confira se estão no mesmo Wi-Fi. Tentando de novo…'
          : 'O anfitrião não respondeu. Ele pode estar com o jogo fora da tela. Tentando de novo…',
      );
    let timer = setTimeout(() => finish(), CONNECT_MS);

    const dial = () => {
      clearTimeout(timer);
      timer = setTimeout(noRoute, CONNECT_MS);
      call?.peer.close();
      answered = false;
      call = new Call((data) => say({ t: 'signal', data }), noRoute);
      const opened = (channel = call.peer.createDataChannel('sala'));
      opened.onopen = () => {
        clearTimeout(timer);
        // Já estamos ligados direto: o serviço não é mais necessário.
        signal.close();
        events.onOpen();
      };
      opened.onmessage = ({ data }) => events.onMessage(String(data));
      opened.onclose = () => {
        if (opened === channel) finish();
      };
      call.offer();
    };

    signal.onopen = () => say({ t: 'guest' });
    signal.onmessage = ({ data }) => {
      const reply = JSON.parse(String(data)) as SignalReply;
      if (reply.t === 'signal') {
        answered = true;
        call?.receive(reply.data);
      } else if (reply.t === 'ready') dial();
      else if (reply.t === 'waiting') {
        // O serviço avisa quando o anfitrião chegar; refazer de vez em quando evita uma conexão morta.
        clearTimeout(timer);
        timer = setTimeout(() => finish(WAITING), WAITING_MS);
        events.onWaiting(WAITING);
      }
    };
    signal.onclose = () => {
      if (channel?.readyState !== 'open') finish();
    };

    return {
      send(data) {
        if (channel?.readyState !== 'open') return false;
        channel.send(data);
        return true;
      },
      close: () => finish(),
    };
  };

export interface GuestChannel {
  send(data: string): void;
  close(): void;
}

interface GuestCallOptions {
  signal(data: RtcSignal): void;
  onOpen(channel: GuestChannel): void;
  onMessage(data: string): void;
  /** Chamado uma vez, mesmo que o canal nunca tenha aberto. */
  onClose(): void;
}

/** Anfitrião: atende a ligação de um convidado. */
export class GuestCall {
  private readonly call: Call;
  private readonly timer: ReturnType<typeof setTimeout>;
  private done = false;
  isOpen = false;

  constructor(private readonly options: GuestCallOptions) {
    this.call = new Call(options.signal, () => this.finish());
    this.timer = setTimeout(() => this.finish(), CONNECT_MS);
    this.call.peer.ondatachannel = ({ channel }) => {
      const open = () => {
        clearTimeout(this.timer);
        this.isOpen = true;
        options.onOpen({
          send: (data) => {
            if (channel.readyState === 'open') channel.send(data);
          },
          // Fechar o canal, e não a ligação, entrega antes o que já foi enviado.
          close: () => {
            channel.close();
            setTimeout(() => this.finish(), 1_000);
          },
        });
      };
      channel.onmessage = ({ data }) => options.onMessage(data as string);
      channel.onclose = () => this.finish();
      if (channel.readyState === 'open') open();
      else channel.onopen = open;
    };
  }

  receive(data: RtcSignal): void {
    if (!this.done) this.call.receive(data);
  }

  finish(): void {
    if (this.done) return;
    this.done = true;
    clearTimeout(this.timer);
    this.call.peer.close();
    this.options.onClose();
  }
}
