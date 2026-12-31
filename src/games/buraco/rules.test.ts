import { describe, expect, test } from 'vitest';
import type { Card } from '../../core/cards';
import { layMeld, type LaidMeld } from '../../core/laidMelds';
import { checkSettings, defaultSettings, Match } from '../../core/match';
import { nextInt, seedFrom } from '../../core/rng';
import {
  buraco,
  canastaBonus,
  cardPoints,
  defaultConfig,
  GO_OUT,
  isWild,
  meldPoints,
  meldRules,
  partnerOf,
  teamOf,
  type BuracoConfig,
  type BuracoState,
  type BuracoView,
} from './rules';

const cards = (text: string) => (text ? text.split(' ') : []) as Card[];
const laid = (text: string) => layMeld(cards(text), { sets: true, maxWilds: 99, isWild })!;
/** As regras do grupo: 15 cartas, sem mortos, emburricado e quedas. */
const local: BuracoConfig = { ...defaultConfig, seats: 4 };
/** O buraco mais comum, montado com as opções da mesa. */
const base: BuracoConfig = {
  ...local, handSize: 11, mortoCount: 2, goOut: GO_OUT.clean, target: 3000,
  buried: false, falls: false, sets: false, manyWilds: false,
};
const act = (state: BuracoState, seat: number, action: unknown) => buraco.apply(state, seat, action);

/** Mesa montada à mão, na vez do lugar 1, que já comprou. */
function table(hand: string, overrides: Partial<BuracoState> = {}, config: Partial<BuracoConfig> = {}) {
  const state = buraco.setup({ ...base, ...config }, seedFrom(1));
  state.hands[1] = cards(hand);
  return { ...state, phase: 'play', ...overrides } as BuracoState;
}
const CLEAN = laid('5H 6H 7H 8H 9H 10H JH');
const DIRTY = laid('5H 6H 7H 8H 9H 10H 2C');
const own = (...melds: LaidMeld[]): Partial<BuracoState> => ({ melds: [[], melds] });
/** A dupla do lugar 1 já pegou o morto. */
const afterMorto = (...melds: LaidMeld[]) => ({ ...own(...melds), tookMorto: [false, true] as [boolean, boolean] });

