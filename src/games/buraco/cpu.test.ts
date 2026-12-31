import { describe, expect, test } from 'vitest';
import { buildDeck, RANKS, type Card } from '../../core/cards';
import { layMeld } from '../../core/laidMelds';
import { seedFrom, shuffle } from '../../core/rng';
import { buracoActions } from './cpu';
import { outlookOf, pileDanger } from './strategy';
import { buraco, defaultConfig, GO_OUT, meldRules, type BuracoAction, type BuracoConfig, type BuracoState } from './rules';

interface Table {
  hand: string;
  /** Os jogos da dupla de quem joga e os dos adversários, separados por barras. */
  ours?: string;
  theirs?: string;
  pile?: string;
  others?: number;
  /** Cartas de cada lugar, a partir do seguinte, quando não são todas `others`. */
  counts?: [number, number, number];
  /** O que se viu entrar na mão de quem joga em seguida. */
  nextHolds?: string;
  phase?: BuracoState['phase'];
  buried?: [boolean, boolean];
  config?: Partial<BuracoConfig>;
}

const cardsOf = (text = '') => text.split(' ').filter(Boolean) as Card[];

function tableOf({ hand, ours = '', theirs = '', pile = '', others = 9, counts, nextHolds = '', phase = 'play', buried = [false, false], config = {} }: Table) {
  const state = buraco.setup({ ...defaultConfig, seats: 4, ...config }, seedFrom(5));
  const melds = [ours, theirs].map((team) => team.split('/').map(cardsOf).filter(({ length }) => length > 0).map((cards) => {
    const meld = layMeld(cards, meldRules(state.config));
    if (!meld) throw new Error(`Jogo inválido: ${cards.join(' ')}`);
    return meld;
  }));
  const used = [...cardsOf(hand), ...cardsOf(pile), ...cardsOf(nextHolds), ...melds.flat().flatMap(({ cards }) => cards)];
  if (new Set(used).size !== used.length) throw new Error('Carta repetida no teste');
  const stock = shuffle(buildDeck(RANKS, 2).filter((card) => !used.includes(card)), seedFrom(9));
  state.hands = state.hands.map((_, seat) => (seat === 0 ? cardsOf(hand) : [
    ...(seat === 1 ? cardsOf(nextHolds) : []), ...stock.splice(-(counts?.[seat - 1] ?? others)),
  ]));
  state.seen = { held: state.hands.map((_, seat) => (seat === 1 ? cardsOf(nextHolds) : [])), discards: state.hands.map(() => []) };
  Object.assign(state, {
    stock, melds, phase, buried, pile: cardsOf(pile), turn: 0,
    laid: state.hands.map((_, seat) => melds[seat % 2]!.length > 0), fresh: melds[0]!.length === 0,
  });
  return state;
}

/** Joga a vez inteira e devolve o que foi feito. */
function playTurn(table: Table, level: 1 | 2) {
  const state = tableOf(table);
  const done: BuracoAction[] = [];
  while (state.turn === 0 && state.phase !== 'roundOver' && state.phase !== 'gameOver') {
    const [action] = buracoActions(buraco.viewFor(state, 0), level);
    buraco.apply(state, 0, action);
    done.push(action!);
    if (done.length > 30) throw new Error('A vez não termina');
  }
  const last = done.at(-1)!;
  return {
    state, done,
    discard: last.type === 'discard' ? last.card : null,
    laid: done.flatMap((action) => (action.type === 'meld' ? [action.cards] : [])),
  };
}

