import type { SignalReply } from '../src/net/signalProtocol';

/** Quem é cada conexão. Sobrevive à hibernação do serviço, por isso é só dado. */
export type Role = { kind: 'new' } | { kind: 'host' } | { kind: 'guest'; id: string };

export interface Peer {
  role: Role;
  send(reply: SignalReply): void;
  close(): void;
}

export interface KeyStore {
  get(): Promise<string | undefined>;
  set(key: string): Promise<void>;
}

const MAX_MESSAGE = 16_384;
const MAX_PEERS = 16;

/**
 * Ponto de encontro de uma sala. Não guarda nada além da chave do anfitrião:
 * tudo o mais é lido das conexões abertas, porque o serviço pode hibernar entre mensagens.
 */
export class Meeting {
  constructor(
    private readonly peers: () => Peer[],
    private readonly key: KeyStore,
  ) {}

  get isFull(): boolean {
    return this.peers().length >= MAX_PEERS;
  }

  async receive(peer: Peer, raw: unknown): Promise<void> {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return peer.close();
    let message: Record<string, unknown>;
    try {
      message = Object(JSON.parse(raw));
    } catch {
      return peer.close();
    }
    if (message.t === 'host') return this.host(peer, message.key);
    if (message.t === 'guest') return this.guest(peer);
    if (message.t === 'signal') return this.relay(peer, message.to, message.data);
  }

  private async host(peer: Peer, key: unknown): Promise<void> {
    if (peer.role.kind !== 'new' || typeof key !== 'string' || !/^[0-9a-f]{32}$/.test(key)) {
      return peer.close();
    }
    const owner = await this.key.get();
    if (owner !== undefined && owner !== key) {
      peer.send({ t: 'taken' });
      return peer.close();
    }
    await this.key.set(key);
    for (const other of this.peers()) {
      if (other.role.kind !== 'host') continue;
      other.role = { kind: 'new' };
      other.send({ t: 'replaced' });
      other.close();
    }
    peer.role = { kind: 'host' };
    peer.send({ t: 'hosting' });
    for (const other of this.peers()) if (other.role.kind === 'guest') other.send({ t: 'ready' });
  }

  private guest(peer: Peer): void {
    if (peer.role.kind !== 'new') return peer.close();
    peer.role = { kind: 'guest', id: crypto.randomUUID() };
    peer.send({ t: this.findHost() ? 'ready' : 'waiting' });
  }

  private relay(peer: Peer, to: unknown, data: unknown): void {
    // O conteúdo não é interpretado aqui; quem recebe valida.
    const payload = data as Extract<SignalReply, { t: 'signal' }>['data'];
    if (peer.role.kind === 'guest') {
      this.findHost()?.send({ t: 'signal', from: peer.role.id, data: payload });
    } else if (peer.role.kind === 'host') {
      this.peers()
        .find(({ role }) => role.kind === 'guest' && role.id === to)
        ?.send({ t: 'signal', data: payload });
    }
  }

  private findHost(): Peer | undefined {
    return this.peers().find(({ role }) => role.kind === 'host');
  }
}