describe('buraco', () => {
  test('dá 11 a cada um e separa dois mortos', () => {
    const state = buraco.setup(base, seedFrom(3));
    expect(state).toMatchObject({ phase: 'draw', turn: 1, pile: [] });
    expect(state.hands.map((hand) => hand.length)).toEqual([11, 11, 11, 11]);
    expect(state.stock).toHaveLength(104 - 66);
    expect(buraco.setup({ ...base, seats: 2, jokers: true }, seedFrom(3)).stock).toHaveLength(108 - 44);
    expect(() => act(state, 0, { type: 'draw' })).toThrow('vez');
    expect(() => act(state, 1, { type: 'take' })).toThrow('A pilha de descarte está vazia');
    expect(() => act(state, 1, { type: 'meld', cards: [] })).toThrow('Compre');
  });

  test('ninguém recebe cartas escondidas', () => {
    const state = buraco.setup({ ...base, closedPile: true }, seedFrom(3));
    const [drew] = act(state, 1, { type: 'draw' });
    expect(buraco.eventFor(drew!, 3)).toMatchObject({ card: null });
    const seen = JSON.stringify(buraco.viewFor(state, 3));
    const hidden = [...state.stock, ...state.mortos.flat(), ...state.hands[1]!, ...state.hands[0]!];
    for (const card of hidden) expect(seen).not.toContain(`"${card}"`);
  });

  test('quem começa decide se fica com a primeira carta antes de jogar', () => {
    const state = table('4S 5S KD', { phase: 'draw', stock: cards('8C 6S') });
    act(state, 1, { type: 'draw' });
    expect(buraco.viewFor(state, 1)).toMatchObject({ phase: 'chooseDraw', openingDraw: '6S' });
    expect(buraco.viewFor(state, 0)).toMatchObject({ phase: 'chooseDraw', openingDraw: null, canTakePile: false });
    expect(() => act(state, 0, { type: 'redraw' })).toThrow('vez');
    expect(() => act(state, 1, { type: 'draw' })).toThrow();
    expect(() => act(state, 1, { type: 'meld', cards: cards('4S 5S 6S') })).toThrow();
    expect(() => act(state, 1, { type: 'discard', card: 'KD' })).toThrow();

    act(state, 1, { type: 'keepDraw' });
    expect(state).toMatchObject({ phase: 'play', openingDraw: null, stock: ['8C'], pile: [] });
    expect(() => act(state, 1, { type: 'redraw' })).toThrow();
    act(state, 1, { type: 'meld', cards: cards('4S 5S 6S') });
    expect(() => act(state, 1, { type: 'redraw' })).toThrow();
  });

  test('troca a primeira carta uma vez e só ela vai para o descarte', () => {
    const state = table('KD 9C', { phase: 'draw', stock: cards('8C 6H 4S') });
    act(state, 1, { type: 'draw' });
    const [drew] = act(state, 1, { type: 'redraw' });
    expect(drew).toEqual({ type: 'drew', seat: 1, card: '6H', replaced: true });
    expect(buraco.eventFor(drew!, 2)).toMatchObject({ card: null, replaced: true });
    expect(state).toMatchObject({ phase: 'play', turn: 1, openingDraw: null, pile: ['4S'], stock: ['8C'] });
    expect(state.hands[1]).toEqual(cards('KD 9C 6H'));
    expect(() => act(state, 1, { type: 'redraw' })).toThrow();
    expect(() => act(state, 1, { type: 'take' })).toThrow();
    act(state, 1, { type: 'discard', card: 'KD' });
    act(state, 2, { type: 'draw' });
    expect(state).toMatchObject({ phase: 'play', turn: 2, openingDraw: null });
  });

  test('a escolha vale para quem abre cada rodada e exige outra carta no monte', () => {
    const state = table('KD', { phase: 'roundOver' });
    act(state, 0, { type: 'nextRound' });
    expect(state).toMatchObject({ round: 2, turn: 2 });
    const opening = structuredClone(state);
    act(state, 2, { type: 'draw' });
    expect(state.phase).toBe('chooseDraw');

    opening.stock = cards('8C');
    act(opening, 2, { type: 'draw' });
    expect(opening).toMatchObject({ phase: 'play', openingDraw: null, stock: [] });
  });

  test('baixa jogos, e o parceiro completa', () => {
    const state = table('4S 5S 6S KD 9C');
    act(state, 1, { type: 'meld', cards: cards('5S 4S 6S') });
    expect(state.melds[1]).toEqual([laid('4S 5S 6S')]);
    expect(() => act(state, 1, { type: 'meld', cards: cards('KD'), meld: 0 })).toThrow('não entram');
    expect(() => act(state, 1, { type: 'meld', cards: cards('KD 9C') })).toThrow('não formam');
    act(state, 1, { type: 'discard', card: 'KD' });
    act(state, 2, { type: 'draw' });
    // O adversário não mexe nos jogos da outra dupla.
    expect(() => act(state, 2, { type: 'meld', cards: [state.hands[2]![0]], meld: 0 })).toThrow('não existe');
    act(state, 2, { type: 'discard', card: state.hands[2]![0] });
    state.hands[3] = cards('7S 9D 10D');
    act(state, 3, { type: 'draw' });
    act(state, 3, { type: 'meld', cards: cards('7S'), meld: 0 });
    expect(state.melds[1][0]!.cards).toEqual(cards('4S 5S 6S 7S'));
  });

  test('recusa cartas que não são da mão, repetidas ou em formato errado', () => {
    const state = table('4S 5S 6S KD 9C');
    expect(() => act(state, 1, { type: 'meld', cards: cards('4S 5S 6H') })).toThrow('não tem');
    expect(() => act(state, 1, { type: 'meld', cards: cards('4S 4S 5S') })).toThrow('inválidas');
    expect(() => act(state, 1, { type: 'meld', cards: '4S' })).toThrow('inválidas');
    expect(() => act(state, 1, { type: 'meld', cards: cards('4S'), meld: 'x' })).toThrow('não existe');
    expect(() => act(state, 1, { type: 'discard' })).toThrow('não tem');
    expect(() => act(state, 1, null)).toThrow('desconhecida');
  });

  test('trinca só quando a mesa combina', () => {
    const hand = '7S 7H 7D KD 9C';
    const play = { type: 'meld', cards: cards('7S 7H 7D') };
    expect(() => act(table(hand), 1, play)).toThrow('não formam');
    const state = table(hand, {}, { sets: true });
    act(state, 1, play);
    expect(state.melds[1][0]).toMatchObject({ kind: 'set' });
  });

  test('lixo aberto: pega tudo; a única carta não volta na mesma vez', () => {
    const many = table('KD 9C', { phase: 'draw', pile: cards('3S 4H') });
    act(many, 1, { type: 'take' });
    expect(many).toMatchObject({ phase: 'play', pile: [], taken: null });
    expect(many.hands[1]).toEqual(cards('KD 9C 3S 4H'));

    const one = table('KD 9C', { phase: 'draw', pile: cards('4H') });
    act(one, 1, { type: 'take' });
    expect(() => act(one, 1, { type: 'discard', card: '4H' })).toThrow('a carta que acabou de pegar');
    act(one, 1, { type: 'discard', card: 'KD' });
  });

  test('lixo fechado: só com a carta de cima em um jogo', () => {
    const make = (hand: string, melds: LaidMeld[] = []) =>
      table(hand, { phase: 'draw', pile: cards('3S 10C 6S'), ...own(...melds) }, { closedPile: true });
    const state = make('4S 5S KD 9C');
    expect(buraco.viewFor(state, 1)).toMatchObject({ canTakePile: true, pile: cards('10C 6S'), pileCount: 3 });
    expect(() => act(structuredClone(state), 1, { type: 'take' })).toThrow('não formam');
    expect(() => act(structuredClone(state), 1, { type: 'take', cards: cards('4S KD') })).toThrow('não formam');
    act(state, 1, { type: 'take', cards: cards('4S 5S') });
    expect(state.melds[1]).toEqual([laid('4S 5S 6S')]);
    expect(state.hands[1]).toEqual(cards('KD 9C 3S 10C'));

    const adding = make('KD 9C', [laid('7S 8S 9S')]);
    act(adding, 1, { type: 'take', meld: 0 });
    expect(adding.melds[1][0]!.cards).toEqual(cards('6S 7S 8S 9S'));
    expect(buraco.viewFor(make('KD 9C'), 1).canTakePile).toBe(false);
  });

  test('batida direta: baixa tudo, pega o morto e continua a vez', () => {
    const state = table('4S 5S 6S');
    const events = act(state, 1, { type: 'meld', cards: cards('4S 5S 6S') });
    expect(events.map((event) => event.type)).toEqual(['melded', 'tookMorto']);
    expect(state).toMatchObject({ phase: 'play', turn: 1, tookMorto: [false, true] });
    expect(state.hands[1]).toHaveLength(11);
    expect(state.mortos).toHaveLength(1);
  });

  test('batida indireta: descarta a última, pega o morto e passa a vez', () => {
    const state = table('KD');
    act(state, 1, { type: 'discard', card: 'KD' });
    expect(state).toMatchObject({ phase: 'draw', turn: 2, tookMorto: [false, true] });
    expect(state.hands[1]).toHaveLength(11);
  });

  test('sem canastra limpa não se fica sem cartas depois do morto', () => {
    const hand = '4S 5S 6S KD';
    const play = { type: 'meld', cards: cards('4S 5S 6S') };
    expect(() => act(table(hand, afterMorto()), 1, play)).toThrow('canastra limpa');
    expect(() => act(table(hand, afterMorto(DIRTY)), 1, play)).toThrow('canastra limpa');
    // Com outra carta na mão ainda dá para descartar.
    act(table(`${hand} 9C`, afterMorto()), 1, play);
    act(table(hand, afterMorto(DIRTY), { goOut: GO_OUT.canasta }), 1, play);
  });

  test('bate com canastra limpa e conta os pontos', () => {
    const state = table('4S 5S 6S KD', { ...afterMorto(CLEAN), fresh: false });
    state.hands[0] = cards('AS 2S');
    state.hands[2] = cards('3D');
    state.hands[3] = cards("3D'");
    act(state, 1, { type: 'meld', cards: cards('4S 5S 6S') });
    const events = act(state, 1, { type: 'discard', card: 'KD' });
    expect(events.map((event) => event.type)).toEqual(['discarded', 'roundEnded']);
    // Mesa: 5+5+5 e 5+5+5+10+10+10+10. Os 5 da mão do parceiro deixam o saldo em 325 antes do arredondamento.
    expect(state.last).toEqual({
      winner: 1,
      atOnce: false,
      fallen: [],
      teams: [
        { cards: 0, canastas: 0, goingOut: 0, hand: -30, falls: 0, total: -30 },
        { cards: 70, canastas: 200, goingOut: 50, hand: -5, falls: 0, total: 320 },
      ],
    });
    expect(state).toMatchObject({ phase: 'roundOver', score: [-30, 320] });
    act(state, 0, { type: 'nextRound' });
    expect(state).toMatchObject({ phase: 'draw', round: 2, dealer: 1, turn: 2, melds: [[], []] });
  });

  test('bate também baixando a última carta, sem descartar', () => {
    const state = table('QH', afterMorto(CLEAN));
    act(state, 1, { type: 'meld', cards: cards('QH'), meld: 0 });
    expect(state.last).toMatchObject({ winner: 1 });
  });

  test('avisa quando o jogador fica de fino ao baixar cartas', () => {
    const state = table('QH KD', afterMorto(CLEAN));
    expect(act(state, 1, { type: 'meld', cards: ['QH'], meld: 0 }))
      .toMatchObject([{ type: 'melded' }, { type: 'fino', seat: 1 }]);
    expect(state.hands[1]).toEqual(['KD']);
  });

  test('monte vazio: um morto entra no lugar; sem morto, a rodada acaba', () => {
    const state = table('KD 9C', { stock: [], mortos: [cards('3S 4S')] });
    act(state, 1, { type: 'discard', card: 'KD' });
    expect(state).toMatchObject({ stock: cards('3S 4S'), mortos: [], turn: 2, phase: 'draw' });
    const last = table('KD 9C', { stock: [], mortos: [] });
    act(last, 1, { type: 'discard', card: 'KD' });
    expect(last).toMatchObject({ phase: 'roundOver', last: { winner: null } });
  });

  test('vence quem passa do alvo na frente; empate joga mais uma', () => {
    const finish = (score: [number, number]) => {
      const state = table('QH', { ...afterMorto(CLEAN), score, tookMorto: [true, true] });
      for (const seat of [0, 2, 3]) state.hands[seat] = [];
      act(state, 1, { type: 'meld', cards: cards('QH'), meld: 0 });
      return state;
    };
    const gain = finish([0, 0]).last!.teams[1].total;
    expect(finish([3100, 2900])).toMatchObject({ phase: 'gameOver', winner: 1 });
    expect(finish([3000 + gain, 3000])).toMatchObject({ phase: 'roundOver', winner: null });
  });

  test('valor das cartas e das canastras', () => {
    expect(cards('AS 2S 3S 7S 8S KS X1').map(cardPoints)).toEqual([15, 10, 5, 5, 10, 10, 20]);
    const suit = 'AS 2S 3S 4S 5S 6S 7S 8S 9S 10S JS QS KS';
    expect(
      [laid('4S 5S 6S'), DIRTY, CLEAN, laid(suit), laid(`${suit} AS'`), laid(`${suit} AS'`.replaceAll('S', 'D'))]
        .map((meld) => canastaBonus(meld, local)),
    ).toEqual([0, 100, 200, 200, 500, 1000]);
    // Com dois curingas não é canastra; o 2 no próprio lugar não conta como um.
    expect(canastaBonus(laid('5H 6H 7H 8H 9H 2S 2C'), local)).toBe(0);
    expect(canastaBonus(laid('AH 2H 3H 4H 5H 6H 7H'), local)).toBe(200);
    expect(canastaBonus(laid('AH 2H 3H 4H 5H 6H 2C'), local)).toBe(100);
  });

  test('opções da mesa', () => {
    const settings = checkSettings(buraco, defaultSettings(buraco));
    expect(buraco.configure(4, settings)).toEqual(local);
  });
});

