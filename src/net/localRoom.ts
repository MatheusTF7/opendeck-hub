import type { AnyMatch } from '../core/match';
import { restoreMatch } from '../games';
import { playerToken, type HostLink, type LinkHandlers } from './client';
import { PING_MS, type ClientMessage } from './protocol';
import { Room, type Connection } from './room';
import { readSaved, writeSaved } from './storage';

const STORAGE_KEY = 'room';

/** A partida em andamento na última sala deste aparelho; null se não houver. */
export function savedRoomMatch(): AnyMatch | null {
  try {
    const { match } = JSON.parse(readSaved(STORAGE_KEY) ?? '') as { match: string | null };
    const saved = match === null ? null : restoreMatch(match);
    return saved && !saved.isOver ? saved : null;
  } catch {
    return null; // Nenhuma sala, ou de uma versão que não abre mais.
  }
}

/** Sala hospedada nesta página. Só falta a cada tipo de host trazer os convidados. */
export class LocalRoom {
  readonly room: Room;
  private readonly sweep: ReturnType<typeof setInterval>;
  private closed = false;

  /** `fresh`: uma sala nova, em vez de retomar a última. */
  constructor(joinUrls: () => string[], fresh = false) {
    this.room = new Room({
      saved: readSaved(STORAGE_KEY),
      fresh,
      onSave: (saved) => {
        if (!this.closed) writeSaved(STORAGE_KEY, saved);
      },
      joinUrls,
    });
    this.sweep = setInterval(() => this.room.dropSilent(), 2_000);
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
    room.connect(connection, true);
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
    this.closed = true;
    clearInterval(this.sweep);
  }
}
