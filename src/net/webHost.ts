import { randomToken, type HostLink, type LinkHandlers } from './client';
import { HOST_HASH, roomHash } from './invite';
import type { LinkLog } from './linkLog';
import { LocalRoom } from './localRoom';
import type { Connection } from './room';
import { QrHost } from './qrLink';
import { GuestCall, HAS_SIGNAL, signalUrl } from './rtc';
import { readSaved, writeSaved } from './storage';
import {
  CODE_ALPHABET,
  CODE_LENGTH,
  CODE_PATTERN,
  type RtcSignal,
  type SignalReply,
  type SignalRequest,
} from './signalProtocol';

const STORAGE_KEY = 'web-room';
const RETRY_MS = 3_000;
const KEEPALIVE_MS = 20_000;
const MAX_GUESTS = 12;
const OFFLINE = 'Sem o serviço de salas: para entrar agora, use o botão “Sem internet”.';

const roomUrl = (code: string) => location.origin + location.pathname + roomHash(code);

/** O código da sala deste navegador, se ele já abriu alguma. */
export const ownCode = () => savedId()?.code;

/**
 * Sala hospedada por este navegador; os convidados chegam por ligação direta (WebRTC), pelo
 * código da sala quando há o serviço de apresentação, ou por QR codes (`qrLink.ts`), sem ele.
 */
export class WebHost {
  private readonly local: LocalRoom;
  private readonly qr: QrHost;
  /** O código é reaproveitado, para o link antigo continuar valendo ao reabrir a sala. */
  private id = savedId() ?? newId();
  private readonly guests = new Map<string, GuestCall>();
  private signal: WebSocket | null = null;
  private heard = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private keepalive: ReturnType<typeof setInterval> | undefined;
  private handlers: LinkHandlers | null = null;
  private closed = false;

  readonly invite = (log: LinkLog) => this.qr.invite(log);

  /** `fresh`: uma sala nova, em vez de retomar a última. O código continua o mesmo. */
  constructor(fresh = false) {
    this.local = new LocalRoom(() => (HAS_SIGNAL ? [roomUrl(this.id.code)] : []), fresh);
    this.qr = new QrHost(this.local.room);
    if (!HAS_SIGNAL) {
      history.replaceState(history.state, '', HOST_HASH);
      return;
    }
    this.keepalive = setInterval(() => this.checkSignal(), KEEPALIVE_MS);
    document.addEventListener('visibilitychange', this.onReturn);
    window.addEventListener('online', this.onReturn);
    this.showCode();
    this.listen();
  }

  /** Parar a ligação fecha a sala: sem o anfitrião não há partida. */
  connect(handlers: LinkHandlers): HostLink {
    this.handlers = handlers;
    const link = this.local.connect(handlers);
    return {
      send: link.send,
      stop: () => {
        link.stop();
        this.close();
      },
    };
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.retry);
    clearInterval(this.keepalive);
    document.removeEventListener('visibilitychange', this.onReturn);
    window.removeEventListener('online', this.onReturn);
    this.signal?.close();
    for (const guest of [...this.guests.values()]) guest.finish();
    this.qr.close();
    this.local.close();
  }

  /** O endereço da página é o convite, e reabre a sala se o navegador a recarregar. */
  private showCode(): void {
    history.replaceState(history.state, '', roomHash(this.id.code));
  }

  // ---- Serviço de apresentação: fica aberto para quem chegar ou voltar ----

  private listen(): void {
    clearTimeout(this.retry);
    this.heard = Date.now();
    const signal = new WebSocket(signalUrl(this.id.code));
    this.signal = signal;
    signal.onopen = () => this.say({ t: 'host', key: this.id.key });
    signal.onmessage = ({ data }) => {
      if (this.signal !== signal) return;
      this.heard = Date.now();
      if (data !== 'pong') this.receive(JSON.parse(String(data)) as SignalReply);
    };
    signal.onclose = () => {
      if (this.signal === signal) this.lostSignal();
    };
  }

  private lostSignal(): void {
    this.signal = null;
    if (this.closed) return;
    this.handlers?.onStatus(OFFLINE);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.listen(), RETRY_MS);
  }

  private say(message: SignalRequest): void {
    if (this.signal?.readyState === WebSocket.OPEN) this.signal.send(JSON.stringify(message));
  }

  private checkSignal(): void {
    if (this.signal?.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.heard > KEEPALIVE_MS * 2) {
      const dead = this.signal;
      this.lostSignal();
      dead.close();
    } else this.signal.send('ping');
  }

  /** Ao voltar para a tela, refaz logo a ligação em vez de esperar a próxima tentativa. */
  private readonly onReturn = () => {
    if (this.closed || document.visibilityState !== 'visible') return;
    if (!this.signal) this.listen();
    else this.checkSignal();
  };

  private receive(reply: SignalReply): void {
    switch (reply.t) {
      case 'hosting':
        this.handlers?.onStatus(null);
        return;
      case 'taken': {
        // Código sorteado já em uso: sorteia outro. A partida salva continua.
        const old = this.signal;
        this.signal = null;
        old?.close();
        this.id = newId();
        this.showCode();
        this.local.room.announce();
        this.listen();
        return;
      }
      case 'replaced':
        this.close();
        this.handlers?.onMessage({ t: 'replaced' });
        return;
      case 'signal':
        if (reply.from) this.answer(reply.from, reply.data);
    }
  }

  // ---- Convidados ----

  private answer(from: string, data: RtcSignal): void {
    if (typeof data !== 'object' || data === null) return;
    const isOffer = 'sdp' in data && data.sdp.type === 'offer';
    // Uma oferta nova do mesmo convidado recomeça a ligação dele.
    if (isOffer) this.guests.get(from)?.finish();
    if (!this.guests.has(from)) {
      if (!isOffer || !this.makeSpace()) return;
      this.guests.set(from, this.pickUp(from));
    }
    this.guests.get(from)!.receive(data);
  }

  /** Depois de um tempo fora da tela chegam ofertas velhas; elas não podem barrar as novas. */
  private makeSpace(): boolean {
    if (this.guests.size < MAX_GUESTS) return true;
    const stale = [...this.guests.values()].find((guest) => !guest.isOpen);
    stale?.finish();
    return stale !== undefined;
  }

  private pickUp(from: string): GuestCall {
    const { room } = this.local;
    let connection: Connection | null = null;
    const call: GuestCall = new GuestCall({
      signal: (data) => this.say({ t: 'signal', to: from, data }),
      onOpen: (channel) => {
        connection = {
          send: (message) => channel.send(JSON.stringify(message)),
          close: () => channel.close(),
        };
        room.connect(connection);
      },
      onMessage: (data) => {
        if (connection) room.receive(connection, data);
      },
      onClose: () => {
        if (this.guests.get(from) === call) this.guests.delete(from);
        if (connection) room.disconnect(connection);
      },
    });
    return call;
  }
}

interface RoomId {
  code: string;
  key: string;
}

function savedId(): RoomId | null {
  try {
    const saved = JSON.parse(readSaved(STORAGE_KEY) ?? '') as RoomId;
    return CODE_PATTERN.test(saved.code) && saved.key ? saved : null;
  } catch {
    return null; // Primeira sala deste navegador.
  }
}

function newId(): RoomId {
  // 256 não é múltiplo de 31: descarta a sobra para todas as letras terem a mesma chance.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = '';
  while (code.length < CODE_LENGTH) {
    const byte = crypto.getRandomValues(new Uint8Array(1))[0]!;
    if (byte < limit) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  const id = { code, key: randomToken() };
  writeSaved(STORAGE_KEY, JSON.stringify(id));
  return id;
}
