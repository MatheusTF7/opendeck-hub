import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { HostLink, LinkHandlers } from './client';
import { LocalRoom } from './localRoom';
import type { Connection } from './room';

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

/** Dentro do app Android, a sala atende a rede local sem precisar de internet. */
export const inApp = Capacitor.isNativePlatform();

/** Sala hospedada neste celular: a `Room` roda aqui, e o plugin nativo cuida só da rede. */
export class AppHost {
  private urls: string[] = [];
  private readonly guests = new Map<number, Connection>();
  private readonly local: LocalRoom;
  private listeners: PluginListenerHandle[] = [];
  private addressCheck: ReturnType<typeof setInterval> | undefined;
  private port = 0;

  private constructor(fresh: boolean) {
    this.local = new LocalRoom(() => this.urls, fresh);
  }

  private get room() {
    return this.local.room;
  }

  /** `fresh`: uma sala nova, em vez de retomar a última. */
  static async open(fresh = false): Promise<AppHost> {
    const host = new AppHost(fresh);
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
    // O anfitrião pode trocar de Wi-Fi ou ligar o roteador com a sala aberta.
    this.addressCheck = setInterval(() => void this.refreshUrls(), 4_000);
  }

  private async refreshUrls(): Promise<void> {
    const { addresses } = await LanHost.addresses();
    const urls = addresses.map((address) => `http://${address}:${this.port}/#rede`);
    if (urls.join() === this.urls.join()) return;
    this.urls = urls;
    this.room.announce();
  }

  connect(handlers: LinkHandlers): HostLink {
    return this.local.connect(handlers);
  }

  /** A partida fica salva e continua quando a sala for aberta de novo. */
  close(): void {
    clearInterval(this.addressCheck);
    this.local.close();
    for (const listener of this.listeners) void listener.remove();
    void LanHost.stop();
  }
}
