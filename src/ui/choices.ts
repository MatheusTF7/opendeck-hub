import { checkSettings, defaultSettings } from '../core/match';
import { findGame } from '../games';
import { readSaved, writeSaved } from '../net/storage';
import type { GameChoice } from './gamePicker';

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
