import { RANKS, rankOf, sortCards, suitOf, type Card } from './cards';

/**
 * Trincas (mesmo valor, naipes diferentes) e sequências (mesmo naipe).
 * O ás vale antes do 2 ou depois do rei, sem dar a volta.
 */
export type Meld = Card[];

const ACE_HIGH = 14;
const valuesOf = (card: Card) => {
  const value = RANKS.indexOf(rankOf(card)) + 1;
  return value === 1 ? [1, ACE_HIGH] : [value];
};

interface Option {
  cards: Meld;
  /** Quantas cartas faltam para o jogo valer. */
  gaps: number;
}

/** Jogos que incluem `first`, com até `gaps` cartas faltando. Os maiores se dividem nestes tamanhos. */
function* meldsWith(first: Card, rest: readonly Card[], gaps: number): Generator<Option> {
  const bySuit = new Map(
    rest
      .filter((card) => rankOf(card) === rankOf(first) && suitOf(card) !== suitOf(first))
      .map((card) => [suitOf(card), card]),
  );
  const others = [...bySuit.values()];
  for (let mask = 0; mask < 1 << others.length; mask++) {
    const cards = [first, ...others.filter((_, i) => mask & (1 << i))];
    for (let missing = 0; missing <= gaps; missing++) {
      const size = cards.length + missing;
      if (size === 3 || size === 4) yield { cards, gaps: missing };
    }
  }

  const sameSuit = rest.filter((card) => suitOf(card) === suitOf(first));
  for (const value of valuesOf(first)) {
    for (let size = 3; size <= 5; size++) {
      for (let start = Math.max(1, value - size + 1); start <= value; start++) {
        if (start + size - 1 > ACE_HIGH) break;
        const cards: Card[] = [];
        for (let at = start; at < start + size; at++) {
          const card = at === value ? first : sameSuit.find((other) => valuesOf(other).includes(at));
          if (card) cards.push(card);
        }
        const missing = size - cards.length;
        if (missing <= gaps) yield { cards, gaps: missing };
      }
    }
  }
}

const without = (cards: readonly Card[], used: readonly Card[]) =>
  cards.filter((card) => !used.includes(card));

/** Divide todas as cartas em jogos, faltando exatamente `gaps` cartas; null se não der. */
export function splitIntoMelds(cards: readonly Card[], gaps = 0): Meld[] | null {
  const [first, ...rest] = cards;
  if (!first) return gaps === 0 ? [] : null;
  for (const option of meldsWith(first, rest, gaps)) {
    const others = splitIntoMelds(without(rest, option.cards), gaps - option.gaps);
    if (others) return [option.cards, ...others];
  }
  return null;
}

/** Arruma a mão: o máximo de cartas em jogos, depois as soltas por naipe. */
export function arrange(cards: readonly Card[]): { melds: Meld[]; loose: Card[] } {
  const best = (left: readonly Card[]): Meld[] => {
    const [first, ...rest] = left;
    if (!first) return [];
    let found = best(rest);
    for (const { cards: meld } of meldsWith(first, rest, 0)) {
      const candidate = [meld, ...best(without(rest, meld))];
      if (candidate.flat().length > found.flat().length) found = candidate;
    }
    return found;
  };
  const melds = best(cards);
  return { melds, loose: sortCards(without(cards, melds.flat()), RANKS) };
}
