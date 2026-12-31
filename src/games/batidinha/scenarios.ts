import { buildDeck, RANKS, sortCards, type Card } from '../../core/cards';
import { defaultSettings, Match } from '../../core/match';
import { seedFrom, shuffle } from '../../core/rng';
import { batidinha, type BatidinhaState } from './rules';

/** Põe `hand` no lugar 0 e `discards` no lixo; o resto do baralho vem de uma semente fixa. */
function makeRound(hand: Card[], discards: Card[], change: (state: BatidinhaState) => void): BatidinhaState {
  const state = batidinha.setup(batidinha.configure(4, defaultSettings(batidinha)), seedFrom(42));
  const reserved = new Set([...hand, ...discards]);
  const rest = shuffle(buildDeck(RANKS, 2).filter((card) => !reserved.has(card)), seedFrom(7));
  state.hands = state.hands.map((_, seat) => sortCards(seat === 0 ? hand : rest.splice(-9), RANKS));
  state.stock = rest;
  state.discards = discards;
  state.turn = 0;
  state.dealer = 3;
  state.round = 3;
  state.phase = 'draw';
  change(state);
  return state;
}

const CLOSED: Card[] = ['4H', '5H', '6H', '8C', '9C', '10C', 'QS', 'QD', 'QC'];

export const batidinhaScenarios = [
  {
    title: 'Pronto para bater',
    about: 'Todos os jogos estão fechados. Bata descartando o 2♦ ou descarte outra carta para continuar.',
    create: () => Match.fromState(batidinha, makeRound([...CLOSED, '2D'], ['7S', 'KH'], (state) => {
      state.phase = 'discard';
    })),
  },
  {
    title: 'Na boa',
    about: 'Descarte o 2♦ e avise que falta uma carta para bater.',
    create: () => Match.fromState(batidinha, makeRound(['4H', '5H', '6H', '8C', '9C', '10C', 'QS', 'QD', '7D', '2D'], ['7S', 'KH'], (state) => {
      state.phase = 'discard';
    })),
  },
  {
    title: 'Furar a fila',
    about: 'Você avisou que está na boa, e o descarte de outro fecha a sua mão. Decida se bate.',
    create: () => Match.fromState(batidinha, makeRound(['4H', '5H', '6H', '8C', '9C', '10C', 'QS', 'QD', '7D'], ['KH', 'QC'], (state) => {
      state.ready[0] = true;
      state.claimants = [0];
      state.turn = 3;
      state.phase = 'claim';
    })),
  },
  {
    title: 'Pilha no fim',
    about: 'A pilha de compra acabou. Compre para embaralhar os descartes de volta.',
    create: () => Match.fromState(batidinha, makeRound(['4H', '5H', '9S', '8C', '9C', 'KD', 'QS', 'QD', '7D'], [], (state) => {
      state.discards = state.stock;
      state.stock = [];
    })),
  },
  {
    title: 'Última vida',
    about: 'Só você e mais um continuam, e ele tem uma vida. Bata para vencer a partida.',
    create: () => Match.fromState(batidinha, makeRound([...CLOSED, '2D'], ['7S', 'KH'], (state) => {
      state.stock.push(...state.hands[1]!, ...state.hands[3]!);
      state.hands[1] = [];
      state.hands[3] = [];
      state.lives = [2, 0, 1, 0];
      state.phase = 'discard';
    })),
  },
];
