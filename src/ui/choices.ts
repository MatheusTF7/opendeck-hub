import { checkSettings, defaultSettings, type AnyGame, type Settings } from '../core/match';
import { findGame } from '../games';
import { readSaved, writeSaved } from '../net/storage';

/** O que se combina antes de jogar. */
export interface GameChoice {
  game: string;
  seats: number;
  settings: Settings;
}

/** Com quatro em um jogo de parceiros, os lugares 1 e 3 jogam contra 2 e 4. */
export const inPairs = ({ partners }: AnyGame, seats: number) => partners && seats === 4;

export function describePlayers({ seatOptions, partners }: AnyGame): string {
  const [min, max] = [seatOptions[0]!, seatOptions.at(-1)!];
  if (partners && min === 2) return `${seatOptions.includes(3) ? '2 ou 3' : '2'} jogadores, ou 4 em duplas`;
  return `${min === max ? min : `${min} a ${max}`} jogadores${partners ? ', em duplas' : ''}`;
}

const keyOf = (gameId: string) => `choice:${gameId}`;

/** Os jogadores e as regras da última vez neste aparelho; o padrão do jogo, na primeira. */
export function loadChoice(gameId: string): GameChoice {
  const game = findGame(gameId)!;
  const standard: GameChoice = { game: gameId, seats: game.seatOptions.at(-1)!, settings: defaultSettings(game) };
  try {
    const { seats, settings } = JSON.parse(readSaved(keyOf(gameId)) ?? '') as GameChoice;
    return {
      game: gameId,
      seats: game.seatOptions.includes(seats) ? seats : standard.seats,
      // Regras criadas depois de a escolha ser salva entram com o padrão.
      settings: checkSettings(game, { ...standard.settings, ...settings }),
    };
  } catch {
    return standard; // Nada salvo, ou um valor que não existe mais.
  }
}

export const saveChoice = (choice: GameChoice) => writeSaved(keyOf(choice.game), JSON.stringify(choice));
