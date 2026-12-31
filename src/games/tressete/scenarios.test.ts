import { expect, test } from 'vitest';
import { buildDeck } from '../../core/cards';
import { defaultConfig, thirdsOf, type TresseteState } from './rules';
import { tresseteScenarios } from './scenarios';

const [follow, handOver, gameOver] = tresseteScenarios;
const stateOf = (saved: string) => (JSON.parse(saved) as { state: TresseteState }).state;

test.each(tresseteScenarios)('$title abre sempre igual, com vazas e pontos coerentes', ({ create }) => {
  const saved = create().serialize();
  expect(create().serialize()).toBe(saved);
  const { hands, trick, tricksWon, thirds } = stateOf(saved);
  const held = [...hands.flat(), ...trick.map(({ card }) => card)];
  expect(new Set(held).size).toBe(held.length);
  expect(held.length + (tricksWon[0] + tricksWon[1]) * 4).toBe(40);
  const sum = (cards: typeof held) => cards.reduce((total, card) => total + thirdsOf(card), 0);
  expect(thirds[0] + thirds[1] + sum(held)).toBe(sum(buildDeck(defaultConfig.ranks)));
});

test('Siga o naipe só aceita espadas', () => {
  const match = follow!.create();
  expect(match.viewFor(0)).toMatchObject({ turn: 0, playable: ['2S', '7S'] });
  expect(() => match.dispatch(0, { type: 'play', card: 'AH' })).toThrow('seguir o naipe');
  match.dispatch(0, { type: 'play', card: '2S' });
  expect(match.viewFor(0)).toMatchObject({ trick: [], turn: 0 });
});

test('a última vaza encerra a mão ou a partida', () => {
  const hand = handOver!.create();
  hand.dispatch(0, { type: 'play', card: '3S' });
  expect(hand.viewFor(0)).toMatchObject({ phase: 'handOver', lastHand: { lastTrickTeam: 0 } });
  hand.dispatch(0, { type: 'nextHand' });
  expect(hand.viewFor(0)).toMatchObject({ phase: 'cut', handNumber: 4 });
  const game = gameOver!.create();
  game.dispatch(0, { type: 'play', card: '3S' });
  expect(game.viewFor(0)).toMatchObject({ phase: 'gameOver', winner: 0 });
});
