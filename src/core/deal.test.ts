import { expect, test } from 'vitest';
import { batidinha } from '../games/batidinha/rules';
import { buraco } from '../games/buraco/rules';
import { tressete, type TresseteEvent } from '../games/tressete/rules';
import { ALL, dealOrder, packetsOf } from './deal';
import { checkSettings, defaultSettings, Match } from './match';
import { seedFrom } from './rng';

test('a última volta leva só o que falta', () => {
  expect(packetsOf(10, 3)).toEqual([3, 3, 3, 1]);
  expect(packetsOf(9, 5)).toEqual([5, 4]);
  expect(packetsOf(15, ALL)).toEqual([15]);
});

test('começa depois do carteador e pula quem está fora', () => {
  expect(dealOrder([4, 0, 4], 0, 'ccw', 3)).toEqual([
    { seat: 2, count: 3 }, { seat: 0, count: 3 }, { seat: 2, count: 1 }, { seat: 0, count: 1 },
  ]);
  expect(dealOrder([2, 2], 0, 'cw', ALL)).toEqual([{ seat: 1, count: 2 }, { seat: 0, count: 2 }]);
});

test.each([[tressete, 5], [batidinha, 3], [buraco, 1]] as const)('padrão de cada jogo', (game, packet) => {
  expect(defaultSettings(game).packet).toBe(packet);
});

test.each([2, 4])('tressete com %i: todos recebem a mão inteira, em qualquer modo', (seats) => {
  for (const packet of [ALL, 1, 3, 5]) {
    const settings = checkSettings(tressete, { ...defaultSettings(tressete), packet });
    const match = Match.create(tressete, tressete.configure(seats, settings), seedFrom(3));
    const dealt: TresseteEvent[] = [];
    match.subscribe(0, ({ events }) => dealt.push(...events.filter(({ type }) => type === 'cardsDealt')));
    match.dispatch(match.viewFor(0).turn, { type: 'cut', position: 7 });
    const { handCounts, deckCount } = match.viewFor(0);
    expect(handCounts).toEqual(Array(seats).fill(40 / seats));
    expect(deckCount).toBe(0);
    expect(dealt).toHaveLength(packetsOf(40 / seats, packet).length * seats);
  }
});
