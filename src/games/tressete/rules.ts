import { buildDeck, rankOf, sortCards, type Card, type Rank } from '../../core/cards';
import { packetSetting, packetsOf } from '../../core/deal';
import { drawSettings, drawsStarter, firstDealer } from '../../core/draw';
import { RuleError, type GameModule } from '../../core/match';
import { cut, shuffle, type RngState } from '../../core/rng';
import {
  followSuit,
  neighbor,
  trickWinner,
  type Direction,
  type PlayedCard,
  type Seat,
} from '../../core/table';

/** Em mesa de 4, duplas: lugares 0 e 2 contra 1 e 3. Em mesa de 2, cada um por si. */
export type Team = 0 | 1;
export const teamOf = (seat: Seat) => (seat % 2) as Team;

export interface TresseteConfig {
  seats: number;
  direction: Direction;
  /** Pontos para vencer a partida. */
  target: number;
  /** Da mais forte à mais fraca. Também define quais cartas compõem o baralho. */
  ranks: Rank[];
  /** Quantas cartas cada um recebe por rodada de distribuição. */
  dealPackets: number[];
  /** Sorteia quem começa a primeira rodada; sem isso, começa o lugar 2. */
  drawStarter: boolean;
}

export const defaultConfig: Omit<TresseteConfig, 'seats' | 'dealPackets'> = {
  direction: 'ccw',
  target: 21,
  ranks: ['3', '2', 'A', 'K', 'J', 'Q', '7', '6', '5', '4'],
  drawStarter: false,
};

const PACKET = 5;

/** Todas as cartas são distribuídas: 10 para cada um em mesa de 4, 20 em mesa de 2. */
export function configFor(seats: number, packet = PACKET): TresseteConfig {
  const handSize = buildDeck(defaultConfig.ranks).length / seats;
  return { ...defaultConfig, seats, dealPackets: packetsOf(handSize, packet) };
}

/** Pontuação em terços de ponto, para nunca usar frações. */
export function thirdsOf(card: Card): number {
  const rank = rankOf(card);
  if (rank === 'A') return 3;
  return ['3', '2', 'K', 'J', 'Q'].includes(rank) ? 1 : 0;
}
const LAST_TRICK_THIRDS = 3;

export interface HandResult {
  points: [number, number];
  /** Terços que sobraram e foram descartados. */
  leftover: [number, number];
  lastTrickTeam: Team;
}

/** cut: aguardando o corte; play: jogando; handOver: mão encerrada; gameOver: fim. */
export type Phase = 'cut' | 'play' | 'handOver' | 'gameOver';

export interface TresseteState {
  config: TresseteConfig;
  rng: RngState;
  phase: Phase;
  handNumber: number;
  dealer: Seat;
  turn: Seat;
  deck: Card[];
  hands: Card[][];
  trick: PlayedCard[];
  thirds: [number, number];
  tricksWon: [number, number];
  score: [number, number];
  lastHand: HandResult | null;
  winner: Team | null;
}

export type TresseteAction =
  | { type: 'cut'; position: number }
  | { type: 'play'; card: Card }
  | { type: 'nextHand' };

export type TresseteEvent =
  | { type: 'deckShuffled'; dealer: Seat }
  | { type: 'deckCut'; seat: Seat; position: number }
  /** `cards` é null para quem não pode vê-las. */
  | { type: 'cardsDealt'; seat: Seat; count: number; cards: Card[] | null }
  | { type: 'cardPlayed'; seat: Seat; card: Card }
  | { type: 'trickWon'; seat: Seat; cards: PlayedCard[] }
  | { type: 'handEnded'; result: HandResult; score: [number, number] }
  | { type: 'gameEnded'; winner: Team };

export interface TresseteView {
  seat: Seat;
  phase: Phase;
  handNumber: number;
  direction: Direction;
  target: number;
  dealer: Seat;
  turn: Seat;
  deckCount: number;
  hand: Card[];
  playable: Card[];
  handCounts: number[];
  trick: PlayedCard[];
  tricksWon: [number, number];
  score: [number, number];
  lastHand: HandResult | null;
  winner: Team | null;
}

function startHand(state: TresseteState): void {
  const seats = state.hands.length;
  state.phase = 'cut';
  state.deck = shuffle(buildDeck(state.config.ranks), state.rng);
  state.hands = Array.from({ length: seats }, () => []);
  state.trick = [];
  state.thirds = [0, 0];
  state.tricksWon = [0, 0];
  // Quem joga antes do carteador corta; quem joga depois dele sai.
  const opposite = state.config.direction === 'ccw' ? 'cw' : 'ccw';
  state.turn = neighbor(state.dealer, seats, opposite);
}

function applyCut(state: TresseteState, seat: Seat, position: unknown): TresseteEvent[] {
  if (state.phase !== 'cut') throw new RuleError('Não é hora de cortar');
  if (state.turn !== seat) throw new RuleError('Não é a sua vez de cortar');
  if (
    typeof position !== 'number' ||
    !Number.isInteger(position) ||
    position < 1 ||
    position >= state.deck.length
  ) {
    throw new RuleError('Corte inválido');
  }

  const { direction, dealPackets } = state.config;
  const seats = state.hands.length;
  const events: TresseteEvent[] = [{ type: 'deckCut', seat, position }];
  const deck = cut(state.deck, position);
  const first = neighbor(state.dealer, seats, direction);
  for (const count of dealPackets) {
    let target = first;
    for (let i = 0; i < seats; i++) {
      const cards = deck.splice(0, count);
      state.hands[target]!.push(...cards);
      events.push({ type: 'cardsDealt', seat: target, count, cards });
      target = neighbor(target, seats, direction);
    }
  }
  state.deck = deck;
  state.turn = first;
  state.phase = 'play';
  return events;
}

