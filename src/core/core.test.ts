import { expect, test } from 'vitest';
import { buildDeck } from './cards';
import { cut, nextInt, seedFrom, shuffle } from './rng';
import { followSuit, neighbor, trickWinner } from './table';

test('embaralhar mantém todas as cartas e é reproduzível pela semente', () => {
  const deck = buildDeck(['A', '2', '10']);
  const shuffled = shuffle(deck, seedFrom(7));
  expect(shuffled).not.toEqual(deck);
  expect([...shuffled].sort()).toEqual([...deck].sort());
  expect(shuffle(deck, seedFrom(7))).toEqual(shuffled);
  expect(shuffle(deck, seedFrom(8))).not.toEqual(shuffled);
});

test('nextInt distribui de forma uniforme', () => {
  const rng = seedFrom(1);
  const counts = [0, 0, 0, 0, 0];
  for (let i = 0; i < 50_000; i++) counts[nextInt(rng, 5)]! += 1;
  for (const count of counts) expect(Math.abs(count - 10_000)).toBeLessThan(500);
});

test('cortar passa as cartas de cima para baixo', () => {
  expect(cut([1, 2, 3, 4], 1)).toEqual([2, 3, 4, 1]);
});

test('vizinho respeita o sentido e o número de lugares', () => {
  expect(neighbor(3, 4, 'ccw')).toBe(0);
  expect(neighbor(0, 4, 'cw')).toBe(3);
  expect(neighbor(2, 3, 'ccw')).toBe(0);
});

test('seguir naipe só libera outras cartas quando falta o naipe puxado', () => {
  const trick = [{ seat: 0, card: '4H' as const }];
  expect(followSuit(['AS', '7H', '10H'], trick)).toEqual(['7H', '10H']);
  expect(followSuit(['AS', '7C'], trick)).toEqual(['AS', '7C']);
  expect(followSuit(['AS', '7H'], [])).toEqual(['AS', '7H']);
});

test('carta forte de outro naipe não vence a vaza', () => {
  const winner = trickWinner(
    [
      { seat: 2, card: '4H' },
      { seat: 3, card: 'AS' },
      { seat: 0, card: '5H' },
    ],
    ['A', '5', '4'],
  );
  expect(winner).toBe(0);
});
