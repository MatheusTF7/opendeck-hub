import { buildDeck, RANKS, sortCards, type Card } from '../../core/cards';
import { layMeld } from '../../core/laidMelds';
import { Match } from '../../core/match';
import { seedFrom, shuffle } from '../../core/rng';
import { buraco, defaultConfig, GO_OUT, meldRules, teamOf, type BuracoState } from './rules';

interface TableSetup {
  seats: number;
  hand: Card[];
  pile: Card[];
  melds?: Card[][][];
  otherHandSize?: number;
  closedPile?: boolean;
  goOut?: number;
}

/** Reserva as cartas do cenário e distribui o restante do baralho com uma semente fixa. */
function makeTable({
  seats, hand, pile, melds, otherHandSize = 6, closedPile = false, goOut = GO_OUT.free,
}: TableSetup): BuracoState {
  const config = { ...defaultConfig, seats, closedPile, goOut };
  const state = buraco.setup(config, seedFrom(42));
  const reserved = new Set([...hand, ...pile, ...(melds?.flat(2) ?? [])]);
  const stock = shuffle(buildDeck(RANKS, 2, config.jokers).filter((card) => !reserved.has(card)), state.rng);
  state.hands = [
    sortCards(hand, RANKS),
    ...state.hands.slice(1).map(() => sortCards(stock.splice(-otherHandSize), RANKS)),
  ];
  state.stock = stock;
  state.pile = pile;
  state.phase = 'play';
  state.round = 2;
  state.turn = 0;
  if (melds) {
    state.melds = melds.map((team) => team.map((cards) => {
      const meld = layMeld(cards, meldRules(config));
      if (!meld) throw new Error(`Jogo inválido no cenário de Buraco: ${cards.join(' ')}`);
      return meld;
    }));
    state.laid = state.hands.map((_, seat) => state.melds[teamOf(seat, seats)]!.length > 0);
    state.fresh = !state.laid[0];
  }
  return state;
}

export const buracoScenarios = [
  {
    title: 'Emburricados',
    about: 'As duas duplas precisam de 100 pontos para abrir. Teste baixar, levantar e desistir da saída.',
    create() {
      const state = makeTable({
        seats: 4,
        hand: ['3S', '4S', '5S', '8H', '9H', '10H', 'JH', 'QH', 'KH', 'AH', '7C', '8C', '9C', 'QD'],
        pile: ['JD', '6D', '8S'],
      });
      state.score = [650, 620];
      state.buried = [true, true];
      return Match.fromState(buraco, state);
    },
  },
  {
    title: 'Mesa cheia',
    about: 'Três jogadores, jogos longos, trincas e canastras para conferir a organização da mesa.',
    create() {
      return Match.fromState(buraco, makeTable({
        seats: 3,
        otherHandSize: 4,
        hand: ['JH', "QH'", "KH'", "AH'", "10S'", "JS'", "9H'", "10H'", "JD'", "10D'", "2D'", "KC'", "KD'"],
        pile: ["8D'", "JC'", "5C'", "KS'", "9D'", "5D'", "3C'", "QC'", "8C'"],
        melds: [
          [
            ['AS', '2S', '3S', '4S', '5S', '6S', '7S', '8S', '9S', '10S', 'JS', 'QS', 'KS', "AS'"],
            ['5H', '6H', '7H', '8H', '9H', '10H', '2C'],
            ['3C', '4C', '5C'],
            ['KH', 'KC', 'KD'],
            ['4D', '5D', '6D'],
          ],
          [
            ["3S'", "4S'", "5S'", "6S'", "7S'", "8S'", "9S'"],
            ['7D', '8D', '9D', '10D', 'JD', 'QD'],
            ['3H', '3D', "3D'"],
            ['10C', 'JC', 'QC'],
          ],
          [
            ['AH', '2H', "3H'", '4H', "5H'", "6H'", "7H'"],
            ['6C', '7C', '8C', '9C', '2D'],
            ["4H'", "4C'", "4D'"],
            ["QS'", 'QH', "QD'"],
            ['AD', 'AC', "AC'"],
          ],
        ],
      }));
    },
  },
  {
    title: 'Descarte fechado',
    about: 'Use o 6♠ do topo com 4♠ e 5♠ da mão ou encaixe a carta na sequência já baixada.',
    create() {
      const state = makeTable({
        seats: 2,
        closedPile: true,
        hand: ['4S', '5S', '8H', '9H', '10H', 'JD', 'QH', 'KH'],
        pile: ['7C', '9D', 'KC', '6S'],
        melds: [[["3S'", "4S'", "5S'"]], []],
      });
      state.phase = 'draw';
      return Match.fromState(buraco, state);
    },
  },
  {
    title: 'Fim de rodada',
    about: 'Abra direto no resultado para conferir a pontuação, analisar a mesa e avançar a rodada.',
    create() {
      const state = readyToGoOut();
      buraco.apply(state, 0, { type: 'discard', card: 'QD' });
      return Match.fromState(buraco, state);
    },
  },
  {
    title: 'De fino',
    about: 'Comece com uma carta. Descarte a dama de ouros para bater e avance para a rodada 3.',
    create: () => Match.fromState(buraco, readyToGoOut()),
  },
];

function readyToGoOut(): BuracoState {
  return makeTable({
    seats: 2,
    goOut: GO_OUT.clean,
    hand: ['QD'],
    pile: ['JS', 'KH', 'JD', '3D'],
    melds: [[['4H', '5H', '6H', '7H', '8H', '9H', '10H']], [['6C', '7C', '8C', '9C']]],
  });
}
