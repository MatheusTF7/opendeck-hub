import { expect, test } from 'vitest';
import { buildDeck, RANKS } from '../../core/cards';
import type { BatidinhaState } from './rules';
import { batidinhaScenarios } from './scenarios';

const [knock, ready, cutIn, refill, lastLife] = batidinhaScenarios;

test.each(batidinhaScenarios)('$title abre sempre com o mesmo baralho completo', ({ create }) => {
  const saved = create().serialize();
  expect(create().serialize()).toBe(saved);
  const { state } = JSON.parse(saved) as { state: BatidinhaState };
  expect([...state.hands.flat(), ...state.stock, ...state.discards].sort()).toEqual(buildDeck(RANKS, 2).sort());
});

test('dá para bater, avisar e furar a fila', () => {
  const match = knock!.create();
  expect(match.viewFor(0)).toMatchObject({ phase: 'discard', canKnock: true });
  match.dispatch(0, { type: 'knock' });
  expect(match.viewFor(0)).toMatchObject({ phase: 'roundOver', last: { winner: 0, discard: '2D' } });

  const calling = ready!.create();
  expect(calling.viewFor(0).readyDiscards).toContain('2D');
  calling.dispatch(0, { type: 'discard', card: '2D', ready: true });
  expect(calling.viewFor(0).ready[0]).toBe(true);

  const claim = cutIn!.create();
  expect(claim.viewFor(0)).toMatchObject({ phase: 'claim', turn: 0, canKnock: true });
  claim.dispatch(0, { type: 'knock' });
  expect(claim.viewFor(0).last).toMatchObject({ winner: 0, cutIn: true });
});

test('a pilha se renova e a última vida encerra a partida', () => {
  const empty = refill!.create();
  expect(empty.viewFor(0).stockCount).toBe(0);
  empty.dispatch(0, { type: 'draw', from: 'stock' });
  expect(empty.viewFor(0).stockCount).toBeGreaterThan(20);
  const last = lastLife!.create();
  last.dispatch(0, { type: 'knock' });
  expect(last.viewFor(0)).toMatchObject({ phase: 'gameOver', winner: 0 });
});
