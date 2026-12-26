import type { Seat } from '../core/table';
import type { TresseteEvent, TresseteView } from '../games/tressete/rules';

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
  | { t: 'start'; target: number }
  | { t: 'action'; action: unknown }
  /** Encerra a partida e volta todos para a sala. */
  | { t: 'end' };

export interface RoomInfo {
  playing: boolean;
  you: Seat | null;
  seats: ({ name: string; online: boolean } | null)[];
  /** Endereços para os outros entrarem; vazio se o host só atende o próprio aparelho. */
  joinUrls: string[];
}

export type HostMessage =
  | { t: 'pong' }
  | { t: 'room'; room: RoomInfo }
  /** Estado completo: início da partida ou reconexão. */
  | { t: 'sync'; view: TresseteView }
  | { t: 'update'; events: TresseteEvent[]; view: TresseteView }
  | { t: 'error'; message: string }
  /** O mesmo jogador abriu o jogo em outro lugar. */
  | { t: 'replaced' };
