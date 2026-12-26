import { checkSettings, Match, type AnyMatch } from '../core/match';
import { randomSeed } from '../core/rng';
import { findGame, restoreMatch } from '../games';
import type { GameChoice } from './gamePicker';
import type { AnyPort } from './table';

/** Partida local: todos jogam no mesmo aparelho. */
export interface Session {
  names: string[];
  /** Esconde a mão entre um jogador e outro. */
  hideHands: boolean;
  match: AnyMatch;
}

const STORAGE_KEY = 'opendeck:local:2';

export function newSession(
  { game: id, seats, settings }: GameChoice,
  names: string[],
  hideHands: boolean,
): Session {
  const game = findGame(id)!;
  const config = game.configure(seats, checkSettings(game, settings));
  return { names, hideHands, match: Match.create(game, config, randomSeed()) };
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

export function localPort(session: Session, onExit: () => void): AnyPort {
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
      if (match.isOver) clearSession();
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
    return { names, hideHands, match: restoreMatch(match) };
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
