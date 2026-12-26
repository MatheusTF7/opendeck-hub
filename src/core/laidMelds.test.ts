import { describe, expect, test } from 'vitest';
import { buildDeck, rankOf, RANKS, type Card } from './cards';
import { layMeld } from './laidMelds';

const isWild = (card: Card) => card.startsWith('X') || rankOf(card) === '2';
const lay = (text: string, sets = true, maxWilds = 1) => {
  const meld = layMeld(text.split(' ') as Card[], { sets, maxWilds, isWild });
  return meld && `${meld.cards.join(' ')} ${meld.wilds.join() || 'limpo'}`;
};

describe('jogos na mesa', () => {
  test('dois baralhos com coringas têm 108 cartas diferentes', () => {
    expect(new Set(buildDeck(RANKS, 2, true)).size).toBe(108);
  });

  test.each([
    ['6S 4S 5S', '4S 5S 6S limpo'],
    ['AS 3S 2S', 'AS 2S 3S limpo'],
    ['QH AH KH', 'QH KH AH limpo'],
    // O 2 do mesmo naipe, no próprio lugar, não suja.
    ['4S 3S 2S', '2S 3S 4S limpo'],
    ['4S 6S 2H', '4S 2H 6S 1'],
    ['4S 5S X1', 'X1 4S 5S 0'],
    ['2S 5S 6S', '2S 5S 6S 0'],
    ["2S 2S' 3S 5S", "2S' 3S 2S 5S 2"],
    ['AH KH 2C', '2C KH AH 0'],
    ['AS 3S X1', 'AS X1 3S 1'],
    ['AS 2S 3S X1', 'AS 2S 3S X1 3'],
    ["AS AS' 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS KS", "AS 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS KS AS' limpo"],
    ["7S 7S' 7H", "7S 7S' 7H limpo"],
    ['7S 7H 2D', '7S 7H 2D 2'],
    ['AS AH AD', 'AS AH AD limpo'],
  ])('%s vale', (cards, laid) => expect(lay(cards)).toBe(laid));

  test.each([
    '4S 5S', '4S 5S 6H', '4S 5S 8S', 'KS AS 3S', "4S 4S' 5S", '4S 2H 2D', '4S 5S 2H 2D',
    '4S 8S 2H', 'X1 X2 4S', '2S 2H 2D', '7S 7H 2D X1',
    "AS AS' 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS KS X1",
  ])('%s não vale', (cards) => expect(lay(cards)).toBeNull());

  test.each([
    ['4S 7S 2H 2D', '4S 2H 2D 7S 1,2'],
    ['4S 2H 2D', '2H 2D 4S 0,1'],
    ['AS 3S 2H 2D', 'AS 2H 3S 2D 1,3'],
    // O 2 do naipe fica no próprio lugar, e só o outro conta como curinga.
    ['2S 3S 5S 2H', '2S 3S 2H 5S 2'],
    ['7S 7H 2D X1', '7S 7H 2D X1 2,3'],
    ['QH AH 2C 2D', '2C QH 2D AH 0,2'],
  ])('com vários curingas, %s vale', (cards, laid) => expect(lay(cards, true, 99)).toBe(laid));

  test('nem com vários curingas vale jogo só deles, ou maior que o naipe', () => {
    expect(lay('2S 2H 2D', true, 99)).toBeNull();
    expect(lay('4S 9S 2H 2D', true, 99)).toBeNull();
    expect(lay("AS AS' 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS KS 2H", false, 99)).toBeNull();
  });

  test('sem trincas, só sequência', () => {
    expect(lay('7S 7H 7D', false)).toBeNull();
    expect(lay('7S 8S 9S', false)).not.toBeNull();
  });

  test('ao crescer, o curinga cede o lugar à carta certa', () => {
    expect(lay('4S 2H 6S 5S')).toBe('2H 4S 5S 6S 0');
    expect(lay('4S 2H 6S 8S')).toBeNull();
  });
});
