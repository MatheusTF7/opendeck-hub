import { RANKS, rankOf, suitOf, type Card } from '../../core/cards';
import { layMeld, type LaidMeld, type MeldRules } from '../../core/laidMelds';
import { canUse, cardPoints, isCanasta, isWild, meldPoints, meldRules, partnerOf, teamOf, type BuracoAction, type BuracoView } from './rules';

interface LayOption {
  cards: Card[];
  meld?: number;
  result: LaidMeld;
}

/** Jogos de três cartas e extensões de um jogo da dupla. `top` é obrigatório para pegar o lixo fechado. */
function layOptions(hand: Card[], melds: LaidMeld[], rules: MeldRules, top?: Card): LayOption[] {
  const options: LayOption[] = [];
  const offer = (cards: Card[], meld?: number) => {
    const existing = meld === undefined ? [] : melds[meld]!.cards;
    const result = layMeld([...existing, ...cards], rules);
    if (result) options.push({ cards, meld, result });
  };

  const firstCards = top ? [top] : hand;
  melds.forEach((_, i) => firstCards.forEach((card) => offer([card], i)));
  firstCards.forEach((first, i) => {
    for (let j = top ? 0 : i + 1; j < hand.length - 1; j++) {
      for (let k = j + 1; k < hand.length; k++) offer([first, hand[j]!, hand[k]!]);
    }
  });
  return options;
}

const points = ({ cards }: LayOption) => cards.reduce((sum, card) => sum + cardPoints(card), 0);

function priority(option: LayOption, melds: LaidMeld[], view: BuracoView): number {
  const { meld, result } = option;
  const previous = meld === undefined ? undefined : melds[meld];
  const canasta = isCanasta(result, view) && !(previous && isCanasta(previous, view));
  return points(option) + result.cards.length * 4 + (canasta ? 100 : 0) - result.wilds.length * 15;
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

export function* buracoActions(view: BuracoView): Generator<BuracoAction> {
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
  if (phase === 'chooseDraw') {
    const useful = openingDraw && (isWild(openingDraw) || canUse(openingDraw, hand.filter((card) => card !== openingDraw), melds, rules));
    yield { type: useful ? 'keepDraw' : 'redraw' };
    return;
  }
  if (phase === 'draw') {
    const top = pile.at(-1);
    if (canTakePile && top && !buried) {
      if (closedPile) {
        const options = layOptions(hand, melds, rules, top)
          .sort((a, b) => priority(b, melds, view) - priority(a, melds, view));
        for (const { cards, meld } of options) {
          yield { type: 'take', cards: cards.filter((card) => card !== top), meld };
        }
      } else if (pileCount <= 4 && (isWild(top) || canUse(top, hand, melds, rules))) {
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
    const options = layOptions(hand, melds, rules)
      .sort((a, b) => priority(b, melds, view) - priority(a, melds, view));
    for (const { cards, meld } of options) yield { type: 'meld', cards, meld };
  }
  const discards = hand
    .filter((card) => card !== view.taken || hand.length === 1)
    .map((card) => ({ card, value: discardValue(card, hand, rules) }))
    .sort((a, b) => a.value - b.value);
  for (const { card } of discards) yield { type: 'discard', card };
  if (buried && melds.length > 0) yield { type: 'pickUp' };
}
