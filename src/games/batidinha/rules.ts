import { buildDeck, RANKS, sortCards, type Card } from '../../core/cards';
import { packetSetting } from '../../core/deal';
import { drawSettings, drawsStarter, firstDealer } from '../../core/draw';
import { RuleError, type GameModule } from '../../core/match';
import { splitIntoMelds, type Meld } from '../../core/melds';
import { shuffle, type RngState } from '../../core/rng';
import { neighbor, type Direction, type Seat } from '../../core/table';

export interface BatidinhaConfig {
  seats: number;
  direction: Direction;
  /** Com 3 cartas só se compra do monte: o lixo não pode ser pego por ninguém. */
  handSize: number;
  /** Vidas de cada um no começo. Com 1, a partida é uma rodada só. */
  lives: number;
  /** Quem avisou que está "na boa" pode bater com o descarte de outro, fora da vez. */
  cutIn: boolean;
  /** Quantas cartas o carteador dá por vez (ver `core/deal.ts`). Só muda a animação. */
  packet: number;
  /** Sorteia quem começa a primeira rodada; sem isso, começa o lugar 2. */
  drawStarter: boolean;
}

const PACKET = 3;

export interface RoundResult {
  winner: Seat;
  melds: Meld[];
  /** A carta que sobrou; null se todas entraram nos jogos. */
  discard: Card | null;
  /** Bateu com o descarte de outro, fora da vez. */
  cutIn: boolean;
  /** Vidas que cada lugar perdeu. */
  losses: number[];
}

/** claim: alguém "na boa" decide se bate com o descarte, antes de o jogo seguir. */
export type Phase = 'draw' | 'discard' | 'claim' | 'roundOver' | 'gameOver';

export interface BatidinhaState {
  config: BatidinhaConfig;
  rng: RngState;
  phase: Phase;
  round: number;
  dealer: Seat;
  turn: Seat;
  /** A última carta é a de cima, no monte e no lixo. */
  stock: Card[];
  discards: Card[];
  hands: Card[][];
  /** Carta pega do lixo nesta vez: não pode voltar para lá. */
  taken: Card | null;
  ready: boolean[];
  claimants: Seat[];
  lives: number[];
  last: RoundResult | null;
  winner: Seat | null;
}

export type BatidinhaAction =
  | { type: 'draw'; from: 'stock' | 'discard' }
  /** `ready` avisa a mesa que, com esse descarte, falta uma carta para bater. */
  | { type: 'discard'; card: Card; ready?: boolean }
  | { type: 'ready' }
  | { type: 'knock' }
  | { type: 'pass' }
  | { type: 'nextRound' };

export type BatidinhaEvent =
  | { type: 'roundStarted'; dealer: Seat }
  | { type: 'stockRefilled' }
  /** `card` é null para quem não pode vê-la. */
  | { type: 'drew'; seat: Seat; from: 'stock' | 'discard'; card: Card | null }
  | { type: 'discarded'; seat: Seat; card: Card }
  | { type: 'ready'; seat: Seat }
  | { type: 'knocked'; result: RoundResult }
  | { type: 'gameEnded'; winner: Seat };

export interface BatidinhaView {
  seat: Seat;
  phase: Phase;
  round: number;
  direction: Direction;
  handSize: number;
  packet: number;
  startLives: number;
  dealer: Seat;
  /** Quem precisa agir agora. */
  turn: Seat;
  stockCount: number;
  /** As últimas do lixo, a de cima por último. */
  discards: Card[];
  hand: Card[];
  handCounts: number[];
  lives: number[];
  ready: boolean[];
  taken: Card | null;
  canTakeDiscard: boolean;
  canKnock: boolean;
  canCallReady: boolean;
  /** Descartes que deixam a mão a uma carta de bater. */
  readyDiscards: Card[];
  last: RoundResult | null;
  winner: Seat | null;
}

const VISIBLE_DISCARDS = 3;
const drop = (cards: readonly Card[], card: Card) => cards.filter((other) => other !== card);

/** Todas as cartas em jogos ou, senão, todas menos uma. `using` precisa entrar em um jogo. */
export function winningHand(
  cards: readonly Card[],
  using: Card | null = null,
): Pick<RoundResult, 'melds' | 'discard'> | null {
  const full = splitIntoMelds(cards);
  if (full) return { melds: full, discard: null };
  for (const discard of [...cards].reverse()) {
    if (discard === using) continue;
    const melds = splitIntoMelds(drop(cards, discard));
    if (melds) return { melds, discard };
  }
  return null;
}

/** "Na boa": falta uma carta para bater. */
export function isReady(hand: readonly Card[]): boolean {
  return hand.some((card) => splitIntoMelds(drop(hand, card), 1) !== null);
}

function nextAlive(state: BatidinhaState, seat: Seat): Seat {
  const { seats, direction } = state.config;
  let next = neighbor(seat, seats, direction);
  while (state.lives[next] === 0) next = neighbor(next, seats, direction);
  return next;
}

