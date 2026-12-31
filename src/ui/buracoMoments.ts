import type { Seat } from '../core/table';
import type { BuracoView } from '../games/buraco/rules';

// A visão que chega já é a do fim da jogada. Para animar cada passo, a mesa volta a um momento anterior.

export function withCount({ handCounts }: BuracoView, seat: Seat, count: number): number[] {
  return handCounts.map((other, i) => (i === seat ? count : other));
}

/** Um descarte acabou de ir para o lixo; antes dele, a carta ainda estava na mão. */
export function beforeDiscard(final: BuracoView, seat: Seat): Partial<BuracoView> {
  return {
    handCounts: withCount(final, seat, final.handCounts[seat]! + 1),
    pile: final.pile.slice(0, -1),
    pileCount: final.pileCount - 1,
    ...(seat === final.seat && { hand: [...final.hand, final.pile.at(-1)!] }),
  };
}

/** A mão acabou e o morto ainda está na mesa. */
export function beforeMorto(final: BuracoView, seat: Seat): Partial<BuracoView> {
  return {
    handCounts: withCount(final, seat, 0),
    mortos: [...final.mortos, final.handCounts[seat]!],
    ...(seat === final.seat && { hand: [] }),
  };
}
