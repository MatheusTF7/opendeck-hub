import { Match, type AnyGame, type AnyMatch } from '../core/match';
import { batidinha } from './batidinha/rules';
import { buraco } from './buraco/rules';
import { tressete } from './tressete/rules';

/** Jogos do hub, na ordem em que aparecem. A mesa de cada um fica em `src/ui/tables.ts`. */
export const games: readonly AnyGame[] = [tressete, batidinha, buraco];

export function findGame(id: unknown, list = games): AnyGame | undefined {
  return list.find((game) => game.id === id);
}

/** Retoma uma partida salva; a própria partida diz de que jogo é. */
export function restoreMatch(saved: string, list = games): AnyMatch {
  const { game: id } = JSON.parse(saved) as { game: unknown };
  const game = findGame(id, list);
  if (!game) throw new Error(`Jogo desconhecido: ${id}`);
  return Match.restore(game, saved);
}
