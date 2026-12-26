import type { SeatUpdate } from '../core/match';
import type { Seat } from '../core/table';

/** De onde a mesa recebe a partida: deste aparelho ou de um host na rede. */
export interface TablePort<Event, View, Action> {
  /** Lugar de quem usa este aparelho; null se ele passa de mão em mão. */
  readonly seat: Seat | null;
  readonly names: readonly string[];
  readonly hideHands: boolean;
  readonly finishLabel: string;
  viewFor(seat: Seat): View;
  subscribe(seat: Seat, listener: (update: SeatUpdate<Event, View>) => void): () => void;
  /** Lança RuleError se já for possível saber que a ação não vale. */
  send(seat: Seat, action: Action): void;
  /** O jogador tocou em "Sair". */
  onExit(): void;
  /** O jogador fechou o resultado final. */
  onFinish(): void;
}

// Fora da mesa de cada jogo, ninguém olha dentro dos eventos nem da visão.
export type AnyPort = TablePort<any, any, any>;

/** A tela de um jogo em andamento, vista pelo hub. */
export interface GameTable {
  readonly seat: Seat;
  readonly isOver: boolean;
  /** Reconexão: descarta o que faltava animar e mostra o estado atual. */
  sync(view: unknown): void;
  showError(message: string): void;
  /** Nomes e presença mudam durante a partida. */
  setPlayers(port: AnyPort, online: readonly boolean[]): void;
  close(): void;
}
