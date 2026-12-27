import type { SeatUpdate } from '../core/match';
import type { Seat } from '../core/table';

/** Quem hospeda decide se a animação de embaralhar e dar as cartas aparece. */
export interface DealControl {
  /** Este aparelho é o do anfitrião. */
  readonly canSkip: boolean;
  /** Vale para todos: a animação nunca aparece. */
  readonly always: boolean;
  /** Esta mesa pulou a animação em andamento: avisa as outras. */
  skip(): void;
  setAlways(on: boolean): void;
}

/** De onde a mesa recebe a partida: deste aparelho ou de um host na rede. */
export interface TablePort<Event, View, Action> {
  /** Lugar de quem usa este aparelho; null se ele passa de mão em mão. */
  readonly seat: Seat | null;
  readonly names: readonly string[];
  readonly hideHands: boolean;
  readonly finishLabel: string;
  readonly deal: DealControl;
  viewFor(seat: Seat): View;
  subscribe(seat: Seat, listener: (update: SeatUpdate<Event, View>) => void): () => void;
  /** Lança RuleError se já for possível saber que a ação não vale. */
  send(seat: Seat, action: Action): void;
  /** A mesa terminou de animar e pode receber a próxima jogada. */
  ready?(next: Seat | null): void;
  /** A mesa foi fechada. */
  close?(): void;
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
  /** O anfitrião pulou a animação de embaralhar e dar as cartas. */
  skipDeal(): void;
  /** Nomes e presença mudam durante a partida. */
  setPlayers(port: AnyPort, online: readonly boolean[]): void;
  close(): void;
}
