import { rankOf, type Card } from '../../core/cards';
import { trickWinner } from '../../core/table';
import { defaultConfig, teamOf, thirdsOf, type TresseteAction, type TresseteView } from './rules';

export function tresseteAction({ seat, turn, phase, deckCount, playable, trick, handCounts }: TresseteView): TresseteAction | null {
  if (turn !== seat) return null;
  if (phase === 'cut') return { type: 'cut', position: Math.floor(deckCount / 2) };
  if (phase !== 'play' || playable.length === 0) return null;

  const { ranks } = defaultConfig;
  const power = (card: Card) => ranks.indexOf(rankOf(card));
  const byPower = [...playable].sort((a, b) => power(a) - power(b));
  if (trick.length === 0) return { type: 'play', card: byPower[0]! };

  const partnerWinning = teamOf(trickWinner(trick, ranks)) === teamOf(seat);
  const wins = byPower.filter((card) => trickWinner([...trick, { seat, card }], ranks) === seat).at(-1);
  if (!partnerWinning && wins) return { type: 'play', card: wins };

  const lastWithPartner = partnerWinning && trick.length === handCounts.length - 1;
  const byCost = byPower.sort((a, b) =>
    (lastWithPartner ? thirdsOf(b) - thirdsOf(a) : thirdsOf(a) - thirdsOf(b)) || power(b) - power(a),
  );
  return { type: 'play', card: byCost[0]! };
}
