import { describe, expect, test } from 'vitest';
import type { Card } from '../../core/cards';
import { checkSettings, defaultSettings, Match } from '../../core/match';
import { splitIntoMelds } from '../../core/melds';
import { nextInt, seedFrom } from '../../core/rng';
import {
  batidinha,
  isReady,
  winningHand,
  type BatidinhaConfig,
  type BatidinhaState,
  type BatidinhaView,
} from './rules';

const cards = (text: string) => (text ? text.split(' ') : []) as Card[];
const base: BatidinhaConfig = { seats: 3, direction: 'ccw', handSize: 9, lives: 7, cutIn: true, packet: 3, drawStarter: false };

/** Mesa montada à mão, na vez do lugar 1. */
function table(hands: string[], overrides: Partial<BatidinhaState> = {}, config = {}): BatidinhaState {
  const full = { ...base, seats: hands.length, ...config };
  return { ...batidinha.setup(full, seedFrom(1)), hands: hands.map(cards), ...overrides };
}
const act = (state: BatidinhaState, seat: number, action: unknown) => batidinha.apply(state, seat, action);

const PAIRED = 'AH AS AD 4C 5C 6C 9H 9S KD'; // na boa: 9 de ouros ou paus
const JUNK = "2C 4H 6D 8S 10C QH 2D 4S 7C'";

