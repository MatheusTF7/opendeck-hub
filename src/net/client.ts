import type { OpenPipe, Pipe } from './pipe';
import { PING_MS, SILENCE_MS, type ClientMessage, type HostMessage } from './protocol';
import { readSaved, writeSaved } from './storage';

const OFFLINE = 'Sem conexão. Tentando de novo…';
const RETRY_MS = [300, 1_000, 2_000, 4_000];
/** Ao voltar para a tela, quanto esperar uma resposta antes de refazer a conexão. */
const WAKE_MS = 2_000;

export interface LinkHandlers {
  onMessage(message: HostMessage): void;
  /** O que está errado com a conexão, para mostrar ao jogador; null quando está tudo bem. */
  onStatus(problem: string | null): void;
}

/** Ligação de um jogador com a sala, pela rede ou dentro do próprio host. */
export interface HostLink {
  /** false se não há conexão agora. */
  send(message: ClientMessage): boolean;
  stop(): void;
}

/** Conexão com o host que se refaz sozinha. O lugar volta pelo token. */
export class HostClient implements HostLink {
  private pipe: Pipe | null = null;
  private open = false;
  private attempts = 0;
  private lastHeard = 0;
  private stopped = false;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private wake: ReturnType<typeof setTimeout> | undefined;
  private readonly heartbeat: ReturnType<typeof setInterval>;

  constructor(
    private readonly openPipe: OpenPipe,
    private readonly token: string,
    private readonly handlers: LinkHandlers,
  ) {
    this.heartbeat = setInterval(() => {
      // Antes de abrir, quem controla o prazo é o próprio canal.
      if (this.open && Date.now() - this.lastHeard > SILENCE_MS) this.reconnect();
      else this.send({ t: 'ping' });
    }, PING_MS);
    document.addEventListener('visibilitychange', this.onVisible);
    window.addEventListener('online', this.onVisible);
    this.connect();
  }

  send(message: ClientMessage): boolean {
    return this.open && this.pipe!.send(JSON.stringify(message));
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    clearTimeout(this.wake);
    document.removeEventListener('visibilitychange', this.onVisible);
    window.removeEventListener('online', this.onVisible);
    this.drop();
  }

  private connect(): void {
    clearTimeout(this.retry);
    const pipe: Pipe = this.openPipe({
      onOpen: () => {
        if (this.pipe !== pipe) return;
        this.open = true;
        this.lastHeard = Date.now();
        this.send({ t: 'hello', token: this.token });
      },
      onMessage: (data) => {
        if (this.pipe !== pipe) return;
        this.lastHeard = Date.now();
        this.attempts = 0;
        const message = JSON.parse(data) as HostMessage;
        if (message.t === 'room') this.handlers.onStatus(null);
        if (message.t !== 'pong') this.handlers.onMessage(message);
      },
      onWaiting: (text) => {
        if (this.pipe === pipe) this.handlers.onStatus(text);
      },
      onClose: (problem) => {
        if (this.pipe !== pipe) return;
        this.drop();
        this.handlers.onStatus(problem ?? OFFLINE);
        const delay = RETRY_MS[Math.min(this.attempts++, RETRY_MS.length - 1)]!;
        this.retry = setTimeout(() => this.connect(), delay);
      },
    });
    this.pipe = pipe;
  }

  private drop(): void {
    const old = this.pipe;
    this.pipe = null;
    this.open = false;
    old?.close();
  }

  private reconnect(): void {
    this.drop();
    this.handlers.onStatus(OFFLINE);
    this.connect();
  }

  /** O sistema pode ter matado a conexão com a tela apagada sem avisar a página. */
  private readonly onVisible = () => {
    if (document.visibilityState !== 'visible' || this.stopped) return;
    const asked = Date.now();
    if (!this.send({ t: 'ping' })) return this.reconnect();
    clearTimeout(this.wake);
    this.wake = setTimeout(() => {
      if (this.open && this.lastHeard < asked) this.reconnect();
    }, WAKE_MS);
  };
}

export function randomToken(): string {
  // crypto.randomUUID não existe em páginas http, que é o caso na rede local.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function playerToken(): string {
  const saved = readSaved('token');
  if (saved) return saved;
  const token = randomToken();
  writeSaved('token', token);
  return token;
}

export const savedName = () => readSaved('name') ?? '';
export const saveName = (name: string) => writeSaved('name', name);