describe('buraco de 15 cartas, sem mortos', () => {
  const play = (hand: string, overrides: Partial<BuracoState> = {}, config: Partial<BuracoConfig> = {}) =>
    table(hand, overrides, { ...local, ...config });
  const meld = (text: string, index?: number) => ({ type: 'meld', cards: cards(text), meld: index });
  /** A dupla do lugar 1 começou a rodada emburricada. */
  const buried = (): Partial<BuracoState> => ({ buried: [false, true] });

  test.each([2, 4])('%i jogadores: 15 cartas, sem mortos', (seats) => {
    const state = buraco.setup({ ...local, seats }, seedFrom(3));
    expect(state.hands.map((hand) => hand.length)).toEqual(Array(seats).fill(15));
    expect(state).toMatchObject({ mortos: [], buried: [false, false] });
    expect(state.stock).toHaveLength(104 - 15 * seats);
  });

  test('bate sem canastra, por 50; quem não baixou cai e perde 125 em vez da mão', () => {
    const state = play('KD', { fresh: false, laid: [true, true, false, false] });
    state.hands[0] = cards('AS');
    act(state, 1, { type: 'discard', card: 'KD' });
    expect(state.last).toMatchObject({
      winner: 1,
      atOnce: false,
      fallen: [2, 3],
      teams: [{ hand: -15, falls: -125, total: -140 }, { goingOut: 50, falls: -125, total: -80 }],
    });
    expect(state.score).toEqual([-140, -80]);
  });

  test('batida de vez: 100, menos a queda do parceiro, e queda completa dos outros', () => {
    const state = play('4S 5S 6S KD');
    act(state, 1, meld('4S 5S 6S'));
    act(state, 1, { type: 'discard', card: 'KD' });
    expect(state.last).toMatchObject({
      atOnce: true,
      fallen: [0, 2, 3],
      teams: [{ falls: -250, total: -250 }, { cards: 15, goingOut: 100, falls: -125, total: -10 }],
    });
  });

  test('completar o jogo do parceiro conta como baixar', () => {
    const state = play('7S KD 9C', own(laid('4S 5S 6S')));
    act(state, 1, meld('7S', 0));
    expect(state.laid).toEqual([false, true, false, false]);
  });

  test('monte acabou sem batida: contam as cartas da mão, sem quedas', () => {
    const state = play('KD 9C', { stock: [] });
    for (const seat of [0, 2, 3]) state.hands[seat] = cards('AS');
    act(state, 1, { type: 'discard', card: 'KD' });
    expect(state.last).toMatchObject({ winner: null, fallen: [], teams: [{ total: -30 }, { total: -30 }] });
  });

  test('emburrica quem chega à metade do alvo, e desemburrica quem cai abaixo dela', () => {
    const state = play('KD 9C', { phase: 'roundOver', score: [599, 600] });
    act(state, 0, { type: 'nextRound' });
    expect(state).toMatchObject({ buried: [false, true], opening: [100, 100] });
    Object.assign(state, { phase: 'roundOver', score: [610, 480] });
    act(state, 0, { type: 'nextRound' });
    expect(state.buried).toEqual([true, false]);
  });

  test('sai do emburricado com 100 pontos, em um ou mais jogos da mesma vez', () => {
    const state = play('AS AH AD KS KH KD 9S 10S JS 4C 5D', buried());
    act(state, 1, meld('AS AH AD'));
    act(state, 1, meld('KS KH KD'));
    expect(state).toMatchObject({ buried: [false, true], laid: [false, false, false, false] });
    expect(act(state, 1, meld('9S 10S JS'))).toMatchObject([{ type: 'melded' }, { type: 'opened', points: 105 }]);
    act(state, 1, { type: 'discard', card: '4C' });
    // O parceiro já pode baixar, e a carta única que sobrou é anunciada.
    expect(state).toMatchObject({ buried: [false, false], turn: 2, hands: { 1: ['5D'] } });
  });

  test('levanta as cartas para reorganizar quantas vezes quiser, sem a saída subir', () => {
    const state = play('AS AH AD 4C 5D', buried());
    const hand = [...state.hands[1]!];
    for (let attempt = 0; attempt < 3; attempt++) {
      act(state, 1, meld('AS AH AD'));
      expect(act(state, 1, { type: 'pickUp' })).toEqual([
        { type: 'pickedUp', seat: 1, cards: cards('AS AH AD'), opening: 100, failed: false },
      ]);
      expect(state).toMatchObject({ melds: [[], []], opening: [100, 100], phase: 'play' });
      expect(state.hands[1]).toEqual(hand);
    }
    expect(() => act(state, 1, { type: 'pickUp' })).toThrow('levantar');
    // Encerrar a vez sem nada na mesa também não custa.
    act(state, 1, { type: 'discard', card: '4C' });
    expect(state.opening).toEqual([100, 100]);
  });

  test('encerra a vez sem os pontos: as cartas voltam e a saída sobe para 120, 150, 180', () => {
    const state = play('AS AH AD 4C 5D 6H', buried());
    for (const [opening, card] of [[120, '4C'], [150, '5D'], [180, '6H']] as const) {
      Object.assign(state, { phase: 'play', turn: 1 });
      act(state, 1, meld('AS AH AD'));
      expect(buraco.viewFor(state, 1).nextOpening).toBe(opening);
      expect(act(state, 1, { type: 'discard', card }).slice(0, 2)).toEqual([
        { type: 'pickedUp', seat: 1, cards: cards('AS AH AD'), opening, failed: true },
        { type: 'discarded', seat: 1, card },
      ]);
      expect(state).toMatchObject({ melds: [[], []], opening: [100, opening], before: null, turn: 2 });
      expect(state.hands[1]).toEqual(expect.arrayContaining(cards('AS AH AD')));
      expect(state.hands[1]).not.toContain(card);
    }
  });

  test('levanta um só jogo da tentativa e pode descartar sem penalidade após levantar o último', () => {
    const state = play('4S 5S 6S KS KH KD 7C 8C', buried());
    act(state, 1, meld('4S 5S 6S'));
    act(state, 1, meld('KS KH KD'));
    expect(() => act(state, 2, { type: 'pickUp', meld: 0 })).toThrow('vez');
    expect(act(state, 1, { type: 'pickUp', meld: 0 })).toMatchObject([{ type: 'pickedUp', cards: cards('4S 5S 6S') }]);
    expect(state.melds[1]).toEqual([laid('KS KH KD')]);
    expect(state.hands[1]).not.toContain('KS');
    act(state, 1, { type: 'pickUp', meld: 0 });
    act(state, 1, { type: 'discard', card: '7C' });
    expect(state.opening[1]).toBe(100);
  });

  test('levantar permite trocar o 2 de um jogo fraco para um par de ases', () => {
    const state = play('4S 5S 2H AS AH KS KH KD QS QH QD 7C', buried());
    act(state, 1, meld('4S 5S 2H'));
    act(state, 1, meld('KS KH KD'));
    act(state, 1, meld('QS QH QD'));
    act(state, 1, { type: 'pickUp' });
    act(state, 1, meld('AS AH 2H'));
    act(state, 1, meld('KS KH KD'));
    expect(act(state, 1, meld('QS QH QD'))).toMatchObject([{ type: 'melded' }, { type: 'opened', points: 100 }]);
    // Depois de sair, nada mais se levanta.
    expect(() => act(state, 1, { type: 'pickUp' })).toThrow('levantar');
  });

  test('fora do emburricado, carta baixada não volta', () => {
    const state = play('AS AH AD 4C 5D');
    act(state, 1, meld('AS AH AD'));
    expect(() => act(state, 1, { type: 'pickUp' })).toThrow('levantar');
  });

  test('posso bater? sim: bate, ou não, como quiser', () => {
    const state = play('4S 5S 6S KD 9C', { phase: 'draw', stock: cards('3H 8C'), pile: cards('4D') });
    expect(buraco.viewFor(state, 1).canAsk).toBe(true);
    expect(act(state, 1, { type: 'ask' })).toEqual([{ type: 'asked', seat: 1, late: false }]);
    expect(() => act(state, 1, { type: 'draw' })).toThrow('Espere');
    for (const seat of [0, 1, 2]) expect(() => act(state, seat, { type: 'answer', yes: true })).toThrow('Ninguém');
    expect(() => act(state, 3, { type: 'answer' })).toThrow('inválida');
    expect(act(state, 3, { type: 'answer', yes: true })).toEqual([{ type: 'answered', seat: 3, yes: true }]);
    expect(() => act(state, 1, { type: 'ask' })).toThrow('já perguntou');
    act(state, 1, { type: 'draw' });
    act(state, 1, meld('4S 5S 6S'));
    // Sem condições de bater, a vez termina normalmente, e a próxima começa sem pergunta.
    act(state, 1, { type: 'discard', card: 'KD' });
    expect(state).toMatchObject({ turn: 2, asked: null });

    const out = play('KD KH KS 9C');
    act(out, 1, { type: 'ask' });
    act(out, 3, { type: 'answer', yes: true });
    act(out, 1, meld('KD KH KS'));
    act(out, 1, { type: 'discard', card: '9C' });
    expect(out).toMatchObject({ asked: null, last: { winner: 1 } });
  });

  test('posso bater? não: precisa terminar a vez com carta na mão', () => {
    const state = play('KD KH KS 9C');
    act(state, 1, { type: 'ask' });
    act(state, 3, { type: 'answer', yes: false });
    expect(() => act(structuredClone(state), 1, meld('KD KH KS'))).toThrow('não pode bater');
    act(state, 1, { type: 'discard', card: '9C' });
    expect(state).toMatchObject({ phase: 'draw', turn: 2, asked: null });
  });

  test('posso bater? depois de baixar cartas vale como um não, sem o parceiro responder', () => {
    const state = play('4S 5S 6S KD KH KS 9C');
    act(state, 1, meld('4S 5S 6S'));
    expect(act(state, 1, { type: 'ask' })).toEqual([{ type: 'asked', seat: 1, late: true }]);
    expect(() => act(state, 3, { type: 'answer', yes: true })).toThrow('Ninguém');
    expect(() => act(structuredClone(state), 1, meld('KD KH KS'))).toThrow('não pode bater');
    act(state, 1, { type: 'discard', card: '9C' });
    expect(state).toMatchObject({ turn: 2, asked: null, showed: false });

    // Levantar as cartas da saída não desfaz: o parceiro já viu o jogo.
    const lifted = play('AS AH AD 4C 5D', buried());
    act(lifted, 1, meld('AS AH AD'));
    act(lifted, 1, { type: 'pickUp' });
    expect(act(lifted, 1, { type: 'ask' })).toMatchObject([{ late: true }]);
  });

  test('posso bater? só em duplas, na própria vez, e antes de restar uma carta', () => {
    expect(() => act(play('KD 9C'), 2, { type: 'ask' })).toThrow('vez');
    expect(() => act(play('KD'), 1, { type: 'ask' })).toThrow('uma carta só');
    // De fino, dá para perguntar antes de comprar.
    act(play('KD', { phase: 'draw' }), 1, { type: 'ask' });
    const pair = buraco.setup({ ...local, seats: 2 }, seedFrom(3));
    expect(buraco.viewFor(pair, 1).canAsk).toBe(false);
    expect(() => act(pair, 1, { type: 'ask' })).toThrow('duplas');
  });

  test('emburricado não bate sem sair, mesmo baixando tudo', () => {
    const state = play('AS AH AD', buried());
    expect(act(state, 1, meld('AS AH AD'))).toHaveLength(1);
    expect(state).toMatchObject({ phase: 'play', turn: 1, last: null });
    act(state, 1, { type: 'pickUp' });
  });

  test('emburricado com lixo fechado: quem levanta as cartas devolve o lixo', () => {
    const state = play('AS AH 4C', { ...buried(), phase: 'draw', pile: cards('3S AD') }, { closedPile: true });
    act(state, 1, { type: 'take', cards: cards('AS AH') });
    expect(state.hands[1]).toEqual(cards('4C 3S'));
    expect(() => act(state, 1, { type: 'discard', card: '4C' })).toThrow('devolver os descartes à pilha');
    act(state, 1, { type: 'pickUp' });
    expect(state).toMatchObject({ phase: 'draw', pile: cards('3S AD'), opening: [100, 100] });
    expect(state.hands[1]).toEqual(cards('AS AH 4C'));
  });

  test('levantar o jogo que usou o topo fechado restaura a compra e todo o descarte', () => {
    const state = play('AS AH KS KH KD 4C', { ...buried(), phase: 'draw', pile: cards('3S AD') }, { closedPile: true });
    act(state, 1, { type: 'take', cards: cards('AS AH') });
    act(state, 1, meld('KS KH KD'));
    expect(buraco.viewFor(state, 1).liftRestoresPile).toBe(0);
    act(state, 1, { type: 'pickUp', meld: 1 });
    expect(state.phase).toBe('play');
    expect(state.melds[1]).toHaveLength(1);
    act(state, 1, { type: 'pickUp', meld: 0 });
    expect(state).toMatchObject({ phase: 'draw', pile: cards('3S AD'), melds: [[], []], opening: [100, 100] });
    expect(state.hands[1]).toEqual(cards('AS AH KS KH KD 4C'));
  });

  test('anuncia quem termina a vez de fino', () => {
    const events = act(play('KD 9C'), 1, { type: 'discard', card: 'KD' });
    expect(events).toContainEqual({ type: 'fino', seat: 1 });
  });

  test('de fino, não bate com a única carta do lixo: só troca', () => {
    const kings = own(laid('KS KH KC'));
    const make = (pile: string) => play('9C', { ...kings, phase: 'draw', pile: cards(pile) });
    const state = make('KD');
    act(state, 1, { type: 'take' });
    expect(() => act(structuredClone(state), 1, meld('KD', 0))).toThrow('Com uma carta na mão');
    act(state, 1, { type: 'discard', card: '9C' });
    expect(state).toMatchObject({ turn: 2, swapping: false, hands: { 1: ['KD'] } });
    // Com mais de uma carta no lixo, vale.
    const more = make('KD KC\'');
    act(more, 1, { type: 'take' });
    act(more, 1, meld("KD KC'", 0));
    act(more, 1, { type: 'discard', card: '9C' });
    expect(more.last).toMatchObject({ winner: 1 });

    const closed = play('9C', { ...kings, phase: 'draw', pile: cards('KD') }, { closedPile: true });
    expect(buraco.viewFor(closed, 1).canTakePile).toBe(false);
    expect(() => act(closed, 1, { type: 'take', meld: 0 })).toThrow('Com uma carta na mão');
  });

  test('só cria e retoma partidas de dois ou quatro jogadores', () => {
    expect(buraco.seatOptions).toEqual([2, 4]);
    const config = { ...local, seats: 3 };
    expect(() => buraco.setup(config, seedFrom(1))).toThrow('2 jogadores ou 4 em duplas');
    const state = buraco.setup(local, seedFrom(1));
    const saved = JSON.stringify({ game: buraco.id, state: { ...state, config } });
    expect(() => Match.restore(buraco, saved)).toThrow('Número de jogadores inválido');
  });

  test('com dois, empate leva a mais uma rodada', () => {
    const state = buraco.setup({ ...local, seats: 2, target: 100 }, seedFrom(1));
    Object.assign(state, {
      phase: 'play', turn: 1, score: [500, 400], laid: [true, true],
      hands: [[], cards('9C')],
    });
    act(state, 1, { type: 'discard', card: '9C' });
    expect(state).toMatchObject({ phase: 'roundOver', score: [500, 500], winner: null });
  });
});

