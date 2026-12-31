import { checkSettings, Match, type AnyMatch } from '../core/match';
import { seatPlayers } from '../core/draw';
import { randomSeed } from '../core/rng';
import type { Seat } from '../core/table';
import { findGame, restoreMatch } from '../games';
import { playCpu } from '../games/cpu';
import { cpuLevel, type CpuLevels } from '../games/cpuDifficulty';
import { readSaved, writeSaved } from '../net/storage';
import type { GameChoice } from './choices';
import { recordMatch } from './records';
import type { AnyPort } from './table';

/** Partida local, com CPU ou passando o aparelho de mão em mão. */
export interface Session {
  names: string[];
  /** Esconde a mão entre um jogador e outro. */
  hideHands: boolean;
  /** Com CPU, é o único lugar controlado por uma pessoa. */
  humanSeat?: Seat;
  cpuLevels?: CpuLevels;
  match: AnyMatch;
}

const STORAGE_KEY = 'opendeck:local:2';

export function newSession(
  { game: id, seats, settings }: GameChoice,
  names: string[],
  hideHands: boolean,
  { humanSeat, cpuLevels }: Pick<Session, 'humanSeat' | 'cpuLevels'> = {},
): Session {
  const game = findGame(id)!;
  const config = game.configure(seats, checkSettings(game, settings));
  const players = seatPlayers(names.map((name, seat) => ({ name, human: seat === humanSeat })), settings);
  return {
    names: players.map(({ name }) => name),
    hideHands,
    ...(humanSeat !== undefined && { humanSeat: players.findIndex(({ human }) => human) }),
    ...(cpuLevels && { cpuLevels }),
    match: Match.create(game, config, randomSeed()),
  };
}

function saveSession({ match, ...players }: Session): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...players, match: match.serialize() }),
    );
  } catch {
    // Sem armazenamento (modo privado, cota cheia) a partida segue, só não é retomável.
  }
}

const SKIP_KEY = 'skip-deal';
/** Com um aparelho só, quem o usa é o anfitrião; a escolha vale para as próximas partidas. */
export const alwaysSkipsDeal = () => readSaved(SKIP_KEY) === '1';
export const setAlwaysSkipDeal = (on: boolean) => writeSaved(SKIP_KEY, on ? '1' : '0');

export function localPort(session: Session, onExit: () => void, { temporary = false } = {}): AnyPort {
  const { names, hideHands, humanSeat, cpuLevels, match } = session;
  const partner = humanSeat !== undefined && match.seatCount === 4 && findGame(match.gameId)?.partners
    ? (humanSeat + 2) % 4
    : null;
  if (!temporary) saveSession(session);
  let always = temporary || alwaysSkipsDeal();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelCpu = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const saveProgress = () => {
    if (temporary) return;
    if (match.isOver) {
      clearSession();
      recordMatch(match.gameId, match.viewFor(0), names, humanSeat === undefined ? names.map((_, seat) => seat) : [humanSeat]);
    } else saveSession(session);
  };
  return {
    seat: humanSeat ?? null,
    names,
    hideHands,
    finishLabel: temporary ? 'Voltar aos cenários' : 'Voltar ao início',
    deal: {
      canSkip: true,
      get always() {
        return always;
      },
      skip() {},
      setAlways(on) {
        always = on;
        if (!temporary) setAlwaysSkipDeal(on);
      },
    },
    viewFor: (seat) => match.viewFor(seat),
    subscribe: (seat, listener) => match.subscribe(seat, listener),
    send(seat, action) {
      const pending = timer;
      match.dispatch(seat, action);
      // Uma ação sem animação já pode ter agendado a próxima CPU durante o dispatch.
      if (timer === pending) cancelCpu();
      saveProgress();
    },
    ...(humanSeat !== undefined && {
      ready(next: Seat | null) {
        cancelCpu();
        if (next === null || next === humanSeat) return;
        timer = setTimeout(() => {
          timer = undefined;
          const level = next === partner ? cpuLevels?.partner : cpuLevels?.opponents;
          if (playCpu(match, next, level)) saveProgress();
        }, 350);
      },
      close: cancelCpu,
    }),
    onExit,
    onFinish: onExit,
  };
}

export function loadSession(): Session | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return null;
    const { names, hideHands, humanSeat, cpuLevels, match: serialized } = JSON.parse(saved);
    const match = restoreMatch(serialized);
    if (humanSeat !== undefined && (!Number.isInteger(humanSeat) || humanSeat < 0 || humanSeat >= match.seatCount)) {
      throw new Error('Lugar do jogador inválido');
    }
    return {
      names, hideHands, match,
      ...(humanSeat !== undefined && {
        humanSeat,
        cpuLevels: { opponents: cpuLevel(cpuLevels?.opponents), partner: cpuLevel(cpuLevels?.partner) },
      }),
    };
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
