import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { playerToken, type HostLink, type LinkHandlers } from './client';
import { PING_MS, type ClientMessage } from './protocol';
import { Room, type Connection } from './room';

interface LanHostPlugin {
  start(): Promise<{ port: number }>;
  stop(): Promise<void>;
  addresses(): Promise<{ addresses: string[] }>;
  send(options: { id: number; data: string }): Promise<void>;
  disconnect(options: { id: number }): Promise<void>;
  addListener(
    event: 'open' | 'message' | 'close',
    listener: (event: { id: number; data?: string }) => void,
  ): Promise<PluginListenerHandle>;
}

const LanHost = registerPlugin<LanHostPlugin>('LanHost');
const STORAGE_KEY = 'opendeck:room';

/** No app, este aparelho hospeda a sala; no navegador, só entra na de outro. */
export const canHost = Capacitor.isNativePlatform();

/** Sala hospedada neste celular: a `Room` roda aqui, e o plugin nativo cuida só da rede. */
export class AppHost {
  private urls: string[] = [];
  private readonly guests = new Map<number, Connection>();
  private readonly room = new Room({
    saved: localStorage.getItem(STORAGE_KEY),
    onSave: (saved) => localStorage.setItem(STORAGE_KEY, saved),
    joinUrls: () => this.urls,
  });
  private listeners: PluginListenerHandle[] = [];
  private timers: ReturnType<typeof setInterval>[] = [];
  private port = 0;

  private constructor() {}

  static async open(): Promise<AppHost> {
    const host = new AppHost();
    try {
      await host.start();
    } catch (error) {
      host.close();
      throw error;
    }
    return host;
  }

  private async start(): Promise<void> {
    this.listeners = await Promise.all([
      LanHost.addListener('open', ({ id }) => {
        const guest: Connection = {
          send: (message) => void LanHost.send({ id, data: JSON.stringify(message) }),
          close: () => void LanHost.disconnect({ id }),
        };
        this.guests.set(id, guest);
        this.room.connect(guest);
      }),
      LanHost.addListener('message', ({ id, data }) => {
        const guest = this.guests.get(id);
        if (guest && data !== undefined) this.room.receive(guest, data);
      }),
      LanHost.addListener('close', ({ id }) => {
        const guest = this.guests.get(id);
        this.guests.delete(id);
        if (guest) this.room.disconnect(guest);
      }),
    ]);
    ({ port: this.port } = await LanHost.start());
    await this.refreshUrls();
    this.timers = [
      setInterval(() => this.room.dropSilent(), 2_000),
      // O anfitrião pode trocar de Wi-Fi ou ligar o roteador com a sala aberta.
      setInterval(() => void this.refreshUrls(), 4_000),
    ];
  }

  private async refreshUrls(): Promise<void> {
    const { addresses } = await LanHost.addresses();
    const urls = addresses.map((address) => `http://${address}:${this.port}/#rede`);
    if (urls.join() === this.urls.join()) return;
    this.urls = urls;
    this.room.announce();
  }

  /** O anfitrião também é jogador, mas não precisa da rede para falar com a sala. */
  connect(handlers: LinkHandlers): HostLink {
    const { room } = this;
    let open = true;
    const connection: Connection = {
      // Assíncrono como na rede, para a sala nunca ser chamada no meio de um aviso dela.
      send: (message) => queueMicrotask(() => open && handlers.onMessage(message)),
      close: () => (open = false),
    };
    const send = (message: ClientMessage) => {
      if (open) room.receive(connection, JSON.stringify(message));
      return open;
    };
    room.connect(connection);
    send({ t: 'hello', token: playerToken() });
    const heartbeat = setInterval(() => send({ t: 'ping' }), PING_MS);
    return {
      send,
      stop() {
        open = false;
        clearInterval(heartbeat);
        room.disconnect(connection);
      },
    };
  }

  /** A partida fica salva e continua quando a sala for aberta de novo. */
  close(): void {
    for (const timer of this.timers) clearInterval(timer);
    for (const listener of this.listeners) void listener.remove();
    void LanHost.stop();
  }
}
