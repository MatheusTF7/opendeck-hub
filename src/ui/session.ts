import { Match } from '../core/match';
import { randomSeed } from '../core/rng';
import {
  defaultConfig,
  tressete,
  type TresseteConfig,
  type TresseteEvent,
  type TresseteState,
  type TresseteView,
} from '../games/tressete/rules';

export type TresseteMatch = Match<TresseteConfig, TresseteState, TresseteEvent, TresseteView>;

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

export function saveSession({ names, hideHands, match }: Session): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ names, hideHands, match: match.serialize() }),
    );
  } catch {
    // Sem armazenamento (modo privado, cota cheia) a partida segue, só não é retomável.
  }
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

export function clearSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nada a limpar.
  }
}