describe('batidinha', () => {
  test('dá 9 cartas a cada um; começa quem está depois do carteador, sem lixo', () => {
    const state = batidinha.setup(base, seedFrom(3));
    expect(state).toMatchObject({ phase: 'draw', turn: 1, dealer: 0 });
    expect(new Set([...state.stock, ...state.hands.flat()]).size).toBe(104);
    expect(() => act(state, 1, { type: 'draw', from: 'discard' })).toThrow('A pilha de descarte está vazia');
    expect(() => act(state, 0, { type: 'draw', from: 'stock' })).toThrow('vez');
    expect(() => act(state, 1, { type: 'discard', card: state.hands[1]![0] })).toThrow('descartar');
  });

  test('compra e descarta, terminando com 9; a carta do lixo não pode voltar', () => {
    const state = table([JUNK, "3C 3H 6S 8D 10S QS 2H 5S 9C", "3D 5H 7D 9D JC KS 2S 4D 6H"]);
    const [drew] = act(state, 1, { type: 'draw', from: 'stock' });
    expect(batidinha.eventFor(drew!, 0)).toMatchObject({ card: null });
    expect(batidinha.eventFor(drew!, 1)).toEqual(drew);
    expect(state.hands[1]).toHaveLength(10);
    act(state, 1, { type: 'discard', card: '3C' });
    expect(state).toMatchObject({ phase: 'draw', turn: 2 });
    act(state, 2, { type: 'draw', from: 'discard' });
    expect(() => act(state, 2, { type: 'discard', card: '3C' })).toThrow('a carta que acabou de pegar');
    expect(() => act(state, 2, { type: 'discard', card: 'AS' })).toThrow('não tem');
    act(state, 2, { type: 'discard', card: 'KS' });
    expect(state.hands.map((hand) => hand.length)).toEqual([9, 9, 9]);
    expect(state.turn).toBe(0);
  });

  test('bate com 9 descartando a décima: cada um perde 1 vida', () => {
    const state = table([JUNK, `${PAIRED} 9D`, JUNK], { phase: 'discard' });
    expect(batidinha.viewFor(state, 1).canKnock).toBe(true);
    act(state, 1, { type: 'knock' });
    expect(state).toMatchObject({ phase: 'roundOver', lives: [6, 7, 6] });
    expect(state.last).toMatchObject({ winner: 1, discard: 'KD', cutIn: false });
    expect(state.last!.melds.flat()).toHaveLength(9);
  });

  test('batida de 10 cartas custa 2 vidas', () => {
    const state = table([JUNK, 'AH AS AD 4C 5C 6C 7C 9H 9S 9D', JUNK], { phase: 'discard' });
    act(state, 1, { type: 'knock' });
    expect(state).toMatchObject({ lives: [5, 7, 5], last: { discard: null } });
  });

  test('não bate com jogo incompleto, nem fora da vez', () => {
    const state = table([JUNK, `${PAIRED} 2C`, JUNK], { phase: 'discard' });
    expect(batidinha.viewFor(state, 1).canKnock).toBe(false);
    expect(() => act(state, 1, { type: 'knock' })).toThrow('não fecham');
    expect(() => act(state, 0, { type: 'knock' })).toThrow('vez');
  });

  test('na boa: só avisa quem está a uma carta', () => {
    expect(isReady(cards(PAIRED))).toBe(true);
    expect(isReady(cards(JUNK))).toBe(false);
    const state = table([PAIRED, JUNK, JUNK]);
    expect(() => act(state, 1, { type: 'ready' })).toThrow('mais de uma carta');
    act(state, 0, { type: 'ready' }); // pode ser fora da vez
    expect(state.ready).toEqual([true, false, false]);
    expect(batidinha.viewFor(state, 0).canCallReady).toBe(false);
  });

  test('avisa junto com o descarte, e perde o aviso ao desmontar o jogo', () => {
    const state = table([JUNK, `${PAIRED} 2C`, JUNK], { phase: 'discard' });
    expect(batidinha.viewFor(state, 1).readyDiscards).toContain('2C');
    expect(() => act(structuredClone(state), 1, { type: 'discard', card: '4C', ready: true })).toThrow();
    act(state, 1, { type: 'discard', card: '2C', ready: true });
    expect(state.ready[1]).toBe(true);
    Object.assign(state, { phase: 'discard', turn: 1 });
    state.hands[1] = cards(`${PAIRED} 2H`);
    act(state, 1, { type: 'discard', card: '4C' });
    expect(state.ready[1]).toBe(false);
  });

  test('fura a fila com o descarte de outro, e bate na hora', () => {
    const state = table([PAIRED, `${JUNK} 9D`, JUNK], { phase: 'discard', ready: [true, false, false] });
    act(state, 1, { type: 'discard', card: '9D' });
    expect(state).toMatchObject({ phase: 'claim', turn: 2 });
    expect(batidinha.viewFor(state, 2)).toMatchObject({ turn: 0, canKnock: false });
    expect(() => act(state, 2, { type: 'draw', from: 'stock' })).toThrow();
    act(state, 0, { type: 'knock' });
    expect(state.last).toMatchObject({ winner: 0, cutIn: true, discard: 'KD' });
    expect(state.last!.melds.flat()).toContain('9D');
  });

  test('quem deixa passar devolve a vez; dois na boa decidem pela ordem da mesa', () => {
    const other = "9H' 9S' 2D 3D 4D JH QH KH 5S";
    const state = table([PAIRED, `${JUNK} 9D`, other], { phase: 'discard', ready: [true, false, true] });
    act(state, 1, { type: 'discard', card: '9D' });
    expect(state.claimants).toEqual([2, 0]);
    act(state, 2, { type: 'pass' });
    act(state, 0, { type: 'pass' });
    expect(state).toMatchObject({ phase: 'draw', turn: 2, discards: ['9D'] });
  });

  test('sem aviso, ou com a regra desligada, ninguém fura', () => {
    const silent = table([PAIRED, `${JUNK} 9D`, JUNK], { phase: 'discard' });
    act(silent, 1, { type: 'discard', card: '9D' });
    expect(silent.phase).toBe('draw');
    const off = table([PAIRED, JUNK, JUNK], {}, { cutIn: false });
    expect(() => act(off, 0, { type: 'ready' })).toThrow('fura');
  });

  test('com 3 cartas só se compra do monte', () => {
    const state = table(['AH AS 9C', '2C 5D 9H', '4C 4D KS'], { discards: ['AD'] }, { handSize: 3 });
    expect(batidinha.viewFor(state, 1).canTakeDiscard).toBe(false);
    expect(() => act(state, 1, { type: 'draw', from: 'discard' })).toThrow('pilha de compra');
    expect(() => act(state, 0, { type: 'ready' })).toThrow('fura');
    expect(winningHand(cards('AH AS AD 9C'))).toMatchObject({ discard: '9C' });
  });

  test('sem monte, o lixo é embaralhado e só a carta de cima fica', () => {
    const state = table([JUNK, JUNK, JUNK], { stock: [], discards: cards('AH KS 3D 9C') });
    const events = act(state, 1, { type: 'draw', from: 'stock' });
    expect(events[0]).toEqual({ type: 'stockRefilled' });
    expect(state.discards).toEqual(['9C']);
    expect(state.stock).toHaveLength(2);
  });

  test('quem zera sai: não recebe cartas nem tem vez; o último vence', () => {
    const state = table([JUNK, `${PAIRED} 9D`, JUNK], { phase: 'discard', lives: [1, 3, 3] });
    act(state, 1, { type: 'knock' });
    expect(state).toMatchObject({ phase: 'roundOver', lives: [0, 3, 2] });
    act(state, 2, { type: 'nextRound' });
    expect(state).toMatchObject({ dealer: 1, turn: 2, round: 2 });
    expect(state.hands.map((hand) => hand.length)).toEqual([0, 9, 9]);

    Object.assign(state, { phase: 'discard', lives: [0, 3, 1] });
    state.hands[2] = cards(`${PAIRED} 9D`);
    act(state, 2, { type: 'knock' });
    expect(state.phase).toBe('roundOver');
    Object.assign(state, { phase: 'discard', lives: [0, 1, 1] });
    state.hands[2] = cards(`${PAIRED} 9D`);
    act(state, 2, { type: 'knock' });
    expect(state).toMatchObject({ phase: 'gameOver', winner: 2 });
  });

  test('opções padrão e recusadas', () => {
    expect(batidinha.configure(2, checkSettings(batidinha, defaultSettings(batidinha)))).toEqual({ ...base, seats: 2 });
    expect(() => checkSettings(batidinha, { handSize: 5, lives: 7, cutIn: 1 })).toThrow('Cartas na mão');
  });
});