const canCutIn = ({ cutIn, handSize }: BatidinhaConfig) => cutIn && handSize > 3;

function startRound(state: BatidinhaState): BatidinhaEvent[] {
  const { handSize } = state.config;
  state.stock = shuffle(buildDeck(RANKS, 2), state.rng);
  state.hands = state.lives.map((lives) =>
    lives > 0 ? sortCards(state.stock.splice(-handSize), RANKS) : [],
  );
  state.discards = [];
  state.taken = null;
  state.ready = state.lives.map(() => false);
  state.claimants = [];
  state.turn = nextAlive(state, state.dealer);
  state.phase = 'draw';
  return [{ type: 'roundStarted', dealer: state.dealer }];
}

function requireTurn(state: BatidinhaState, seat: Seat, phase: Phase, message: string): void {
  if (state.phase !== phase) throw new RuleError(message);
  const actor = phase === 'claim' ? state.claimants[0] : state.turn;
  if (actor !== seat) throw new RuleError('Não é a sua vez');
}

function draw(state: BatidinhaState, seat: Seat, from: unknown): BatidinhaEvent[] {
  requireTurn(state, seat, 'draw', 'Não é hora de comprar');
  const events: BatidinhaEvent[] = [];
  let card: Card;
  if (from === 'discard') {
    if (state.config.handSize === 3) throw new RuleError('Com 3 cartas, compre apenas da pilha de compra');
    const top = state.discards.pop();
    if (!top) throw new RuleError('A pilha de descarte está vazia');
    card = state.taken = top;
  } else if (from === 'stock') {
    if (state.stock.length === 0) {
      // Só a carta de cima do lixo continua na mesa.
      state.stock = shuffle(state.discards.splice(0, state.discards.length - 1), state.rng);
      events.push({ type: 'stockRefilled' });
    }
    card = state.stock.pop()!;
  } else throw new RuleError('Compra inválida');
  state.hands[seat]!.push(card);
  state.phase = 'discard';
  return [...events, { type: 'drew', seat, from, card }];
}

function discard(state: BatidinhaState, seat: Seat, card: unknown, callReady: boolean): BatidinhaEvent[] {
  requireTurn(state, seat, 'discard', 'Não é hora de descartar');
  const hand = state.hands[seat]!;
  const played = hand.find((other) => other === card);
  if (!played) throw new RuleError('Você não tem essa carta');
  if (played === state.taken) throw new RuleError('Você não pode descartar nesta vez a carta que acabou de pegar');
  state.hands[seat] = drop(hand, played);
  state.discards.push(played);
  state.taken = null;

  const events: BatidinhaEvent[] = [{ type: 'discarded', seat, card: played }];
  if (callReady && !state.ready[seat]) events.push(...sayReady(state, seat));
  // Quem desmontou o jogo deixa de estar na boa.
  else if (state.ready[seat]) state.ready[seat] = isReady(state.hands[seat]!);

  state.turn = nextAlive(state, seat);
  if (canCutIn(state.config)) {
    for (let other = state.turn; other !== seat; other = nextAlive(state, other)) {
      if (state.ready[other] && winningHand([...state.hands[other]!, played], played)) {
        state.claimants.push(other);
      }
    }
  }
  state.phase = state.claimants.length > 0 ? 'claim' : 'draw';
  return events;
}

function sayReady(state: BatidinhaState, seat: Seat): BatidinhaEvent[] {
  if (!canCutIn(state.config)) throw new RuleError('Nesta mesa não se fura a fila');
  if (state.ready[seat]) throw new RuleError('Você já avisou');
  const hand = state.hands[seat]!;
  if (hand.length !== state.config.handSize) throw new RuleError('Descarte antes de avisar');
  if (!isReady(hand)) throw new RuleError('Ainda falta mais de uma carta para você bater');
  state.ready[seat] = true;
  return [{ type: 'ready', seat }];
}

function knock(state: BatidinhaState, seat: Seat): BatidinhaEvent[] {
  const claiming = state.phase === 'claim';
  requireTurn(state, seat, claiming ? 'claim' : 'discard', 'Não é hora de bater');
  const claimed = claiming ? state.discards.pop()! : null;
  const cards = claimed ? [...state.hands[seat]!, claimed] : state.hands[seat]!;
  const won = winningHand(cards, claimed);
  if (!won) throw new RuleError('Suas cartas ainda não fecham todos os jogos');

  const cost = won.discard ? 1 : 2;
  const losses = state.lives.map((lives, other) => (other === seat ? 0 : Math.min(lives, cost)));
  const result: RoundResult = { winner: seat, ...won, cutIn: claiming, losses };
  if (won.discard) state.discards.push(won.discard);
  state.hands[seat] = [];
  state.lives = state.lives.map((lives, other) => lives - losses[other]!);
  state.claimants = [];
  state.turn = seat;
  state.last = result;
  state.phase = 'roundOver';
  const events: BatidinhaEvent[] = [{ type: 'knocked', result }];
  if (state.lives.filter((lives) => lives > 0).length === 1) {
    state.phase = 'gameOver';
    state.winner = seat;
    events.push({ type: 'gameEnded', winner: seat });
  }
  return events;
}

