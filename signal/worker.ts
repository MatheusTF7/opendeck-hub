import { DurableObject } from 'cloudflare:workers';
import { CODE_PATTERN, SIGNAL_PATH } from '../src/net/signalProtocol';
import { Meeting, type Peer, type Role } from './meeting';

interface Env {
  MEETINGS: DurableObjectNamespace<MeetingPoint>;
  /** Sites em outro endereço que podem usar o serviço, separados por vírgula. */
  ALLOWED_ORIGINS: string;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Só recebe /signal/*; o site em si é servido direto dos arquivos de dist-web (ver wrangler.jsonc). */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const code = url.pathname.slice(SIGNAL_PATH.length);
    if (!url.pathname.startsWith(SIGNAL_PATH) || !CODE_PATTERN.test(code)) {
      return new Response('Não encontrado', { status: 404 });
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Esperava um WebSocket', { status: 426 });
    }
    const origin = request.headers.get('Origin');
    if (!origin || !isAllowed(origin, url, env)) {
      return new Response('Origem recusada', { status: 403 });
    }
    return env.MEETINGS.get(env.MEETINGS.idFromName(code)).fetch(request);
  },
} satisfies ExportedHandler<Env>;

function isAllowed(origin: string, url: URL, env: Env): boolean {
  if (env.ALLOWED_ORIGINS.split(',').includes(origin)) return true;
  return URL.canParse(origin) && new URL(origin).host === url.host;
}

/** Uma instância por código de sala. */
export class MeetingPoint extends DurableObject<Env> {
  private readonly meeting = new Meeting(
    () => this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).map(asPeer),
    {
      get: () => this.ctx.storage.get<string>('key'),
      set: async (key) => {
        await this.ctx.storage.put('key', key);
        await this.ctx.storage.setAlarm(Date.now() + WEEK_MS);
      },
    },
  );

  override async fetch(): Promise<Response> {
    if (this.meeting.isFull) return new Response('Sala cheia', { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    // Hibernação: a sala pode ficar aberta por horas sem manter o serviço ligado.
    this.ctx.acceptWebSocket(server);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    server.serializeAttachment({ kind: 'new' } satisfies Role);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.meeting.receive(asPeer(ws), message);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    ws.close();
  }

  /** Libera o código de salas que ninguém abre há uma semana. */
  override async alarm(): Promise<void> {
    if (this.ctx.getWebSockets().length > 0) await this.ctx.storage.setAlarm(Date.now() + WEEK_MS);
    else await this.ctx.storage.deleteAll();
  }
}

function asPeer(ws: WebSocket): Peer {
  return {
    get role() {
      return ws.deserializeAttachment() as Role;
    },
    set role(role) {
      ws.serializeAttachment(role);
    },
    send: (reply) => ws.send(JSON.stringify(reply)),
    close: () => ws.close(1000),
  };
}
