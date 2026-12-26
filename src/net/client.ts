import { PING_MS, PLAY_PATH, SILENCE_MS, type ClientMessage, type HostMessage } from './protocol';

const RETRY_MS = [300, 1_000, 2_000, 4_000];
/** Ao voltar para a tela, quanto esperar uma resposta antes de refazer a conexão. */
const WAKE_MS = 2_000;

export interface LinkHandlers {
  onMessage(message: HostMessage): void;
  onStatus(online: boolean): void;
}

/** Ligação de um jogador com a sala, pela rede ou dentro do próprio host. */
export interface HostLink {
  /** false se não há conexão agora. */
  send(message: ClientMessage): boolean;
  stop(): void;
}

/** Conexão com o host que se refaz sozinha. O lugar volta pelo token. */
export class HostClient implements HostLink {
  private socket: WebSocket | null = null;
  private attempts = 0;
  private lastHeard = 0;
  private stopped = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor(
    private readonly token: string,
    private readonly handlers: LinkHandlers,
  ) {
    this.heartbeat = setInterval(() => {
      if (this.socket && Date.now() - this.lastHeard > SILENCE_MS) this.reconnect();
      else this.send({ t: 'ping' });
    }, PING_MS);
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
    this.connect();
  }

  send(message: ClientMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    clearTimeout(this.wake);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.socket?.close();
    this.socket = null;
  }

  private connect(): void {
    clearTimeout(this.retry);
    this.lastHeard = Date.now();
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${location.host}${PLAY_PATH}`);
    this.socket = socket;
    socket.onopen = () => this.send({ t: 'hello', token: this.token });
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      this.lastHeard = Date.now();
      this.attempts = 0;
      const message = JSON.parse(data as string) as HostMessage;
      if (message.t === 'room') this.handlers.onStatus(true);
      if (message.t !== 'pong') this.handlers.onMessage(message);
    };
    socket.onclose = () => {
      if (this.socket !== socket || this.stopped) return;
      this.socket = null;
      this.handlers.onStatus(false);
      const delay = RETRY_MS[Math.min(this.attempts++, RETRY_MS.length - 1)]!;
      this.retry = setTimeout(() => this.connect(), delay);
    };
  }

  private reconnect(): void {
    const old = this.socket;
    this.socket = null;
    old?.close();
    this.handlers.onStatus(false);
    this.connect();
  }

  /** O sistema pode ter matado a conexão com a tela apagada sem avisar a página. */
  private readonly onVisible = () => {
    if (document.visibilityState !== 'visible' || this.stopped) return;
    if (!this.socket) return this.connect();
    const asked = Date.now();
    if (!this.send({ t: 'ping' })) return;
    clearTimeout(this.wake);
    this.wake = setTimeout(() => {
      if (this.lastHeard < asked) this.reconnect();
    }, WAKE_MS);
  };
}

/** `perfil` na URL separa jogadores no mesmo navegador, para testar com várias abas. */
const profile = new URLSearchParams(location.search).get('perfil') ?? '';
const read = (key: string) => {
  try {
    return localStorage.getItem(`opendeck:${key}:${profile}`);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(`opendeck:${key}:${profile}`, value);
  } catch {
    // Sem armazenamento, o lugar não volta sozinho depois de recarregar a página.
  }
};

export function playerToken(): string {
  const saved = read('token');
  if (saved) return saved;
  // crypto.randomUUID não existe em páginas http, que é o caso na rede local.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const token = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  write('token', token);
  return token;
}

export const savedName = () => read('name') ?? '';
export const saveName = (name: string) => write('name', name);