/** Jogador simples: baixa tudo o que achar e descarta ao acaso. Só usa a visão do lugar. */
function choose(view: BuracoView, rng: ReturnType<typeof seedFrom>): unknown[] {
  const { hand } = view;
  if (view.phase === 'chooseDraw') return [{ type: nextInt(rng, 2) ? 'keepDraw' : 'redraw' }];
  if (view.canAsk && nextInt(rng, 5) === 0) return [{ type: 'ask' }];
  const options: unknown[] = [];
  if (view.phase === 'draw') {
    const rules = meldRules(view);
    const top = view.pile.at(-1);
    if (view.canTakePile && nextInt(rng, 3) === 0) {
      if (!view.closedPile) options.push({ type: 'take' });
      view.melds[teamOf(view.seat)]!.forEach((_, meld) => options.push({ type: 'take', meld }));
      hand.forEach((a, i) =>
        hand.slice(i + 1).forEach((b) => {
          if (layMeld([top!, a, b], rules)) options.push({ type: 'take', cards: [a, b] });
        }),
      );
    }
    return [...options, { type: 'draw' }];
  }
  const rules = meldRules(view);
  const start = nextInt(rng, Math.max(hand.length, 1));
  const discards = hand.map((_, i) => ({ type: 'discard', card: hand[(start + i) % hand.length] }));
  const team = teamOf(view.seat);
  // Emburricado, tenta sair só de vez em quando: senão levantaria e baixaria as cartas para sempre.
  if (view.buried[team] && view.melds[team]!.length === 0 && nextInt(rng, 4) > 0) return discards;
  view.melds[team]!.forEach((meld, index) =>
    hand.forEach((card) => {
      if (layMeld([...meld.cards, card], rules)) options.push({ type: 'meld', cards: [card], meld: index });
    }),
  );
  hand.forEach((a, i) =>
    hand.slice(i + 1).forEach((b, j) =>
      hand.slice(i + j + 2).forEach((c) => {
        if (layMeld([a, b, c], rules)) options.push({ type: 'meld', cards: [a, b, c] });
      }),
    ),
  );
  return [...options, ...(nextInt(rng, 2) ? [{ type: 'pickUp' }, ...discards] : [...discards, { type: 'pickUp' }])];
}

