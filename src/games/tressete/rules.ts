import { buildDeck, rankOf, suitOf, SUITS, type Card, type Rank } from '../../core/cards';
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

const SEATS = 4;

/** Duplas: lugares 0 e 2 contra 1 e 3. */
export type Team = 0 | 1;
export const teamOf = (seat: Seat) => (seat % 2) as Team;

export interface TresseteConfig {
  direction: Direction;
  /** Pontos para vencer a partida. */
  target: number;
  /** Da mais forte à mais fraca. Também define quais cartas compõem o baralho. */
  ranks: Rank[];
  /** Quantas cartas cada um recebe por rodada de distribuição. */
  dealPackets: number[];
}

export const defaultConfig: TresseteConfig = {
  direction: 'ccw',
  target: 21,
  ranks: ['3', '2', 'A', 'K', 'J', 'Q', '7', '6', '5', '4'],
  dealPackets: [5, 5],
};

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
  state.phase = 'cut';
  state.deck = shuffle(buildDeck(state.config.ranks), state.rng);
  state.hands = Array.from({ length: SEATS }, () => []);
  state.trick = [];
  state.thirds = [0, 0];
  state.tricksWon = [0, 0];
  // Quem joga antes do carteador corta; quem joga depois dele sai.
  const opposite = state.config.direction === 'ccw' ? 'cw' : 'ccw';
  state.turn = neighbor(state.dealer, SEATS, opposite);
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
  const events: TresseteEvent[] = [{ type: 'deckCut', seat, position }];
  const deck = cut(state.deck, position);
  const first = neighbor(state.dealer, SEATS, direction);
  for (const count of dealPackets) {
    let target = first;
    for (let i = 0; i < SEATS; i++) {
      const cards = deck.splice(0, count);
      state.hands[target]!.push(...cards);
      events.push({ type: 'cardsDealt', seat: target, count, cards });
      target = neighbor(target, SEATS, direction);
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
  if (state.trick.length < SEATS) {
    state.turn = neighbor(seat, SEATS, state.config.direction);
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
  state.dealer = neighbor(state.dealer, SEATS, state.config.direction);
  state.handNumber += 1;
  startHand(state);
  return [{ type: 'deckShuffled', dealer: state.dealer }];
}

function sortHand(hand: readonly Card[], ranks: readonly Rank[]): Card[] {
  return [...hand].sort(
    (a, b) =>
      SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)) ||
      ranks.indexOf(rankOf(a)) - ranks.indexOf(rankOf(b)),
  );
}

export const tressete: GameModule<TresseteConfig, TresseteState, TresseteEvent, TresseteView> = {
  id: 'tressete',
  name: 'Tressete',
  seatOptions: [SEATS],
  partners: true,
  defaultTarget: defaultConfig.target,
  configure: ({ target }) => ({ ...defaultConfig, target }),

  setup(config, rng) {
    const state: TresseteState = {
      config,
      rng,
      phase: 'cut',
      handNumber: 1,
      dealer: 0,
      turn: 0,
      deck: [],
      hands: [],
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

  seatCount: () => SEATS,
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
    const hand = sortHand(state.hands[seat]!, state.config.ranks);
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
