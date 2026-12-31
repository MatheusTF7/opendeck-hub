import type { Seat } from '../core/table';
import type { BatidinhaView } from './batidinha/rules';
import type { BuracoView } from './buraco/rules';
import { teamOf as buracoTeam } from './buraco/rules';
import { teamOf as tresseteTeam, type TresseteView } from './tressete/rules';

export interface Outcome {
  winners: Seat[];
  score: string;
}

const seatsOf = ({ handCounts }: { handCounts: number[] }) => handCounts.map((_, seat) => seat);

const outcomes: Record<string, (view: any) => Outcome> = {
  tressete: (view: TresseteView) => ({
    winners: seatsOf(view).filter((seat) => tresseteTeam(seat) === view.winner),
    score: view.score.join(' a '),
  }),
  batidinha: (view: BatidinhaView) => ({ winners: [view.winner!], score: `vidas: ${view.lives.join(', ')}` }),
  buraco: (view: BuracoView) => ({
    winners: seatsOf(view).filter((seat) => buracoTeam(seat) === view.winner),
    score: view.score.join(' a '),
  }),
};

/** Quem venceu uma partida, pela visão de qualquer lugar; null se ela não terminou. */
export function outcomeOf(gameId: string, view: unknown): Outcome | null {
  const over = (view as { phase?: unknown }).phase === 'gameOver';
  return over ? (outcomes[gameId]?.(view) ?? null) : null;
}
