import type { RngState } from './rng';
import type { Seat } from './table';

/** Uma regra que a mesa combina antes de começar: uma lista de opções ou um número em uma faixa. */
export type GameSetting = {
  id: string;
  label: string;
  default: number;
  /** Com menos gente que isto, a regra não faz diferença e não aparece. */
  minSeats?: number;
} & (
  | {
      choices: readonly { value: number; label: string }[];
      /** Para regras de sim (1) ou não (0): o nome e a explicação ao lado de uma chave. */
      toggle?: { label: string; about: string };
    }
  | { min: number; max: number }
);
/** O valor de cada `GameSetting`, pelo `id`. */
export type Settings = Record<string, number>;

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
  readonly settings: readonly GameSetting[];
  /** `seats` é um dos `seatOptions`; `settings` já vem conferido por `checkSettings`. */
  configure(seats: number, settings: Settings): Config;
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

export function defaultSettings(game: AnyGame): Settings {
  return Object.fromEntries(game.settings.map((setting) => [setting.id, setting.default]));
}

/** As regras que fazem diferença com este número de jogadores. */
export const settingsAt = (game: AnyGame, seats: number) =>
  game.settings.filter(({ minSeats = 0 }) => seats >= minSeats);

/** `raw` pode vir de outro aparelho. Lança RuleError se faltar ou sobrar algum valor. */
export function checkSettings(game: AnyGame, raw: unknown): Settings {
  const values = Object(raw) as Record<string, unknown>;
  return Object.fromEntries(
    game.settings.map((setting) => {
      const value = values[setting.id];
      const valid =
        typeof value === 'number' &&
        ('choices' in setting
          ? setting.choices.some((choice) => choice.value === value)
          : Number.isInteger(value) && value >= setting.min && value <= setting.max);
      if (!valid) throw new RuleError(`${setting.label}: valor inválido`);
      return [setting.id, value];
    }),
  );
}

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

  static fromState<C, S, E, V>(game: GameModule<C, S, E, V>, state: S) {
    return new Match(game, structuredClone(state));
  }

  static restore<C, S, E, V>(game: GameModule<C, S, E, V>, saved: string) {
    const data = JSON.parse(saved) as { game: string; state: S };
    if (data.game !== game.id) throw new Error(`Partida salva de outro jogo: ${data.game}`);
    const match = new Match(game, data.state);
    if (!game.seatOptions.includes(match.seatCount)) throw new RuleError('Número de jogadores inválido na partida salva');
    return match;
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