function applyPlay(state: TresseteState, seat: Seat, card: unknown): TresseteEvent[] {
  if (state.phase !== 'play') throw new RuleError('Não é hora de jogar');
  if (state.turn !== seat) throw new RuleError('Não é a sua vez');
  const hand = state.hands[seat]!;
  const index = hand.indexOf(card as Card);
  const played = hand[index];
  if (!played) throw new RuleError('Você não tem essa carta');
  if (!followSuit(hand, state.trick).includes(played)) {
    throw new RuleError('Você precisa seguir o naipe');
  }

  hand.splice(index, 1);
  state.trick.push({ seat, card: played });
  const events: TresseteEvent[] = [{ type: 'cardPlayed', seat, card: played }];
  if (state.trick.length < state.hands.length) {
    state.turn = neighbor(seat, state.hands.length, state.config.direction);
    return events;
  }

  const winner = trickWinner(state.trick, state.config.ranks);
  const team = teamOf(winner);
  events.push({ type: 'trickWon', seat: winner, cards: state.trick });
  state.thirds[team] += state.trick.reduce((sum, play) => sum + thirdsOf(play.card), 0);
  state.tricksWon[team] += 1;
  state.trick = [];
  state.turn = winner;
  if (state.hands.every((cards) => cards.length === 0)) events.push(...endHand(state, team));
  return events;
}

function endHand(state: TresseteState, lastTrickTeam: Team): TresseteEvent[] {
  state.thirds[lastTrickTeam] += LAST_TRICK_THIRDS;
  const [a, b] = state.thirds;
  const result: HandResult = {
    points: [Math.floor(a / 3), Math.floor(b / 3)],
    leftover: [a % 3, b % 3],
    lastTrickTeam,
  };
  state.score[0] += result.points[0];
  state.score[1] += result.points[1];
  state.lastHand = result;
  state.phase = 'handOver';
  const events: TresseteEvent[] = [{ type: 'handEnded', result, score: [...state.score] }];

  // Se as duas duplas chegarem ao alvo, vence a maior; empate leva a mais uma mão.
  const [x, y] = state.score;
  if (Math.max(x, y) >= state.config.target && x !== y) {
    state.phase = 'gameOver';
    state.winner = x > y ? 0 : 1;
    events.push({ type: 'gameEnded', winner: state.winner });
  }
  return events;
}

function applyNextHand(state: TresseteState): TresseteEvent[] {
  if (state.phase !== 'handOver') throw new RuleError('A mão ainda não terminou');
  state.dealer = neighbor(state.dealer, state.hands.length, state.config.direction);
  state.handNumber += 1;
  startHand(state);
  return [{ type: 'deckShuffled', dealer: state.dealer }];
}

export const tressete: GameModule<TresseteConfig, TresseteState, TresseteEvent, TresseteView> = {
  id: 'tressete',
  name: 'Tressete',
  seatOptions: [2, 4],
  partners: true,
  settings: [
    { id: 'target', label: 'Pontos para vencer', default: defaultConfig.target, min: 1, max: 99 },
    packetSetting(PACKET),
    ...drawSettings(true),
  ],
  configure: (seats, { target, packet, ...rest }) => ({
    ...configFor(seats, packet),
    target: target!,
    drawStarter: drawsStarter(rest),
  }),

  setup(config, rng) {
    const state: TresseteState = {
      config,
      rng,
      phase: 'cut',
      handNumber: 1,
      dealer: firstDealer(rng, config.seats, config.drawStarter),
      turn: 0,
      deck: [],
      hands: Array.from({ length: config.seats }, () => []),
      trick: [],
      thirds: [0, 0],
      tricksWon: [0, 0],
      score: [0, 0],
      lastHand: null,
      winner: null,
    };
    startHand(state);
    return state;
  },

  seatCount: (state) => state.hands.length,
  isOver: (state) => state.phase === 'gameOver',

  apply(draft, seat, action) {
    const { type, position, card } = (action ?? {}) as Record<string, unknown>;
    switch (type) {
      case 'cut':
        return applyCut(draft, seat, position);
      case 'play':
        return applyPlay(draft, seat, card);
      case 'nextHand':
        return applyNextHand(draft);
      default:
        throw new RuleError('Ação desconhecida');
    }
  },

  viewFor(state, seat) {
    const hand = sortCards(state.hands[seat]!, state.config.ranks);
    const canPlay = state.phase === 'play' && state.turn === seat;
    return {
      seat,
      phase: state.phase,
      handNumber: state.handNumber,
      direction: state.config.direction,
      target: state.config.target,
      dealer: state.dealer,
      turn: state.turn,
      deckCount: state.deck.length,
      hand,
      playable: canPlay ? followSuit(hand, state.trick) : [],
      handCounts: state.hands.map((cards) => cards.length),
      trick: state.trick,
      tricksWon: state.tricksWon,
      score: state.score,
      lastHand: state.lastHand,
      winner: state.winner,
    };
  },

  eventFor(event, seat) {
    return event.type === 'cardsDealt' && event.seat !== seat ? { ...event, cards: null } : event;
  },
};
