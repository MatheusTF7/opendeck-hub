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
  isWild,
  meldRules,
  type BuracoConfig,
  type BuracoState,
  type BuracoView,
} from './rules';

const cards = (text: string) => (text ? text.split(' ') : []) as Card[];
const laid = (text: string) => layMeld(cards(text), { sets: true, isWild })!;
const base: BuracoConfig = { ...defaultConfig, seats: 4 };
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
    expect(() => act(state, 1, { type: 'take' })).toThrow('vazio');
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
    expect(() => act(one, 1, { type: 'discard', card: '4H' })).toThrow('lixo');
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
    act(table(hand, afterMorto(DIRTY), { cleanToGoOut: false }), 1, play);
  });

  test('bate com canastra limpa e conta os pontos', () => {
    const state = table('4S 5S 6S KD', afterMorto(CLEAN));
    state.hands[0] = cards('AS 2S');
    state.hands[2] = cards('3D');
    state.hands[3] = cards('8D');
    act(state, 1, { type: 'meld', cards: cards('4S 5S 6S') });
    const events = act(state, 1, { type: 'discard', card: 'KD' });
    expect(events.map((event) => event.type)).toEqual(['discarded', 'roundEnded']);
    // Mesa: 5+5+5 e 5+5+5+10+10+10+10; na mão do parceiro, o 8.
    expect(state.last).toEqual({
      winner: 1,
      teams: [
        { cards: 0, canastas: 0, goingOut: 0, hand: -30, morto: -100, total: -130 },
        { cards: 70, canastas: 200, goingOut: 100, hand: -10, morto: 0, total: 360 },
      ],
    });
    expect(state).toMatchObject({ phase: 'roundOver', score: [-130, 360] });
    act(state, 0, { type: 'nextRound' });
    expect(state).toMatchObject({ phase: 'draw', round: 2, dealer: 1, turn: 2, melds: [[], []] });
  });

  test('bate também baixando a última carta, sem descartar', () => {
    const state = table('QH', afterMorto(CLEAN));
    act(state, 1, { type: 'meld', cards: cards('QH'), meld: 0 });
    expect(state.last).toMatchObject({ winner: 1 });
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
      [laid('4S 5S 6S'), DIRTY, CLEAN, laid(suit), laid(`${suit} AS'`)].map((meld) => canastaBonus(meld, base)),
    ).toEqual([0, 100, 200, 500, 1000]);
  });

  test('opções da mesa', () => {
    const settings = checkSettings(buraco, defaultSettings(buraco));
    expect(buraco.configure(4, settings)).toEqual(base);
  });
});

/** Jogador simples: baixa tudo o que achar e descarta ao acaso. Só usa a visão do lugar. */
function choose(view: BuracoView, rng: ReturnType<typeof seedFrom>): unknown[] {
  const { hand } = view;
  const options: unknown[] = [];
  if (view.phase === 'draw') {
    const rules = meldRules(view);
    const top = view.pile.at(-1);
    if (view.canTakePile && nextInt(rng, 3) === 0) {
      if (!view.closedPile) options.push({ type: 'take' });
      view.melds[view.seat % 2]!.forEach((_, meld) => options.push({ type: 'take', meld }));
      hand.forEach((a, i) =>
        hand.slice(i + 1).forEach((b) => {
          if (layMeld([top!, a, b], rules)) options.push({ type: 'take', cards: [a, b] });
        }),
      );
    }
    return [...options, { type: 'draw' }];
  }
  const rules = meldRules(view);
  view.melds[view.seat % 2]!.forEach((meld, index) =>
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
  const start = nextInt(rng, hand.length);
  return [...options, ...hand.map((_, i) => ({ type: 'discard', card: hand[(start + i) % hand.length] }))];
}

describe('partidas simuladas', () => {
  const variants: [string, number, Partial<BuracoConfig>][] = [
    ['aberto, 4 jogadores', 4, {}],
    ['fechado com trincas e coringas, 4 jogadores', 4, { closedPile: true, sets: true, jokers: true }],
    ['aberto com qualquer canastra, 2 jogadores', 2, { cleanToGoOut: false }],
  ];
  test.each(variants)('%s: chega ao fim sem travar nem perder cartas', (_, seats, config) => {
    for (let seed = 1; seed <= 4; seed++) {
      const rng = seedFrom(seed * 77);
      const match = Match.create(buraco, { ...base, ...config, seats, target: 1500 }, seedFrom(seed));
      const total = config.jokers ? 108 : 104;
      let moves = 0;
      while (!match.isOver && moves++ < 30_000) {
        const state = (JSON.parse(match.serialize()) as { state: BuracoState }).state;
        const all = [state.stock, state.pile, ...state.mortos, ...state.hands,
          ...state.melds.flat().map((meld) => meld.cards)].flat();
        expect(new Set(all).size).toBe(total);
        expect(all).toHaveLength(total);
        if (state.phase === 'roundOver') {
          match.dispatch(0, { type: 'nextRound' });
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
