import type { SeatView, Settings } from '../core/match';
import type { Seat } from '../core/table';

/** Caminho do WebSocket no aparelho que hospeda. */
export const PLAY_PATH = '/play';
export const PING_MS = 4_000;
/** Sem notícias por este tempo, a conexão é considerada perdida (dos dois lados). */
export const SILENCE_MS = 12_000;

export type ClientMessage =
  /** Primeira mensagem. O token identifica o jogador e devolve o lugar dele ao reconectar. */
  | { t: 'hello'; token: string }
  | { t: 'ping' }
  /** Sentar em um lugar vazio, ou assumir o de alguém desconectado. */
  | { t: 'sit'; seat: Seat; name: string }
  | { t: 'stand' }
  /** Escolhe o jogo, o tamanho da mesa e as regras combinadas, antes de começar. */
  | { t: 'setup'; game: string; seats: number; settings: Settings }
  | { t: 'start' }
  | { t: 'action'; action: unknown }
  /** Só do anfitrião: pula, para todos, o embaralhar e o dar as cartas em andamento. */
  | { t: 'skipDeal' }
  /** Só do anfitrião: passa a pular sempre, ou volta a mostrar. */
  | { t: 'alwaysSkipDeal'; on: boolean }
  /** Encerra a partida e volta todos para a sala. */
  | { t: 'end' };

export interface RoomInfo {
  playing: boolean;
  game: string;
  settings: Settings;
  you: Seat | null;
  /** Quem recebe esta mensagem é o anfitrião. */
  host: boolean;
  /** Ninguém vê a animação de embaralhar e dar as cartas. */
  skipDeal: boolean;
  /** Um item por lugar da mesa; null se estiver vazio. */
  seats: ({ name: string; online: boolean } | null)[];
  /** Endereços para os outros entrarem; vazio se o host só atende o próprio aparelho. */
  joinUrls: string[];
}

export type HostMessage =
  | { t: 'pong' }
  | { t: 'room'; room: RoomInfo }
  /** Estado completo: início da partida ou reconexão. */
  | { t: 'sync'; view: SeatView }
  | { t: 'update'; events: unknown[]; view: SeatView }
  /** O anfitrião pulou a animação em andamento. */
  | { t: 'skipDeal' }
  | { t: 'error'; message: string }
  /** O mesmo jogador abriu o jogo em outro lugar. */
  | { t: 'replaced' };
