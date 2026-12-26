export type Suit = 'S' | 'H' | 'C' | 'D';
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';
/**
 * Carta como texto ("AS", "10H"): trivial de comparar, salvar e enviar pela rede.
 * O apóstrofo marca a cópia do segundo baralho ("AS'"), para cada carta ser única na mesa.
 */
export type Card = Face | `${Face}'`;
type Face = `${Rank}${Suit}` | Joker;
/** Os coringas impressos, dois por baralho. */
type Joker = 'X1' | 'X2';

/** Naipes alternando preto e vermelho, para a mão ficar legível. */
export const SUITS: readonly Suit[] = ['S', 'H', 'C', 'D'];
export const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

const face = (card: Card) => (card.endsWith("'") ? card.slice(0, -1) : card);
export const isJoker = (card: Card) => card.startsWith('X');
/** Coringas impressos não têm naipe nem valor: confira `isJoker` antes, se o jogo os usa. */
export const suitOf = (card: Card) => face(card).slice(-1) as Suit;
export const rankOf = (card: Card) => face(card).slice(0, -1) as Rank;

export function buildDeck(ranks: readonly Rank[], decks: 1 | 2 = 1, jokers = false): Card[] {
  const single: Face[] = SUITS.flatMap((suit) => ranks.map((rank) => `${rank}${suit}` as const));
  if (jokers) single.push('X1', 'X2');
  return decks === 1 ? single : [...single, ...single.map((card) => `${card}'` as const)];
}

/** Por naipe e, dentro dele, por valor. Coringas impressos vêm primeiro. */
export function sortCards(cards: readonly Card[], ranks: readonly Rank[]): Card[] {
  return [...cards].sort(
    (a, b) =>
      SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)) ||
      ranks.indexOf(rankOf(a)) - ranks.indexOf(rankOf(b)),
  );
}
