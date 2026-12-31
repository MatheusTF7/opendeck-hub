import { buildDeck, sortCards, type Card } from '../../core/cards';
import { Match } from '../../core/match';
import { seedFrom, shuffle } from '../../core/rng';
import { neighbor } from '../../core/table';
import { configFor, teamOf, thirdsOf, tressete, type TresseteState } from './rules';

/** Monta uma mão em andamento: as cartas que faltam já saíram em vazas, divididas entre as duplas. */
function makeHand(hand: Card[], trick: Card[], score: [number, number]): TresseteState {
  const config = configFor(4);
  const state = tressete.setup(config, seedFrom(42));
  const seats = 4;
  const rest = shuffle(buildDeck(config.ranks).filter((card) => !hand.includes(card) && !trick.includes(card)), seedFrom(7));
  // Quem já jogou nesta vaza vem antes do lugar 0 e tem uma carta a menos.
  let seat = seats - trick.length;
  state.trick = trick.map((card, i) => ({ seat: (seat + i) % seats, card }));
  state.hands = [sortCards(hand, config.ranks)];
  for (seat = 1; seat < seats; seat++) {
    const played = state.trick.some((play) => play.seat === seat);
    state.hands[seat] = sortCards(rest.splice(0, hand.length - (played ? 1 : 0)), config.ranks);
  }
  while (rest.length > 0) {
    const team = teamOf(state.tricksWon[0] + state.tricksWon[1]);
    state.thirds[team] += rest.splice(0, seats).reduce((sum, card) => sum + thirdsOf(card), 0);
    state.tricksWon[team] += 1;
  }
  state.deck = [];
  state.phase = 'play';
  state.turn = 0;
  state.dealer = neighbor(0, seats, 'cw');
  state.handNumber = 3;
  state.score = score;
  return state;
}

/** A última carta de cada um; o 3♠ do lugar 0 leva a vaza. */
const lastTrick = (score: [number, number]) => makeHand(['3S'], ['5S', '6S', 'KS'], score);

export const tresseteScenarios = [
  {
    title: 'Siga o naipe',
    about: 'Três cartas na mesa e a vez é sua. Só as de espadas podem ser jogadas; tente arrastar outra.',
    create: () => Match.fromState(tressete, makeHand(['2S', '7S', 'AH', 'KH', '4C', '3D'], ['5S', 'AS', 'KS'], [8, 11])),
  },
  {
    title: 'Fim da mão',
    about: 'A última vaza, que vale um ponto a mais. Jogue o 3♠ e confira o resultado da mão.',
    create: () => Match.fromState(tressete, lastTrick([4, 6])),
  },
  {
    title: 'Vaza da partida',
    about: 'Sua dupla está perto dos 21 pontos. Jogue o 3♠ para terminar a partida.',
    create: () => Match.fromState(tressete, lastTrick([20, 5])),
  },
];
