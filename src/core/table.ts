import { rankOf, suitOf, type Card, type Rank } from './cards';

/**
 * Lugares são físicos e numerados no sentido anti-horário:
 * quem está no lugar `s + 1` senta à direita de quem está em `s`.
 */
export type Seat = number;
export type Direction = 'ccw' | 'cw';

export function neighbor(seat: Seat, seats: number, direction: Direction): Seat {
  return (seat + (direction === 'ccw' ? 1 : seats - 1)) % seats;
}

export interface PlayedCard {
  seat: Seat;
  card: Card;
}

/** Cartas que podem ser jogadas quando é obrigatório seguir o naipe puxado. */
export function followSuit(hand: readonly Card[], trick: readonly PlayedCard[]): Card[] {
  const lead = trick[0];
  if (!lead) return [...hand];
  const sameSuit = hand.filter((card) => suitOf(card) === suitOf(lead.card));
  return sameSuit.length > 0 ? sameSuit : [...hand];
}

/** Vence a carta mais forte do naipe puxado (sem trunfo). `ranks`: da mais forte à mais fraca. */
export function trickWinner(trick: readonly PlayedCard[], ranks: readonly Rank[]): Seat {
  const lead = trick[0];
  if (!lead) throw new Error('Vaza vazia');
  let best = lead;
  for (const play of trick) {
    if (suitOf(play.card) !== suitOf(lead.card)) continue;
    if (ranks.indexOf(rankOf(play.card)) < ranks.indexOf(rankOf(best.card))) best = play;
  }
  return best.seat;
}
