import { OFFER_HASH } from './invite';
import { addressesIn, explainFailure, LinkLog } from './linkLog';
import type { OpenPipe, PipeEvents } from './pipe';
import type { Connection, Room } from './room';
import { offerTag, packAnswer, packOffer, QrSignalError, unpackAnswer, unpackOffer } from './qrSignal';

/**
 * Ligação direta sem serviço nenhum: os dois aparelhos se apresentam por QR codes.
 * Refazer a ligação exige ler os códigos de novo, então aqui nada desiste antes da hora:
 * um silêncio (tela apagada, Wi-Fi oscilando) só suspende o jogador, e o canal continua valendo.
 */
const GATHER_MS = 8_000;
const CONNECT_MS = 15_000;
const MAX_GUESTS = 12;
const LOST = 'Ligação perdida. Se não voltar, leia um novo QR code do anfitrião.';

/** Sem servidor STUN: na mesma rede ele não é necessário, e sem internet só atrasaria. */
const newPeer = () => new RTCPeerConnection({ iceServers: [] });

/** Os endereços precisam ir todos no mesmo QR code, então espera o navegador listar. */
async function describe(peer: RTCPeerConnection, log: LinkLog): Promise<string> {
  await peer.setLocalDescription();
  if (peer.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        peer.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      const check = () => {
        if (peer.iceGatheringState === 'complete') finish();
      };
      const timer = setTimeout(() => {
        log.add('prazo para coletar endereços atingido');
        finish();
      }, GATHER_MS);
      peer.addEventListener('icegatheringstatechange', check);
      check();
    });
  }
  const sdp = peer.localDescription?.sdp;
  if (!sdp || peer.signalingState === 'closed') throw new Error('A ligação foi encerrada antes de preparar o QR code.');
  log.add(`endereços deste aparelho: ${addressesIn(sdp).join(', ') || 'nenhum'}`);
  return sdp;
}

// ---- Anfitrião ----

/** Um convite serve para um jogador só. */
export interface QrInvite {
  /** Endereço para o QR code: a câmera comum do celular já abre o jogo. */
  url: string;
  /**
   * Recebe o texto do QR code do convidado; rejeita se ele não servir ou a ligação falhar.
   * `onRead` avisa que o QR code serve e que a ligação começou: a câmera já pode fechar.
   */
  accept(answer: string, onRead: () => void): Promise<void>;
  /** Descarta o convite, se ninguém entrou por ele. */
  cancel(): void;
}

/** Convidados que entraram por QR code em uma sala deste navegador. */
export class QrHost {
  private readonly peers = new Set<RTCPeerConnection>();

  constructor(private readonly room: Room) {}

  async invite(log: LinkLog): Promise<QrInvite> {
    const peer = newPeer();
    log.watch(peer);
    const channel = peer.createDataChannel('sala');
    let joined = false;
    const cancel = () => {
      if (!joined) peer.close();
    };
    let offer: string;
    let tag: string;
    let advertised: string[];
    try {
      const sdp = await describe(peer, log);
      offer = packOffer(sdp);
      tag = offerTag(sdp);
      advertised = addressesIn(unpackOffer(offer));
      log.add(`endereços no convite: ${advertised.join(', ')}`);
    } catch (error) {
      cancel();
      throw error;
    }
    const opened = new Promise<void>((resolve) => {
      channel.onopen = () => {
        joined = true;
        log.add('canal aberto');
        this.admit(peer, channel);
        resolve();
      };
    });
    return {
      url: location.origin + location.pathname + OFFER_HASH + offer,
      cancel,
      async accept(text, onRead) {
        const answer = unpackAnswer(text);
        if (answer.tag !== tag) {
          throw new QrSignalError('Este QR code é de outro convite. Peça para ler o que está nesta tela.');
        }
        onRead();
        const theirs = addressesIn(answer.sdp);
        log.add(`QR code do convidado lido: ${theirs.join(', ')}`);
        await peer.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
        let timer: ReturnType<typeof setTimeout>;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(
            // Os testes de rede são anotados antes: quem recebe o erro descarta a ligação.
            () =>
              void log.addChecks(peer).then((checks) => {
                log.add('desistiu de esperar');
                reject(new Error(explainFailure(advertised, theirs, checks)));
              }),
            CONNECT_MS,
          );
        });
        await Promise.race([opened, late]).finally(() => clearTimeout(timer));
      },
    };
  }

  close(): void {
    for (const peer of this.peers) peer.close();
    this.peers.clear();
  }

  private admit(peer: RTCPeerConnection, channel: RTCDataChannel): void {
    this.makeSpace();
    this.peers.add(peer);
    let connection: Connection | null = null;
    channel.onmessage = ({ data }) => {
      const raw = String(data);
      // Suspenso por silêncio, o jogador só volta se apresentando de novo.
      if (!connection) {
        if (!isHello(raw)) return;
        const fresh: Connection = {
          send: (message) => {
            if (channel.readyState === 'open') channel.send(JSON.stringify(message));
          },
          close: () => {
            if (connection === fresh) connection = null;
          },
        };
        connection = fresh;
        this.room.connect(fresh);
      }
      this.room.receive(connection, raw);
    };
    channel.onclose = () => {
      this.peers.delete(peer);
      peer.close();
      const last = connection;
      connection = null;
      if (last) this.room.disconnect(last);
    };
  }

  /** Quem refez a ligação deixa a antiga para trás; ela só sai quando faz falta o espaço. */
  private makeSpace(): void {
    if (this.peers.size < MAX_GUESTS) return;
    const stale = [...this.peers].find((peer) => peer.connectionState !== 'connected') ?? [...this.peers][0]!;
    this.peers.delete(stale);
    stale.close();
  }
}

