import { Match, type SeatUpdate } from '../core/match';
import { randomSeed } from '../core/rng';
import type { Seat } from '../core/table';
import {
  defaultConfig,
  tressete,
  type TresseteAction,
  type TresseteConfig,
  type TresseteEvent,
  type TresseteState,
  type TresseteView,
} from '../games/tressete/rules';

type TresseteMatch = Match<TresseteConfig, TresseteState, TresseteEvent, TresseteView>;

/** De onde a mesa recebe a partida: deste aparelho ou de um host na rede. */
export interface TablePort {
  /** Lugar de quem usa este aparelho; null se ele passa de mão em mão. */
  readonly seat: Seat | null;
  readonly names: readonly string[];
  readonly hideHands: boolean;
  readonly finishLabel: string;
  viewFor(seat: Seat): TresseteView;
  subscribe(
    seat: Seat,
    listener: (update: SeatUpdate<TresseteEvent, TresseteView>) => void,
  ): () => void;
  /** Lança RuleError se já for possível saber que a ação não vale. */
  send(seat: Seat, action: TresseteAction): void;
  /** O jogador tocou em "Sair". */
  onExit(): void;
  /** O jogador fechou o resultado final. */
  onFinish(): void;
}

/** Partida local: todos jogam no mesmo aparelho. */
export interface Session {
  names: string[];
  /** Esconde a mão entre um jogador e outro. */
  hideHands: boolean;
  match: TresseteMatch;
}

const STORAGE_KEY = 'opendeck:tressete:v1';

export function newSession(names: string[], hideHands: boolean, target: number): Session {
  const match = Match.create(tressete, { ...defaultConfig, target }, randomSeed());
  return { names, hideHands, match };
}

function saveSession({ names, hideHands, match }: Session): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ names, hideHands, match: match.serialize() }),
    );
  } catch {
    // Sem armazenamento (modo privado, cota cheia) a partida segue, só não é retomável.
  }
}

export function localPort(session: Session, onExit: () => void): TablePort {
  const { names, hideHands, match } = session;
  saveSession(session);
  return {
    seat: null,
    names,
    hideHands,
    finishLabel: 'Voltar ao início',
    viewFor: (seat) => match.viewFor(seat),
    subscribe: (seat, listener) => match.subscribe(seat, listener),
    send(seat, action) {
      match.dispatch(seat, action);
      if (match.viewFor(seat).phase === 'gameOver') clearSession();
      else saveSession(session);
    },
    onExit,
    onFinish: onExit,
  };
}

export function loadSession(): Session | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return null;
    const { names, hideHands, match } = JSON.parse(saved);
    return { names, hideHands, match: Match.restore(tressete, match) };
  } catch {
    clearSession();
    return null;
  }
}

function clearSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nada a limpar.
  }
}
