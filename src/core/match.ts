import type { RngState } from './rng';
import type { Seat } from './table';

/** O que se escolhe antes de qualquer partida. */
export interface TableOptions {
  /** Um dos `seatOptions` do jogo. */
  seats: number;
  /** Pontos para vencer. */
  target: number;
}

/** O mínimo que toda visão tem. O resto só interessa à mesa do próprio jogo. */
export interface SeatView {
  seat: Seat;
}

/**
 * Contrato de um jogo do hub. Um jogo não conhece tela nem rede.
 * O estado precisa ser JSON puro, para poder ser salvo e retomado.
 */
export interface GameModule<Config, State, Event, View> {
  readonly id: string;
  readonly name: string;
  /** Quantos jogadores a mesa aceita, do menor para o maior. */
  readonly seatOptions: readonly number[];
  /** Com quatro na mesa, quem está frente a frente joga junto. */
  readonly partners: boolean;
  readonly defaultTarget: number;
  configure(options: TableOptions): Config;
  setup(config: Config, rng: RngState): State;
  seatCount(state: State): number;
  isOver(state: State): boolean;
  /**
   * Aplica a ação alterando `draft`, que é uma cópia descartável.
   * `action` pode vir de outro aparelho: valide o formato e lance RuleError se for inválida.
   */
  apply(draft: State, seat: Seat, action: unknown): Event[];
  /** O que este lugar pode ver do estado. Nunca inclua cartas escondidas. */
  viewFor(state: State, seat: Seat): View;
  /** O que este lugar pode ver do evento. Nunca inclua cartas escondidas. */
  eventFor(event: Event, seat: Seat): Event;
}

// A sala e o hub guardam qualquer jogo sem olhar dentro do estado dele.
export type AnyGame = GameModule<any, any, any, any>;
export type AnyMatch = Match<any, any, any, any>;

/** Jogada recusada pelas regras; a mensagem é mostrada ao jogador. */
export class RuleError extends Error {}

export interface SeatUpdate<Event, View> {
  events: Event[];
  view: View;
}

type Listener<Event, View> = (update: SeatUpdate<Event, View>) => void;

/** Partida autoritativa: roda só no host, valida as ações e filtra o que cada lugar recebe. */
export class Match<Config, State, Event, View> {
  private readonly listeners = new Map<Seat, Set<Listener<Event, View>>>();

  private constructor(
    private readonly game: GameModule<Config, State, Event, View>,
    private state: State,
  ) {}

  static create<C, S, E, V>(game: GameModule<C, S, E, V>, config: C, rng: RngState) {
    return new Match(game, game.setup(config, rng));
  }

  static restore<C, S, E, V>(game: GameModule<C, S, E, V>, saved: string) {
    const data = JSON.parse(saved) as { game: string; state: S };
    if (data.game !== game.id) throw new Error(`Partida salva de outro jogo: ${data.game}`);
    return new Match(game, data.state);
  }

  serialize(): string {
    return JSON.stringify({ game: this.game.id, state: this.state });
  }

  get gameId(): string {
    return this.game.id;
  }

  get isOver(): boolean {
    return this.game.isOver(this.state);
  }

  get seatCount(): number {
    return this.game.seatCount(this.state);
  }

  viewFor(seat: Seat): View {
    // Cópia: quem recebe a visão não pode alterar o estado do host.
    return structuredClone(this.game.viewFor(this.state, seat));
  }

  /** Lança RuleError, sem alterar a partida, se a ação não for permitida. */
  dispatch(seat: Seat, action: unknown): void {
    if (!Number.isInteger(seat) || seat < 0 || seat >= this.seatCount) {
      throw new RuleError('Lugar inválido');
    }
    const draft = structuredClone(this.state);
    const events = this.game.apply(draft, seat, action);
    this.state = draft;
    // Lista fixada antes de avisar: um ouvinte pode se inscrever ou sair durante o aviso.
    const recipients = [...this.listeners].flatMap(([listenerSeat, listeners]) =>
      [...listeners].map((listener) => ({ listenerSeat, listener })),
    );
    for (const { listenerSeat, listener } of recipients) {
      listener({
        events: events.map((event) => structuredClone(this.game.eventFor(event, listenerSeat))),
        view: this.viewFor(listenerSeat),
      });
    }
  }

  subscribe(seat: Seat, listener: Listener<Event, View>): () => void {
    const listeners = this.listeners.get(seat) ?? new Set();
    this.listeners.set(seat, listeners.add(listener));
    return () => listeners.delete(listener);
  }
}
