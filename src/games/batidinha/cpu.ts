import { RANKS, rankOf, suitOf, type Card } from '../../core/cards';
import { arrange } from '../../core/melds';
import { isReady, winningHand, type BatidinhaAction, type BatidinhaView } from './rules';

/** Dá preferência a jogos prontos, depois a duplas de cartas que podem fechar um jogo. */
function value(hand: Card[]): number {
  if (isReady(hand)) return 1_000;
  const { loose } = arrange(hand);
  let pairs = 0;
  loose.forEach((card, i) => {
    for (const other of loose.slice(i + 1)) {
      const a = RANKS.indexOf(rankOf(card));
      const b = RANKS.indexOf(rankOf(other));
      const gap = Math.abs(a - b);
      if (suitOf(card) === suitOf(other) ? (gap >= 1 && gap <= 2) || gap >= 11 : a === b) pairs++;
    }
  });
  return (hand.length - loose.length) * 100 + pairs;
}

function bestDiscard(hand: Card[], taken: Card | null) {
  return hand
    .filter((card) => card !== taken)
    .map((card) => ({ card, value: value(hand.filter((other) => other !== card)) }))
    .sort((a, b) => b.value - a.value)[0]!;
}

export function batidinhaAction(view: BatidinhaView): BatidinhaAction | null {
  const { phase, turn, seat, hand, canKnock, discards, canTakeDiscard, readyDiscards, taken } = view;
  if (turn !== seat) return null;
  if (canKnock) return { type: 'knock' };
  if (phase === 'claim') return { type: 'pass' };
  if (phase === 'draw') {
    const top = discards.at(-1);
    if (canTakeDiscard && top) {
      const cards = [...hand, top];
      if (winningHand(cards, top) || bestDiscard(cards, top).value > value(hand)) {
        return { type: 'draw', from: 'discard' };
      }
    }
    return { type: 'draw', from: 'stock' };
  }
  if (phase !== 'discard') return null;
  const { card } = bestDiscard(hand, taken);
  return { type: 'discard', card, ready: readyDiscards.includes(card) };
}
