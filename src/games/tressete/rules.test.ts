import { describe, expect, test } from 'vitest';
import type { Card } from '../../core/cards';
import { Match, RuleError } from '../../core/match';
import { nextInt, seedFrom } from '../../core/rng';
import { configFor, tressete, type TresseteEvent, type TresseteState } from './rules';

const base = configFor(4);

const newMatch = (seed = 1, seats = 4) => Match.create(tressete, configFor(seats), seedFrom(seed));

/** Estado em jogo com mãos escolhidas pelo teste. */
function playing(hands: Card[][], overrides: Partial<TresseteState> = {}): TresseteState {
  return {
    ...tressete.setup(base, seedFrom(1)),
    phase: 'play',
    turn: 0,
    deck: [],
    hands,
    ...overrides,
  };
}

function playAll(state: TresseteState, cards: Card[]): TresseteEvent[] {
  return cards.flatMap((card) => tressete.apply(state, state.turn, { type: 'play', card }));
}

describe('ordem das cartas', () => {
  test.each<[Card, Card]>([
    ['3S', '2S'],
    ['2S', 'AS'],
    ['AS', 'KS'],
    ['KS', 'JS'],
    ['JS', 'QS'],
    ['QS', '7S'],
    ['7S', '6S'],
    ['6S', '5S'],
    ['5S', '4S'],
  ])('%s vence %s', (strong, weak) => {
    const state = playing([[weak, '4H'], [strong, '5H'], ['3D', '6H'], ['3C', '7H']]);
    playAll(state, [weak, strong, '3D', '3C']);
    expect(state.turn).toBe(1);
  });
});

describe('jogadas', () => {
  const hands: Card[][] = [['4S', '5S'], ['7S', 'AH'], ['3S', '6S'], ['AD', '4D']];

  test('não pode negar o naipe se tiver', () => {
    const state = playing(structuredClone(hands));
    playAll(state, ['4S']);
    expect(tressete.viewFor(state, 1).playable).toEqual(['7S']);
    expect(() => playAll(state, ['AH'])).toThrow('seguir o naipe');
  });

  test('quem não tem o naipe joga qualquer carta', () => {
    const state = playing(structuredClone(hands));
    playAll(state, ['4S', '7S', '6S']);
    expect(tressete.viewFor(state, 3).playable).toEqual(['AD', '4D']);
  });

  test('recusa jogar fora da vez ou carta que não tem', () => {
    const state = playing(structuredClone(hands));
    expect(() => tressete.apply(state, 1, { type: 'play', card: '7S' })).toThrow('vez');
    expect(() => tressete.apply(state, 0, { type: 'play', card: '3S' })).toThrow('não tem');
  });

  test('segue o sentido configurado e quem vence a vaza sai', () => {
    const ccw = playing(structuredClone(hands));
    playAll(ccw, ['4S']);
    expect(ccw.turn).toBe(1);
    playAll(ccw, ['7S', '3S', '4D']);
    expect(ccw.turn).toBe(2);

    const cw = playing(structuredClone(hands), { config: { ...base, direction: 'cw' } });
    playAll(cw, ['4S']);
    expect(cw.turn).toBe(3);
  });

  test.each([null, undefined, 'x', {}, { type: 'play' }, { type: 'cut', position: '3' }])(
    'recusa ação malformada: %j',
    (action) => {
      const match = newMatch();
      const before = match.serialize();
      expect(() => match.dispatch(3, action)).toThrow(RuleError);
      expect(match.serialize()).toBe(before);
    },
  );
});

describe('corte e distribuição', () => {
  test('corta quem joga antes do carteador; sai quem joga depois', () => {
    const match = newMatch();
    expect(match.viewFor(0)).toMatchObject({ dealer: 0, turn: 3, phase: 'cut' });
    expect(() => match.dispatch(1, { type: 'cut', position: 10 })).toThrow('vez');
    expect(() => match.dispatch(3, { type: 'cut', position: 40 })).toThrow('inválido');
    match.dispatch(3, { type: 'cut', position: 10 });
    const view = match.viewFor(1);
    expect(view).toMatchObject({ turn: 1, phase: 'play', deckCount: 0 });
    expect(view.handCounts).toEqual([10, 10, 10, 10]);
  });

  test('ninguém recebe as cartas dos outros', () => {
    const match = newMatch();
    const updates: string[] = [];
    match.subscribe(0, (update) => updates.push(JSON.stringify(update)));
    match.dispatch(3, { type: 'cut', position: 10 });
    expect(updates).toHaveLength(1);
    for (const card of match.viewFor(0).hand) expect(updates[0]).toContain(`"${card}"`);
    for (const seat of [1, 2, 3]) {
      for (const card of match.viewFor(seat).hand) expect(updates[0]).not.toContain(`"${card}"`);
    }
  });
});

