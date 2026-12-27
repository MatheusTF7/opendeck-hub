import { buildDeck, RANKS, rankOf, suitOf, type Card } from '../../core/cards';
import { arrange } from '../../core/melds';
import type { CpuLevel } from '../cpuDifficulty';
import { isReady, winningHand, type BatidinhaAction, type BatidinhaView } from './rules';

/** Dá preferência a jogos prontos, depois a duplas de cartas que podem fechar um jogo. */
const DECK = buildDeck(RANKS, 2);

function value(hand: Card[], level: CpuLevel, visible: readonly Card[]): number {
  if (level !== 0 && isReady(hand)) {
    if (level === 1) return 1_000;
    const known = new Set([...hand, ...visible]);
    const outs = DECK.filter((card) => !known.has(card) && winningHand([...hand, card], card));
    return 1_000 + outs.length;
  }
  const { loose } = arrange(hand);
  if (level === 0) return hand.length - loose.length;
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

function bestDiscard(hand: Card[], taken: Card | null, level: CpuLevel, visible: Card[]) {
  return hand
    .filter((card) => card !== taken)
    .map((card) => ({ card, value: value(hand.filter((other) => other !== card), level, [...visible, card]) }))
    .sort((a, b) => b.value - a.value)[0]!;
}

export function batidinhaAction(view: BatidinhaView, level: CpuLevel): BatidinhaAction | null {
  const { phase, turn, seat, hand, canKnock, discards, canTakeDiscard, readyDiscards, taken } = view;
  if (turn !== seat) return null;
  if (canKnock) return { type: 'knock' };
  if (phase === 'claim') return { type: 'pass' };
  if (phase === 'draw') {
    const top = discards.at(-1);
    if (canTakeDiscard && top) {
      const cards = [...hand, top];
      if (winningHand(cards, top) || (level !== 0 && bestDiscard(cards, top, level, discards).value > value(hand, level, discards))) {
        return { type: 'draw', from: 'discard' };
      }
    }
    return { type: 'draw', from: 'stock' };
  }
  if (phase !== 'discard') return null;
  const { card } = bestDiscard(hand, taken, level, discards);
  return { type: 'discard', card, ready: readyDiscards.includes(card) };
}