describe.each([1, 2] as const)('a CPU do buraco no nível %i', (level) => {
  test('não baixa separado o que uma carta juntaria em uma canastra', () => {
    const { state } = playTurn({ hand: '10S 9S 8S 4H 6C KD', ours: 'QS KS AS' }, level);
    expect(state.melds[0]).toHaveLength(1);
    expect(state.hands[0]).toEqual(expect.arrayContaining(['10S', '9S', '8S']));
  });

  test('junta tudo quando a carta do meio chega', () => {
    const { state } = playTurn({ hand: '10S 9S 8S JS 4H 6C KD', ours: 'QS KS AS' }, level);
    expect(state.melds[0]![0]!.cards).toHaveLength(7);
  });

  test('completa a canastra com o curinga que estava guardado', () => {
    const { state } = playTurn({ hand: '10S 9S 8S 2D 4H 6C KD', ours: 'QS KS AS', others: 4 }, level);
    expect(state.melds[0]![0]!.cards).toHaveLength(7);
  });

  test.each([
    ['o adversário está de fino', [1, 9, 9]],
    ['o adversário tem duas cartas', [2, 9, 9]],
    ['o adversário tem três cartas', [9, 9, 3]],
    ['o parceiro está de fino', [9, 1, 9]],
    ['o parceiro tem duas cartas', [9, 2, 9]],
  ] as const)('baixa o jogo pronto, mesmo faltando uma carta para a canastra, se %s', (_, counts) => {
    const { state } = playTurn({ hand: '10S 9S 8S 4H 6C KD', ours: 'QS KS AS', counts: [...counts] }, level);
    expect(state.melds[0]).toHaveLength(2);
  });

  test('não gasta o 2 em ás, dois e três', () => {
    const { state } = playTurn({ hand: 'AS 2S 3S 9H 7D JC KD 6H', ours: '5C 6C 7C' }, level);
    expect(state.hands[0]).toContain('2S');
  });

  test('gasta o 2 em ás, dois e três se for para bater', () => {
    const { state } = playTurn({ hand: 'AS 2S 3S KD', ours: '5C 6C 7C' }, level);
    expect(state.last?.winner).toBe(0);
  });

  test('quebra o par em vez de dar a sexta carta de uma trinca', () => {
    const { discard } = playTurn({ hand: "3H 3C QD", ours: '5C 6C 7C', theirs: "QS QH QC QS' QH'" }, level);
    expect(['3H', '3C']).toContain(discard);
  });

  test('não dá a carta que fecha a canastra deles', () => {
    const { discard } = playTurn({ hand: '9H 5D 4C KC', ours: '5S 6S 7S', theirs: '3H 4H 5H 6H 7H 8H' }, level);
    expect(discard).not.toBe('9H');
  });

  test('com adversários emburricados, solta cartas de 5 pontos', () => {
    const { discard } = playTurn({ hand: '4H 7D KC AS JD 9C', ours: '5S 6S 7S', buried: [false, true] }, level);
    expect(['4H', '7D']).toContain(discard);
  });

  test('não suja uma canastra limpa', () => {
    const { state } = playTurn({ hand: '2D 9C KD 4H 7D', ours: '3S 4S 5S 6S 7S 8S 9S' }, level);
    expect(state.melds[0]![0]!.wilds).toEqual([]);
  });

  test('bate quando pode e os adversários têm a mão cheia', () => {
    const { state } = playTurn({ hand: '8S 9S KD', ours: '5S 6S 7S', others: 11 }, level);
    expect(state.last?.winner).toBe(0);
  });

  test('sai do emburricado quando chega aos pontos', () => {
    const { state } = playTurn({
      hand: 'AS KS QS JS 10H JH QH KH KC KD 4C 6D 8D', buried: [true, false],
    }, level);
    expect(state.buried[0]).toBe(false);
  });

  test('não troca para sempre a única carta do descarte', () => {
    const { done } = playTurn({
      hand: '2S', pile: "2S'", others: 1, phase: 'draw', config: { seats: 2, goOut: GO_OUT.clean },
    }, level);
    expect(done[0]).toEqual({ type: 'draw' });
  });

  test('deixa o parceiro bater, a não ser que tenha uma canastra para baixar', () => {
    const answer = (hand: string) => {
      const state = tableOf({ hand, ours: '5S 6S 7S', theirs: '3H 4H 5H', others: 8 });
      Object.assign(state, { turn: 2, asked: 'waiting' });
      return [...buracoActions(buraco.viewFor(state, 0), level)];
    };
    expect(answer('KD 4C')).toEqual([{ type: 'answer', yes: true }]);
    expect(answer('8S 9S 10S JS QS KS AS')).toEqual([{ type: 'answer', yes: false }]);
  });

  test('pega a pilha que completa um jogo e deixa a que só tem sobras', () => {
    const base = { ours: 'QS KS AS', hand: '9S 8S 10S 4H 6C', phase: 'draw' as const };
    expect(playTurn({ ...base, pile: '7D JS' }, level).done[0]).toMatchObject({ type: 'take' });
    expect(playTurn({ ...base, hand: '9S 8S 10S', pile: '7D 3C QD 5H 9C' }, level).done[0]).toMatchObject({ type: 'draw' });
  });
});

test('só no Difícil a CPU lembra o que o próximo pegou da pilha', () => {
  const table = { hand: '9H 9C 4S KD', ours: '5C 6C 7C', nextHolds: '7H 8H' };
  expect(playTurn(table, 2).discard).not.toBe('9H');
  const { view, outlook } = (() => {
    const seenBy = buraco.viewFor(tableOf(table), 0);
    return { view: seenBy, outlook: (memory: boolean) => outlookOf(seenBy, memory) };
  })();
  expect(view.seen?.held[1]).toEqual(['7H', '8H']);
  expect(pileDanger(['9H'], outlook(true), 0)).toBeGreaterThan(pileDanger(['9H'], outlook(false), 0) + 10);
});

test('conta com a carta que o parceiro pegou à vista', () => {
  const state = tableOf({ hand: '10S 9S 8S 4H', ours: 'QS KS AS' });
  const before = outlookOf(buraco.viewFor(state, 0), true);
  state.hands[2]!.push('JS');
  state.stock = state.stock.filter((card) => card !== 'JS');
  state.seen!.held[2] = ['JS'];
  const after = outlookOf(buraco.viewFor(state, 0), true);
  const jack = 10;
  expect(after.ours[jack]).toBeGreaterThan(before.ours[jack]! + 0.3);
});