/** Joga guardando cartas parecidas, para as rodadas terminarem. */
function choose(view: BatidinhaView, random: (n: number) => number): unknown {
  if (view.canKnock) return { type: 'knock' };
  if (view.phase === 'draw') {
    return { type: 'draw', from: view.canTakeDiscard && random(4) === 0 ? 'discard' : 'stock' };
  }
  const ready = view.readyDiscards[0];
  if (ready) return { type: 'discard', card: ready, ready: true };
  const usefulness = (card: Card) =>
    view.hand.filter((other) => other !== card && splitIntoMelds([card, other], 1)).length;
  const options = view.hand.filter((card) => card !== view.taken);
  const best = Math.min(...options.map(usefulness));
  const worst = options.filter((card) => usefulness(card) === best);
  return { type: 'discard', card: worst[random(worst.length)] };
}
test.each([
  [2, 9, 7], [3, 9, 7], [4, 9, 1], [2, 6, 10], [4, 6, 7], [3, 3, 7], [4, 3, 10],
])('partidas inteiras: %i jogadores, %i cartas, %i vidas', (seats, handSize, lives) => {
  for (let seed = 0; seed < 2; seed++) {
    const rng = seedFrom(seed * 31 + seats);
    const match = Match.create(batidinha, { ...base, seats, handSize, lives }, seedFrom(seed));
    let steps = 0;
    while (!match.isOver && steps++ < 20_000) {
      const views = Array.from({ length: seats }, (_, seat) => match.viewFor(seat));
      const { phase, turn, handCounts, stockCount } = views[0]!;
      if (phase === 'roundOver') {
        match.dispatch(turn, { type: 'nextRound' });
        continue;
      }
      expect(handCounts[turn]).toBe(handSize + (phase === 'discard' ? 1 : 0));
      expect(stockCount).toBeGreaterThanOrEqual(0);
      match.dispatch(turn, choose(views[turn]!, (n) => nextInt(rng, n)));
    }
    const { winner, lives: left } = match.viewFor(0);
    expect(left.filter((count) => count > 0)).toHaveLength(1);
    expect(left[winner!]).toBeGreaterThan(0);
  }
});
