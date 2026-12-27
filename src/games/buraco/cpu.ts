import { RANKS, rankOf, suitOf, type Card } from '../../core/cards';
import { layMeld, type LaidMeld, type MeldRules } from '../../core/laidMelds';
import type { CpuLevel } from '../cpuDifficulty';
import { canUse, cardPoints, isCanasta, isWild, meldPoints, meldRules, partnerOf, teamOf, type BuracoAction, type BuracoView } from './rules';

interface LayOption {
  cards: Card[];
  meld?: number;
  result: LaidMeld;
}

/** Jogos de três cartas e extensões de jogos da dupla. Ao pegar o lixo fechado, todos incluem `top`. */
function layOptions(hand: Card[], melds: LaidMeld[], rules: MeldRules, top?: Card, extendPairs = false): LayOption[] {
  const options: LayOption[] = [];
  const offer = (cards: Card[], meld?: number) => {
    const existing = meld === undefined ? [] : melds[meld]!.cards;
    const result = layMeld([...existing, ...cards], rules);
    if (result) options.push({ cards, meld, result });
  };

  const firstCards = top ? [top] : hand;
  melds.forEach((_, meld) => firstCards.forEach((card, i) => {
    offer([card], meld);
    if (extendPairs) {
      for (const other of hand.slice(top ? 0 : i + 1)) offer([card, other], meld);
    }
  }));
  firstCards.forEach((first, i) => {
    for (let j = top ? 0 : i + 1; j < hand.length - 1; j++) {
      for (let k = j + 1; k < hand.length; k++) offer([first, hand[j]!, hand[k]!]);
    }
  });
  return options;
}

const points = ({ cards }: LayOption) => cards.reduce((sum, card) => sum + cardPoints(card), 0);

function priority(option: LayOption, melds: LaidMeld[], view: BuracoView, level: CpuLevel): number {
  const { meld, result } = option;
  const previous = meld === undefined ? undefined : melds[meld];
  const canasta = isCanasta(result, view) && !(previous && isCanasta(previous, view));
  if (level === 0) return points(option);
  const base = points(option) + result.cards.length * 4 + (canasta ? 100 : 0) - result.wilds.length * 15;
  if (level === 1) return base;
  const lostCanasta = previous && isCanasta(previous, view) && !isCanasta(result, view);
  const dirtied = previous?.wilds.length === 0 && result.wilds.length > 0;
  const clean = result.wilds.length === 0;
  return base + (clean ? result.cards.length * 6 : 0) - (lostCanasta ? 250 : dirtied ? 80 : 0);
}

/** Planeja até o mínimo da saída antes de mexer nas cartas da mão. */
function openingMove(view: BuracoView, melds: LaidMeld[], required: number, rules: MeldRules): LayOption | undefined {
  let hand = view.hand;
  const planned = [...melds];
  let first: LayOption | undefined;
  while (meldPoints(planned) < required) {
    const move = layOptions(hand, planned, rules)
      .filter(({ cards }) => hand.length - cards.length >= 2)
      .sort((a, b) => points(b) - points(a))[0];
    if (!move) return undefined;
    first ??= move;
    planned[move.meld ?? planned.length] = move.result;
    hand = hand.filter((card) => !move.cards.includes(card));
  }
  return first;
}

function discardValue(card: Card, hand: Card[], rules: MeldRules): number {
  if (isWild(card)) return 1_000;
  const rank = RANKS.indexOf(rankOf(card));
  let partners = 0;
  for (const other of hand) {
    if (other === card || isWild(other)) continue;
    const gap = Math.abs(rank - RANKS.indexOf(rankOf(other)));
    if ((rules.sets && gap === 0) || (suitOf(card) === suitOf(other) && ((gap >= 1 && gap <= 2) || gap >= 11))) {
      partners++;
    }
  }
  return partners * 25 - cardPoints(card);
}

export function* buracoActions(view: BuracoView, level: CpuLevel): Generator<BuracoAction> {
  const { seat, turn, asked, phase, hand, handCounts, pile, pileCount, closedPile, canTakePile, openingDraw } = view;
  if (asked === 'waiting') {
    if (seat === partnerOf(turn)) yield { type: 'answer', yes: true };
    return;
  }
  if (turn !== seat || phase === 'roundOver' || phase === 'gameOver') return;

  const team = teamOf(seat, handCounts.length);
  const melds = view.melds[team]!;
  const buried = view.buried[team];
  const rules = meldRules(view);
  const rankOptions = (a: LayOption, b: LayOption) => priority(b, melds, view, level) - priority(a, melds, view, level);
  const useful = (card: Card) => isWild(card) || canUse(card, hand, melds, rules);
  if (phase === 'chooseDraw') {
    const keep = level === 0 || (openingDraw && (isWild(openingDraw) || canUse(openingDraw, hand.filter((card) => card !== openingDraw), melds, rules)));
    yield { type: keep ? 'keepDraw' : 'redraw' };
    return;
  }
  if (phase === 'draw') {
    const top = pile.at(-1);
    if (level !== 0 && canTakePile && top && !buried) {
      if (closedPile) {
        const options = layOptions(hand, melds, rules, top, level === 2).sort(rankOptions);
        for (const option of options) {
          if (level === 2 && priority(option, melds, view, level) < 0) break;
          const { cards, meld } = option;
          yield { type: 'take', cards: cards.filter((card) => card !== top), meld };
        }
      } else if ((pileCount <= 4 && useful(top)) ||
        (level === 2 && pileCount <= 8 && pile.filter(useful).length * 2 >= pileCount)) {
        yield { type: 'take' };
      }
    }
    yield { type: 'draw' };
    return;
  }

  if (buried) {
    const move = openingMove(view, melds, view.opening[team]!, rules);
    if (move) yield { type: 'meld', cards: move.cards, meld: move.meld };
  } else {
    const options = layOptions(hand, melds, rules, undefined, level === 2).sort(rankOptions);
    for (const option of options) {
      if (level === 2 && priority(option, melds, view, level) < 0) break;
      yield { type: 'meld', cards: option.cards, meld: option.meld };
    }
  }
  const discards = hand
    .filter((card) => card !== view.taken || hand.length === 1)
    .map((card) => ({ card, value: level === 0 ? -cardPoints(card) : discardValue(card, hand, rules) }))
    .sort((a, b) => a.value - b.value);
  for (const { card } of discards) yield { type: 'discard', card };
  if (buried && melds.length > 0) yield { type: 'pickUp' };
}
