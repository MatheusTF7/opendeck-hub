import { expect, test } from 'vitest';
import type { Card } from './cards';
import { arrange, splitIntoMelds } from './melds';

const cards = (text: string) => text.split(' ') as Card[];
const closes = (text: string, gaps = 0) => splitIntoMelds(cards(text), gaps) !== null;

test.each([
  ['7H 7S 7D', true],
  ['7H 7S 7D 7C', true],
  ["7H 7H' 7D", false], // naipe repetido na trinca
  ["7H 7S 7D 7H'", false],
  ['4C 5C 6C', true],
  ['4C 5C 6D', false],
  ['AS 2S 3S', true],
  ['QS KS AS', true],
  ['KS AS 2S', false], // não dá a volta
  ['4C 5C', false],
  ['AS 2S 3S 4S 5S 6S 7S 8S 9S', true],
])('%s fecha: %s', (text, expected) => expect(closes(text)).toBe(expected));

test('acha a divisão mesmo quando a mais óbvia não serve', () => {
  // O 5 de copas precisa ir para a sequência, não para a trinca.
  expect(closes('5H 5S 5D 5C 6H 7H')).toBe(true);
  expect(closes("3S 4S 5S 3S' 4S' 5S' 3H 3D 3C")).toBe(true);
  expect(closes("3S 4S 5S 3S' 4S' 5S' 3H 3D 9C")).toBe(false);
});

test('com uma carta faltando', () => {
  expect(closes('4C 6C', 1)).toBe(true);
  expect(closes('KS AS', 1)).toBe(true);
  expect(closes("7H 7H'", 1)).toBe(false);
  expect(closes('4C 8C', 1)).toBe(false);
  expect(closes('7H 7S 7D 7C AS 2S', 1)).toBe(true);
});

test('arruma a mão com o máximo de cartas em jogos', () => {
  const { melds, loose } = arrange(cards('9D 5H KC 5S 6H 5D 7H 2S AS'));
  expect(melds.flat()).toHaveLength(3);
  expect(loose).toHaveLength(6);
  const full = arrange(cards('5H 5S 5D 5C 6H 7H 9D'));
  expect(full.melds.flat()).toHaveLength(6);
  expect(full.loose).toEqual(['9D']);
});
