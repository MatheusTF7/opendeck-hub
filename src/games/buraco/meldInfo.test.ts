import { expect, test } from 'vitest';
import type { Card } from '../../core/cards';
import { layMeld } from '../../core/laidMelds';
import { facesOf, meldOrder, openings } from './meldInfo';
import { isWild } from './rules';

const laid = (text: string) => layMeld(text.split(' ') as Card[], { sets: true, maxWilds: 99, isWild })!;
const open = (text: string, pile = '') =>
  openings(laid(text), { melds: [[laid(text)]], pile: (pile ? pile.split(' ') : []) as Card[], sets: true, manyWilds: false });

test('diz que carta o curinga está representando', () => {
  expect(facesOf(laid('9S 10S QS 2D'))).toEqual(['9S', '10S', 'JS', 'QS']);
  expect(facesOf(laid('QH KH AH'))).toEqual(['QH', 'KH', 'AH']);
  expect(facesOf(laid('AC 2C 3C'))).toEqual(['AC', '2C', '3C']);
  expect(facesOf(laid('KD KC 2H'))).toBeNull();
});

test('mostra as sequências por naipe e valor, e as trincas no fim', () => {
  const melds = ['KD KC KH', '5D 6D 7D', '9S 10S JS', '3S 4S 5S', '4H 5H 6H'].map(laid);
  expect(meldOrder(melds)).toEqual([3, 2, 4, 1, 0]);
});

test('lista o que ainda entra e o que já saiu', () => {
  expect(open('4H 5H 6H', '7H 7H\'')).toEqual({ cards: [{ card: '3H', gone: 0 }, { card: '7H', gone: 2 }], wild: true });
  // O curinga dá lugar à carta que ele representa e vai para a ponta; outro curinga não cabe.
  const dirty = open('9S 10S QS 2D');
  expect(dirty.cards.map(({ card }) => card)).toContain('JS');
  expect(dirty.wild).toBe(false);
  expect(open('KD KC KH').cards).toEqual([
    { card: 'KS', gone: 0 }, { card: 'KH', gone: 1 }, { card: 'KC', gone: 1 }, { card: 'KD', gone: 1 },
  ]);
});