describe('partidas simuladas', () => {
  const variants: [string, number, Partial<BuracoConfig>][] = [
    ['aberto, 4 jogadores', 4, {}],
    ['fechado com trincas e coringas, 4 jogadores', 4, { closedPile: true, sets: true, jokers: true }],
    ['aberto com qualquer canastra, 2 jogadores', 2, { goOut: GO_OUT.canasta }],
    ['regras do grupo, 4 jogadores', 4, local],
    ['regras do grupo com lixo fechado e mortos, 2 jogadores', 2, { ...local, closedPile: true, mortoCount: 2 }],
  ];
  test.each(variants)('%s: chega ao fim sem travar nem perder cartas', (_, seats, config) => {
    for (let seed = 1; seed <= 4; seed++) {
      const rng = seedFrom(seed * 77);
      const match = Match.create(buraco, { ...base, ...config, seats, target: 1200 }, seedFrom(seed));
      const total = config.jokers ? 108 : 104;
      let moves = 0;
      while (!match.isOver && moves++ < 6_000) {
        const state = (JSON.parse(match.serialize()) as { state: BuracoState }).state;
        const all = [state.stock, state.pile, ...state.mortos, ...state.hands,
          ...state.melds.flat().map((meld) => meld.cards)].flat();
        expect(new Set(all).size).toBe(total);
        expect(all).toHaveLength(total);
        // Emburricada, a dupla só tem na mesa uma tentativa ainda sem os pontos.
        state.buried.forEach((buried, team) => {
          if (buried) expect(meldPoints(state.melds[team]!)).toBeLessThan(state.opening[team]!);
        });
        if (state.phase === 'roundOver') {
          match.dispatch(0, { type: 'nextRound' });
          continue;
        }
        if (state.asked === 'waiting') {
          match.dispatch(partnerOf(state.turn), { type: 'answer', yes: nextInt(rng, 2) === 0 });
          continue;
        }
        const played = choose(match.viewFor(state.turn), rng).some((action) => {
          try {
            match.dispatch(state.turn, action);
            return true;
          } catch {
            return false;
          }
        });
        expect(played, 'sempre existe uma jogada').toBe(true);
      }
      expect(match.isOver).toBe(true);
    }
  });
});

test('a partida anota só o que a mesa toda viu', () => {
  const state = buraco.setup({ ...defaultConfig, seats: 2 }, seedFrom(3));
  const first = state.turn;
  const next = 1 - first;
  buraco.apply(state, first, { type: 'draw' });
  buraco.apply(state, first, { type: 'keepDraw' });
  expect(buraco.viewFor(state, next).seen!.held).toEqual([[], []]);
  const dropped = state.hands[first]![0]!;
  buraco.apply(state, first, { type: 'discard', card: dropped });
  buraco.apply(state, next, { type: 'take' });
  expect(state.seen!.discards[first]).toEqual([dropped]);
  expect(state.seen!.held[next]).toEqual([dropped]);

  // Uma carta que sai da mão não fica na memória; uma partida salva antes disto continua valendo.
  state.taken = null;
  buraco.apply(state, next, { type: 'discard', card: dropped });
  expect(state.seen!.held[next]).toEqual([]);
  delete state.seen;
  buraco.apply(state, first, { type: 'draw' });
  expect(state.seen).toEqual({ held: [[], []], discards: [[], []] });
});