describe('pontuação', () => {
  test('ás vale 1, figuras/2/3 valem 1/3 e a última vaza vale 1', () => {
    const state = playing([['3S'], ['AS'], ['AH'], ['4S']]);
    const events = playAll(state, ['3S', 'AS', 'AH', '4S']);
    // 1/3 + 1 + 1 + 1 da última vaza = 3 pontos e 1/3 descartado.
    expect(state.lastHand).toEqual({ points: [3, 0], leftover: [1, 0], lastTrickTeam: 0 });
    expect(events.map((event) => event.type)).toEqual([
      'cardPlayed', 'cardPlayed', 'cardPlayed', 'cardPlayed', 'trickWon', 'handEnded',
    ]);
  });

  const lastTrick: Card[][] = [['3S'], ['4S'], ['5S'], ['6S']]; // rende 1 ponto à dupla 0

  test('se as duas duplas passam do alvo, vence a maior', () => {
    const state = playing(structuredClone(lastTrick), { score: [21, 23] });
    playAll(state, ['3S', '4S', '5S', '6S']);
    expect(state).toMatchObject({ phase: 'gameOver', winner: 1, score: [22, 23] });
  });

  test('empate no alvo leva a mais uma mão, e o carteador passa', () => {
    const state = playing(structuredClone(lastTrick), { score: [20, 21] });
    playAll(state, ['3S', '4S', '5S', '6S']);
    expect(state).toMatchObject({ phase: 'handOver', winner: null, score: [21, 21] });
    tressete.apply(state, 2, { type: 'nextHand' });
    expect(state).toMatchObject({ phase: 'cut', dealer: 1, turn: 0, handNumber: 2 });
  });
});

describe('mesa de 2', () => {
  test('dá as 40 cartas, 20 para cada um; o outro corta e sai', () => {
    const match = newMatch(1, 2);
    expect(match.viewFor(0)).toMatchObject({ dealer: 0, turn: 1, phase: 'cut' });
    match.dispatch(1, { type: 'cut', position: 10 });
    expect(match.viewFor(0)).toMatchObject({ turn: 1, handCounts: [20, 20], deckCount: 0 });
  });

  test('a vaza tem 2 cartas, e quem ganha sai', () => {
    const state = playing([['4S', '5H'], ['3S', '6H']]);
    playAll(state, ['4S', '3S']);
    expect(state).toMatchObject({ turn: 1, trick: [], tricksWon: [0, 1], hands: [['5H'], ['6H']] });
  });
});

test.each([[4, 200], [2, 200]])('mesa de %i: %i partidas aleatórias terminam, com 11 pontos em cada mão', (seats, matches) => {
  for (let seed = 0; seed < matches; seed++) {
    let match = newMatch(seed, seats);
    const rng = seedFrom(seed + 1000);
    for (let steps = 0; ; steps++) {
      expect(steps).toBeLessThan(2000);
      const { turn, phase } = match.viewFor(0);
      const view = match.viewFor(turn);
      if (phase === 'gameOver') {
        expect(view.score[view.winner!]).toBeGreaterThanOrEqual(21);
        break;
      }
      if (phase === 'cut') {
        match.dispatch(turn, { type: 'cut', position: 1 + nextInt(rng, 39) });
        // Salvar e retomar no meio da partida não pode mudar nada.
        match = Match.restore(tressete, match.serialize());
      } else if (phase === 'handOver') {
        expect(view.lastHand!.points[0] + view.lastHand!.points[1]).toBe(11);
        match.dispatch(turn, { type: 'nextHand' });
      } else {
        const card = view.playable[nextInt(rng, view.playable.length)];
        match.dispatch(turn, { type: 'play', card });
      }
    }
  }
});
