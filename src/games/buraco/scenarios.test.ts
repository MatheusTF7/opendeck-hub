import { expect, test } from 'vitest';
import { buildDeck, RANKS } from '../../core/cards';
import type { BuracoState } from './rules';
import { buracoScenarios } from './scenarios';

const [buried, fullTable, closedPile, roundOver, fino] = buracoScenarios;

test.each(buracoScenarios)('$title abre sempre com o mesmo baralho completo', ({ create }) => {
  const saved = create().serialize();
  expect(create().serialize()).toBe(saved);
  const { state } = JSON.parse(saved) as { state: BuracoState };
  const cards = [
    ...state.hands.flat(),
    ...state.stock,
    ...state.pile,
    ...state.mortos.flat(),
    ...state.melds.flat().flatMap((meld) => meld.cards),
  ];
  expect(cards.sort()).toEqual(buildDeck(RANKS, 2, state.config.jokers).sort());
});

test('Emburricados permite levantar, falhar ou abrir com 100 pontos na primeira vez', () => {
  const match = buried.create();
  const short = { type: 'meld', cards: ['3S', '4S', '5S'] };
  expect(match.viewFor(0)).toMatchObject({ turn: 0, phase: 'play', buried: [true, true], opening: [100, 100] });
  match.dispatch(0, short);
  match.dispatch(0, { type: 'pickUp' });
  expect(match.viewFor(0).melds[0]).toEqual([]);
  match.dispatch(0, short);
  match.dispatch(0, { type: 'discard', card: 'QD' });
  expect(match.viewFor(0).opening).toEqual([120, 100]);

  const opening = buried.create();
  opening.dispatch(0, { type: 'meld', cards: ['8H', '9H', '10H', 'JH', 'QH', 'KH', 'AH'] });
  expect(opening.viewFor(0).buried[0]).toBe(true);
  opening.dispatch(0, { type: 'meld', cards: ['7C', '8C', '9C'] });
  expect(opening.viewFor(0).buried).toEqual([false, true]);
});

test('Mesa cheia tem jogos das duas duplas e aceita encaixe', () => {
  const match = fullTable.create();
  expect(match.seatCount).toBe(4);
  expect(match.viewFor(0).melds.map((melds) => melds.length)).toEqual([5, 9]);
  match.dispatch(0, { type: 'meld', cards: ['JH'], meld: 1 });
  expect(match.viewFor(0).melds[0]![1]!.cards).toContain('JH');
});

test.each([
  { action: { type: 'meld', cards: ["KH'", "KC'", "KD'"] }, sizes: [3, 3] },
  { action: { type: 'meld', cards: ["KH'", "KC'", "KD'"], meld: 3 }, sizes: [6] },
])('a troca de turno preserva a escolha de baixar ou juntar os reis ($sizes)', ({ action, sizes }) => {
  const match = fullTable.create();
  match.dispatch(0, action);
  match.dispatch(0, { type: 'discard', card: "AH'" });
  const next = match.viewFor(1);
  expect(next.turn).toBe(1);
  const kings = next.melds[0]!.filter(({ cards }) => cards.includes('KH') || cards.includes("KH'"));
  expect(kings.map(({ cards }) => cards.length)).toEqual(sizes);
});

test('Descarte fechado permite pegar a pilha com um jogo novo ou com um encaixe', () => {
  const fresh = closedPile.create();
  expect(fresh.viewFor(0)).toMatchObject({ phase: 'draw', canTakePile: true, pileCount: 4, pile: ['KC', '6S'] });
  expect(() => fresh.dispatch(0, { type: 'take' })).toThrow('não formam');
  fresh.dispatch(0, { type: 'take', cards: ['4S', '5S'] });
  expect(fresh.viewFor(0).melds[0]![1]!.cards).toEqual(['4S', '5S', '6S']);

  const extend = closedPile.create();
  extend.dispatch(0, { type: 'take', meld: 0 });
  expect(extend.viewFor(0).melds[0]![0]!.cards).toContain('6S');
  expect(extend.viewFor(0).pileCount).toBe(0);
});

test('Fim de rodada abre no resultado de uma batida e permite avançar', () => {
  const match = roundOver.create();
  expect(match.viewFor(0)).toMatchObject({ phase: 'roundOver', round: 2, last: { winner: 0, atOnce: false } });
  expect(match.viewFor(0).pile.at(-1)).toBe('QD');
  match.dispatch(0, { type: 'nextRound' });
  expect(match.viewFor(0)).toMatchObject({ round: 3, phase: 'draw', melds: [[], []] });
});

test('De fino começa com uma carta e permite bater e avançar para a rodada 3', () => {
  const match = fino.create();
  expect(match.viewFor(0)).toMatchObject({ round: 2, phase: 'play', turn: 0, hand: ['QD'] });
  match.dispatch(0, { type: 'discard', card: 'QD' });
  expect(match.viewFor(0)).toMatchObject({ phase: 'roundOver', last: { winner: 0 } });
  match.dispatch(0, { type: 'nextRound' });
  expect(match.viewFor(0)).toMatchObject({ round: 3, phase: 'draw' });
});
