import { buildDeck, isJoker, RANKS, rankOf, SUITS, suitOf, type Card } from '../../core/cards';
import { layMeld, type LaidMeld } from '../../core/laidMelds';
import { isWild, meldRules, type BuracoView } from './rules';

const ACE_HIGH = 14;
const FACES = buildDeck(RANKS).filter((card) => !isWild(card));
const sameFace = (a: Card, b: Card) => !isJoker(a) && !isJoker(b) && rankOf(a) === rankOf(b) && suitOf(a) === suitOf(b);

/** O valor da primeira carta de uma sequência: 1 é o ás de baixo; 14, o de cima. */
export function lowOf({ cards, wilds }: LaidMeld): number {
  const natural = cards.findIndex((card, i) => !wilds.includes(i) && rankOf(card) !== 'A');
  if (natural >= 0) return RANKS.indexOf(rankOf(cards[natural]!)) + 1 - natural;
  // Só ases e curingas: o ás está em uma das pontas.
  return !wilds.includes(0) ? 1 : ACE_HIGH - cards.findIndex((_, i) => !wilds.includes(i));
}

const naturalOf = ({ cards, wilds }: LaidMeld) => cards.find((_, i) => !wilds.includes(i))!;

/** A carta que cada posição de uma sequência representa, também onde há um curinga; null em uma trinca. */
export function facesOf(meld: LaidMeld): Card[] | null {
  if (meld.kind === 'set') return null;
  const low = lowOf(meld);
  const suit = suitOf(naturalOf(meld));
  return meld.cards.map((_, i) => `${RANKS[(low - 1 + i) % RANKS.length]!}${suit}` as Card);
}

/** A ordem de mostrar os jogos: sequências por naipe e valor, depois as trincas. Devolve as posições deles. */
export function meldOrder(melds: readonly LaidMeld[]): number[] {
  const rank = (meld: LaidMeld) => {
    const natural = naturalOf(meld);
    return meld.kind === 'set'
      ? 1_000 + RANKS.indexOf(rankOf(natural))
      : SUITS.indexOf(suitOf(natural)) * 100 + lowOf(meld);
  };
  return melds.map((_, i) => i).sort((a, b) => rank(melds[a]!) - rank(melds[b]!) || a - b);
}

export interface Opening {
  card: Card;
  /** Quantas das duas cópias já estão em jogos ou à vista no lixo. */
  gone: number;
}

/** As cartas que ainda entram em um jogo, uma por uma. */
export function openings(
  { cards }: LaidMeld,
  view: Pick<BuracoView, 'melds' | 'pile' | 'sets' | 'manyWilds'>,
): { cards: Opening[]; wild: boolean } {
  const rules = meldRules(view);
  // Uma cópia que não existe na mesa, para não coincidir com nenhuma carta do jogo.
  const fits = (card: Card) => layMeld([...cards, card], rules) !== null;
  const seen = [...view.melds.flat().flatMap((meld) => meld.cards), ...view.pile];
  return {
    cards: FACES.filter(fits).map((card) => ({ card, gone: seen.filter((other) => sameFace(card, other)).length })),
    wild: fits('X1'),
  };
}
