/** Carta como texto ("AS", "10H"): trivial de comparar, salvar e enviar pela rede. */
export type Suit = 'S' | 'H' | 'C' | 'D';
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';
export type Card = `${Rank}${Suit}`;

/** Naipes alternando preto e vermelho, para a mão ficar legível. */
export const SUITS: readonly Suit[] = ['S', 'H', 'C', 'D'];

export const suitOf = (card: Card) => card.slice(-1) as Suit;
export const rankOf = (card: Card) => card.slice(0, -1) as Rank;

export function buildDeck(ranks: readonly Rank[]): Card[] {
  return SUITS.flatMap((suit) => ranks.map((rank): Card => `${rank}${suit}`));
}