function pass(state: BatidinhaState, seat: Seat): BatidinhaEvent[] {
  requireTurn(state, seat, 'claim', 'Não há descarte para pegar');
  state.claimants.shift();
  if (state.claimants.length === 0) state.phase = 'draw';
  return [];
}

export const batidinha: GameModule<BatidinhaConfig, BatidinhaState, BatidinhaEvent, BatidinhaView> = {
  id: 'batidinha',
  name: 'Batidinha',
  seatOptions: [2, 3, 4],
  partners: false,
  settings: [
    {
      id: 'handSize',
      label: 'Cartas na mão',
      default: 9,
      choices: [9, 6, 3].map((value) => ({ value, label: `${value} cartas` })),
    },
    {
      id: 'lives',
      label: 'Vidas',
      default: 7,
      choices: [
        { value: 7, label: '7 vidas' },
        { value: 10, label: '10 vidas' },
        { value: 1, label: 'Uma rodada' },
      ],
    },
    {
      id: 'cutIn',
      label: 'Furar a fila (não vale com 3 cartas)',
      default: 1,
      choices: [
        { value: 1, label: 'Pode furar' },
        { value: 0, label: 'Não pode' },
      ],
    },
    packetSetting(PACKET),
    ...drawSettings(false),
  ],
  configure: (seats, { handSize, lives, cutIn, packet, ...rest }) => ({
    seats,
    direction: 'ccw',
    handSize: handSize!,
    lives: lives!,
    cutIn: cutIn === 1,
    packet: packet!,
    drawStarter: drawsStarter(rest),
  }),

  setup(config, rng) {
    const state: BatidinhaState = {
      config,
      rng,
      phase: 'draw',
      round: 1,
      dealer: firstDealer(rng, config.seats, config.drawStarter),
      turn: 0,
      stock: [],
      discards: [],
      hands: [],
      taken: null,
      ready: [],
      claimants: [],
      lives: Array.from({ length: config.seats }, () => config.lives),
      last: null,
      winner: null,
    };
    startRound(state);
    return state;
  },

  seatCount: (state) => state.config.seats,
  isOver: (state) => state.phase === 'gameOver',

  apply(draft, seat, action) {
    const { type, from, card, ready } = (action ?? {}) as Record<string, unknown>;
    switch (type) {
      case 'draw':
        return draw(draft, seat, from);
      case 'discard':
        return discard(draft, seat, card, ready === true);
      case 'ready':
        if (draft.phase === 'roundOver' || draft.phase === 'gameOver') {
          throw new RuleError('A rodada já terminou');
        }
        return sayReady(draft, seat);
      case 'knock':
        return knock(draft, seat);
      case 'pass':
        return pass(draft, seat);
      case 'nextRound':
        if (draft.phase !== 'roundOver') throw new RuleError('A rodada ainda não terminou');
        draft.dealer = nextAlive(draft, draft.dealer);
        draft.round += 1;
        return startRound(draft);
      default:
        throw new RuleError('Ação desconhecida');
    }
  },

  viewFor(state, seat) {
    const { config, phase } = state;
    const hand = state.hands[seat]!;
    const turn = phase === 'claim' ? state.claimants[0]! : state.turn;
    const playing = phase !== 'roundOver' && phase !== 'gameOver';
    const discarding = phase === 'discard' && turn === seat;
    const mayCall = playing && canCutIn(config) && !state.ready[seat];
    return {
      seat,
      phase,
      round: state.round,
      direction: config.direction,
      handSize: config.handSize,
      // Partidas salvas antes desta regra não a têm.
      packet: config.packet ?? PACKET,
      startLives: config.lives,
      dealer: state.dealer,
      turn,
      stockCount: state.stock.length,
      discards: state.discards.slice(-VISIBLE_DISCARDS),
      hand,
      handCounts: state.hands.map((cards) => cards.length),
      lives: state.lives,
      ready: state.ready,
      taken: discarding ? state.taken : null,
      canTakeDiscard:
        phase === 'draw' && turn === seat && config.handSize > 3 && state.discards.length > 0,
      canKnock:
        turn === seat && (phase === 'claim' || (phase === 'discard' && winningHand(hand) !== null)),
      canCallReady: mayCall && hand.length === config.handSize && isReady(hand),
      readyDiscards:
        mayCall && discarding
          ? hand.filter((card) => card !== state.taken && isReady(drop(hand, card)))
          : [],
      last: state.last,
      winner: state.winner,
    };
  },

  eventFor(event, seat) {
    const hidden = event.type === 'drew' && event.from === 'stock' && event.seat !== seat;
    return hidden ? { ...event, card: null } : event;
  },
};
