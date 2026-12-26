import { batidinha, type BatidinhaView } from '../games/batidinha/rules';
import { buraco, type BuracoView } from '../games/buraco/rules';
import { tressete, type TresseteView } from '../games/tressete/rules';
import { BatidinhaTable } from './batidinhaTable';
import { BuracoTable } from './buracoTable';
import type { AnyPort, GameTable } from './table';
import { TresseteTable } from './tresseteTable';

interface TableKind {
  open(root: HTMLElement, port: AnyPort): GameTable;
  /** Como está a partida, para o botão de continuar. */
  // A visão é a do próprio jogo.
  progress(view: any): string;
}

/** A mesa de cada jogo de `src/games/index.ts`. */
const tables: Record<string, TableKind> = {
  [tressete.id]: {
    open: (root, port) => new TresseteTable(root, port),
    progress: ({ handNumber, score }: TresseteView) =>
      `Mão ${handNumber}, placar ${score[0]} a ${score[1]}`,
  },
  [batidinha.id]: {
    open: (root, port) => new BatidinhaTable(root, port),
    progress: ({ round, lives }: BatidinhaView) => `Rodada ${round}, vidas: ${lives.join(', ')}`,
  },
  [buraco.id]: {
    open: (root, port) => new BuracoTable(root, port),
    progress: ({ round, score }: BuracoView) => `Rodada ${round}, placar ${score[0]} a ${score[1]}`,
  },
};

export function tableOf(gameId: string): TableKind {
  const table = tables[gameId];
  if (!table) throw new Error(`Jogo sem mesa: ${gameId}`);
  return table;
}
