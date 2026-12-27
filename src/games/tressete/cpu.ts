import { rankOf, suitOf, type Card } from '../../core/cards';
import { trickWinner } from '../../core/table';
import type { CpuLevel } from '../cpuDifficulty';
import { defaultConfig, teamOf, thirdsOf, type TresseteAction, type TresseteView } from './rules';

export function tresseteAction(view: TresseteView, level: CpuLevel): TresseteAction | null {
  const { seat, turn, phase, deckCount, playable, hand, trick, handCounts } = view;
  if (turn !== seat) return null;
  if (phase === 'cut') return { type: 'cut', position: Math.floor(deckCount / 2) };
  if (phase !== 'play' || playable.length === 0) return null;

  const { ranks } = defaultConfig;
  const power = (card: Card) => ranks.indexOf(rankOf(card));
  const byPower = [...playable].sort((a, b) => power(a) - power(b));
  if (level === 0) return { type: 'play', card: byPower.at(-1)! };

  const threats = (card: Card) => {
    const suit = suitOf(card);
    const held = hand.filter((other) => suitOf(other) === suit && power(other) < power(card));
    return power(card) - held.length;
  };
  if (trick.length === 0) {
    const leaders = level === 2
      ? byPower.sort((a, b) => threats(a) - threats(b) || thirdsOf(b) - thirdsOf(a))
      : byPower;
    return { type: 'play', card: leaders[0]! };
  }

  const partnerWinning = teamOf(trickWinner(trick, ranks)) === teamOf(seat);
  const winners = byPower.filter((card) => trickWinner([...trick, { seat, card }], ranks) === seat);
  const last = trick.length === handCounts.length - 1;
  const valuable = trick.reduce((sum, { card }) => sum + thirdsOf(card), 0) >= 3;
  const win = level === 2 && !last && valuable ? winners[0] : winners.at(-1);
  if (!partnerWinning && win) return { type: 'play', card: win };

  const lastWithPartner = partnerWinning && last;
  const byCost = byPower.sort((a, b) =>
    (lastWithPartner ? thirdsOf(b) - thirdsOf(a) : thirdsOf(a) - thirdsOf(b)) || power(b) - power(a),
  );
  return { type: 'play', card: byCost[0]! };
}