function isHello(raw: string): boolean {
  try {
    return (Object(JSON.parse(raw)) as { t?: unknown }).t === 'hello';
  } catch {
    return false;
  }
}

// ---- Convidado ----

export class QrGuest {
  private readonly peer = newPeer();
  private channel: RTCDataChannel | null = null;
  private events: PipeEvents | null = null;
  private isOpen = false;
  private pendingChecks: ReturnType<typeof setTimeout> | undefined;

  /** `onJoin` é chamado uma vez, quando o anfitrião aceita a resposta. */
  constructor(private readonly onJoin: () => void, readonly log = new LinkLog()) {
    this.log.watch(this.peer);
    this.peer.ondatachannel = ({ channel }) => {
      this.channel = channel;
      channel.onmessage = ({ data }) => {
        if (this.isOpen) this.events?.onMessage(String(data));
      };
      channel.onclose = () => {
        const { events } = this;
        this.events = null;
        this.isOpen = false;
        events?.onClose(LOST);
      };
      const opened = () => {
        clearTimeout(this.pendingChecks);
        this.onJoin();
      };
      if (channel.readyState === 'open') opened();
      else channel.onopen = opened;
    };
    // Enquanto o anfitrião não lê a resposta, a tentativa pode até "falhar"; ela revive quando ele lê.
    this.peer.onconnectionstatechange = () => this.resume();
  }

  /** O texto do QR code que o anfitrião precisa ler. */
  async answer(offer: string): Promise<string> {
    const sdp = unpackOffer(offer);
    this.log.add(`convite lido: ${addressesIn(sdp).join(', ')}`);
    await this.peer.setRemoteDescription({ type: 'offer', sdp });
    const answer = packAnswer(await describe(this.peer, this.log), offerTag(sdp));
    this.log.add(`endereços na resposta: ${addressesIn(unpackAnswer(answer).sdp).join(', ')}`);
    this.pendingChecks = setTimeout(() => void this.log.addChecks(this.peer), CONNECT_MS);
    return answer;
  }

  /** Fechar o canal do jogo não desfaz a ligação: abrir de novo a reaproveita. */
  readonly pipe: OpenPipe = (events) => {
    this.events = events;
    this.isOpen = false;
    queueMicrotask(() => {
      if (this.events !== events) return;
      this.resume();
      if (!this.isOpen) events.onWaiting(LOST);
    });
    return {
      send: (data) => {
        if (this.events !== events || this.channel?.readyState !== 'open') return false;
        this.channel.send(data);
        return true;
      },
      close: () => {
        if (this.events !== events) return;
        this.events = null;
        this.isOpen = false;
      },
    };
  };

  close(): void {
    clearTimeout(this.pendingChecks);
    this.events = null;
    this.peer.close();
  }

  private resume(): void {
    if (this.isOpen || !this.events) return;
    if (this.channel?.readyState !== 'open' || this.peer.connectionState !== 'connected') return;
    this.isOpen = true;
    this.events.onOpen();
  }
}
