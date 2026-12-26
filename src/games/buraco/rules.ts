import { buildDeck, isJoker, RANKS, rankOf, sortCards, type Card } from '../../core/cards';
import { layMeld, type LaidMeld, type MeldRules } from '../../core/laidMelds';
import { RuleError, type GameModule } from '../../core/match';
import { shuffle, type RngState } from '../../core/rng';
import { neighbor, type Direction, type Seat } from '../../core/table';

export type Team = 0 | 1;

export interface BuracoConfig {
  seats: number;
  direction: Direction;
  handSize: number;
  mortoSize: number;
  target: number;
  /** Fechado: para pegar o lixo, é preciso usar a carta de cima na hora. */
  closedPile: boolean;
  /** Aceita trincas, além de sequências. */
  sets: boolean;
  /** Coringas impressos, além dos 2. */
  jokers: boolean;
  /** Para bater é preciso ter uma canastra limpa; senão, basta qualquer canastra. */
  cleanToGoOut: boolean;
  canastaSize: number;
  bonus: {
    clean: number;
    dirty: number;
    /** Limpa do ás ao rei (ou do 2 ao ás), com 13 cartas. */
    royal: number;
    /** Limpa de ás a ás, com 14 cartas. */
    aceToAce: number;
    goingOut: number;
    /** Desconto de quem não pegou o morto. */
    noMorto: number;
  };
}

export const defaultConfig: Omit<BuracoConfig, 'seats'> = {
  direction: 'ccw',
  handSize: 11,
  mortoSize: 11,
  target: 3000,
  closedPile: false,
  sets: false,
  jokers: false,
  cleanToGoOut: true,
  canastaSize: 7,
  bonus: { clean: 200, dirty: 100, royal: 500, aceToAce: 1000, goingOut: 100, noMorto: 100 },
};

/** Pontos de uma dupla (ou de um jogador, em mesa de 2) na rodada. */
export interface TeamResult {
  cards: number;
  canastas: number;
  goingOut: number;
  /** Negativos: o que sobrou na mão e o morto que não foi pego. */
  hand: number;
  morto: number;
  total: number;
}

export interface RoundResult {
  /** Quem bateu; null se as cartas acabaram antes. */
  winner: Seat | null;
  teams: [TeamResult, TeamResult];
}

export type Phase = 'draw' | 'play' | 'roundOver' | 'gameOver';

export interface BuracoState {
  config: BuracoConfig;
  rng: RngState;
  phase: Phase;
  round: number;
  dealer: Seat;
  turn: Seat;
  /** A última carta é a de cima, no monte e no lixo. */
  stock: Card[];
  pile: Card[];
  /** Os que ainda não foram pegos. */
  mortos: Card[][];
  hands: Card[][];
  melds: [LaidMeld[], LaidMeld[]];
  tookMorto: [boolean, boolean];
  /** A única carta do lixo, pega nesta vez: não pode voltar para lá. */
  taken: Card | null;
  score: [number, number];
  last: RoundResult | null;
  winner: Team | null;
}

export type BuracoAction =
  | { type: 'draw' }
  /** Com o lixo fechado, `cards` e a carta de cima formam um jogo novo ou entram no jogo `meld`. */
  | { type: 'take'; cards?: Card[]; meld?: number }
  /** Baixa um jogo novo ou, com `meld`, acrescenta a um da própria dupla. */
  | { type: 'meld'; cards: Card[]; meld?: number }
  | { type: 'discard'; card: Card }
  | { type: 'nextRound' };

export type BuracoEvent =
  | { type: 'roundStarted'; dealer: Seat }
  /** `card` é null para quem não pode vê-la. */
  | { type: 'drew'; seat: Seat; card: Card | null }
  | { type: 'tookPile'; seat: Seat; cards: Card[] }
  | { type: 'melded'; seat: Seat; meld: number; cards: Card[]; canasta: boolean }
  | { type: 'discarded'; seat: Seat; card: Card }
  | { type: 'tookMorto'; seat: Seat }
  | { type: 'mortoToStock' }
  | { type: 'roundEnded'; result: RoundResult }
  | { type: 'gameEnded'; winner: Team };

export interface BuracoView {
  seat: Seat;
  phase: Phase;
  round: number;
  target: number;
  direction: Direction;
  closedPile: boolean;
  sets: boolean;
  canastaSize: number;
  dealer: Seat;
  turn: Seat;
  stockCount: number;
  /** Quantas cartas tem cada morto que ainda está na mesa. */
  mortos: number[];
  /** Todas, com o lixo aberto; só as de cima, com ele fechado. A última é a de cima. */
  pile: Card[];
  pileCount: number;
  hand: Card[];
  handCounts: number[];
  melds: [LaidMeld[], LaidMeld[]];
  tookMorto: [boolean, boolean];
  taken: Card | null;
  canTakePile: boolean;
  score: [number, number];
  last: RoundResult | null;
  winner: Team | null;
}

/** Com o lixo fechado, a de baixo só aparece quando a de cima sai. */
const VISIBLE_CLOSED = 2;

/** Em 4, joga junto quem está frente a frente; em 2, cada um por si. */
export const teamOf = (seat: Seat) => (seat % 2) as Team;
export const isWild = (card: Card) => isJoker(card) || rankOf(card) === '2';
export const meldRules = ({ sets }: Pick<BuracoConfig, 'sets'>): MeldRules => ({ sets, isWild });

export function cardPoints(card: Card): number {
  if (isJoker(card)) return 20;
  const rank = rankOf(card);
  if (rank === 'A') return 15;
  if (rank === '2') return 10;
  return RANKS.indexOf(rank) + 1 <= 7 ? 5 : 10;
}
const pointsOf = (cards: readonly Card[]) => cards.reduce((sum, card) => sum + cardPoints(card), 0);

export function canastaBonus(meld: LaidMeld, { canastaSize, bonus }: BuracoConfig): number {
  if (meld.cards.length < canastaSize) return 0;
  if (meld.wild !== null) return bonus.dirty;
  if (meld.kind === 'run' && meld.cards.length === RANKS.length + 1) return bonus.aceToAce;
  if (meld.kind === 'run' && meld.cards.length === RANKS.length) return bonus.royal;
  return bonus.clean;
}

const without = (cards: readonly Card[], used: readonly Card[]) =>
  cards.filter((card) => !used.includes(card));

/** Dá para usar `card` agora: em um jogo da mesa ou com duas cartas da mão. */
export function canUse(
  card: Card,
  hand: readonly Card[],
  melds: readonly LaidMeld[],
  rules: MeldRules,
): boolean {
  return (
    melds.some((meld) => layMeld([...meld.cards, card], rules)) ||
    hand.some((a, i) => hand.slice(i + 1).some((b) => layMeld([card, a, b], rules)))
  );
}

function hasCanastaToGoOut(state: BuracoState, team: Team): boolean {
  const { canastaSize, cleanToGoOut } = state.config;
  return state.melds[team].some(
    ({ cards, wild }) => cards.length >= canastaSize && (wild === null || !cleanToGoOut),
  );
}

const mayTakeMorto = (state: BuracoState, team: Team) =>
  !state.tookMorto[team] && state.mortos.length > 0;

function requireCanasta(state: BuracoState): never {
  const kind = state.config.cleanToGoOut ? 'uma canastra limpa' : 'uma canastra';
  throw new RuleError(`Para bater falta ${kind}`);
}

function startRound(state: BuracoState): BuracoEvent[] {
  const { seats, direction, handSize, mortoSize, jokers } = state.config;
  const deck = shuffle(buildDeck(RANKS, 2, jokers), state.rng);
  state.hands = Array.from({ length: seats }, () => sortCards(deck.splice(-handSize), RANKS));
  state.mortos = [deck.splice(-mortoSize), deck.splice(-mortoSize)];
  state.stock = deck;
  state.pile = [];
  state.melds = [[], []];
  state.tookMorto = [false, false];
  state.taken = null;
  state.turn = neighbor(state.dealer, seats, direction);
  state.phase = 'draw';
  return [{ type: 'roundStarted', dealer: state.dealer }];
}

function requireTurn(state: BuracoState, seat: Seat, phase: Phase, message: string): void {
  if (state.phase !== phase) throw new RuleError(message);
  if (state.turn !== seat) throw new RuleError('Não é a sua vez');
}

/** Confere cartas que podem vir de outro aparelho: todas da mão, sem repetir. */
function ownCards(state: BuracoState, seat: Seat, raw: unknown): Card[] {
  const hand = state.hands[seat]!;
  if (!Array.isArray(raw) || new Set(raw).size !== raw.length) throw new RuleError('Cartas inválidas');
  if (!raw.every((card) => hand.includes(card))) throw new RuleError('Você não tem essas cartas');
  return raw as Card[];
}

/** Põe as cartas na mesa, em um jogo novo ou no jogo `index` da dupla. */
function lay(state: BuracoState, seat: Seat, cards: Card[], index: unknown): BuracoEvent {
  const melds = state.melds[teamOf(seat)];
  const target = index === undefined ? null : melds[index as number];
  if (target === undefined) throw new RuleError('Esse jogo não existe');
  const laid = layMeld([...(target?.cards ?? []), ...cards], meldRules(state.config));
  if (!laid) {
    throw new RuleError(target ? 'Essas cartas não entram nesse jogo' : 'Essas cartas não formam um jogo');
  }
  const meld = target ? (index as number) : melds.length;
  melds[meld] = laid;
  const { canastaSize } = state.config;
  const before = target?.cards.length ?? 0;
  return {
    type: 'melded',
    seat,
    meld,
    cards,
    canasta: before < canastaSize && laid.cards.length >= canastaSize,
  };
}

/** Depois de baixar: pega o morto, bate, ou garante que ainda dá para descartar. */
function afterLaying(state: BuracoState, seat: Seat): BuracoEvent[] {
  const team = teamOf(seat);
  const left = state.hands[seat]!.length;
  if (mayTakeMorto(state, team)) return left === 0 ? [takeMorto(state, seat)] : [];
  // Sem canastra, o descarte seguinte não pode ser a última carta.
  if (left < 2 && !hasCanastaToGoOut(state, team)) requireCanasta(state);
  return left === 0 ? endRound(state, seat) : [];
}

function takeMorto(state: BuracoState, seat: Seat): BuracoEvent {
  state.hands[seat] = sortCards(state.mortos.pop()!, RANKS);
  state.tookMorto[teamOf(seat)] = true;
  return { type: 'tookMorto', seat };
}

function draw(state: BuracoState, seat: Seat): BuracoEvent[] {
  requireTurn(state, seat, 'draw', 'Não é hora de comprar');
  // Nunca vazio aqui: quando o monte acaba, a rodada termina ou um morto entra no lugar.
  const card = state.stock.pop()!;
  state.hands[seat]!.push(card);
  state.phase = 'play';
  return [{ type: 'drew', seat, card }];
}

function takePile(state: BuracoState, seat: Seat, rawCards: unknown, meld: unknown): BuracoEvent[] {
  requireTurn(state, seat, 'draw', 'Não é hora de pegar o lixo');
  const cards = state.pile;
  const top = cards.at(-1);
  if (!top) throw new RuleError('O lixo está vazio');
  const events: BuracoEvent[] = [{ type: 'tookPile', seat, cards }];
  state.pile = [];
  state.phase = 'play';
  if (!state.config.closedPile) {
    state.hands[seat]!.push(...cards);
    state.taken = cards.length === 1 ? top : null;
    return events;
  }
  const used = ownCards(state, seat, rawCards ?? []);
  events.push(lay(state, seat, [top, ...used], meld));
  state.hands[seat] = [...without(state.hands[seat]!, used), ...cards.slice(0, -1)];
  return [...events, ...afterLaying(state, seat)];
}

function putDown(state: BuracoState, seat: Seat, rawCards: unknown, meld: unknown): BuracoEvent[] {
  requireTurn(state, seat, 'play', 'Compre antes de baixar');
  const cards = ownCards(state, seat, rawCards);
  if (cards.length === 0) throw new RuleError('Escolha as cartas');
  const event = lay(state, seat, cards, meld);
  state.hands[seat] = without(state.hands[seat]!, cards);
  return [event, ...afterLaying(state, seat)];
}

function discard(state: BuracoState, seat: Seat, card: unknown): BuracoEvent[] {
  requireTurn(state, seat, 'play', 'Não é hora de descartar');
  const [played] = ownCards(state, seat, [card]);
  const hand = state.hands[seat]!;
  if (played === state.taken && hand.length > 1) {
    throw new RuleError('Você acabou de pegar essa carta do lixo');
  }
  const team = teamOf(seat);
  state.hands[seat] = without(hand, [played!]);
  state.pile.push(played!);
  state.taken = null;
  const events: BuracoEvent[] = [{ type: 'discarded', seat, card: played! }];

  if (state.hands[seat]!.length === 0) {
    if (mayTakeMorto(state, team)) events.push(takeMorto(state, seat));
    else if (hasCanastaToGoOut(state, team)) return [...events, ...endRound(state, seat)];
    else requireCanasta(state);
  }
  if (state.stock.length === 0) {
    const morto = state.mortos.pop();
    if (!morto) return [...events, ...endRound(state, null)];
    state.stock = morto;
    events.push({ type: 'mortoToStock' });
  }
  state.turn = neighbor(seat, state.config.seats, state.config.direction);
  state.phase = 'draw';
  return events;
}

function scoreTeam(state: BuracoState, team: Team, winner: Seat | null): TeamResult {
  const { bonus } = state.config;
  const melds = state.melds[team];
  const held = state.hands.filter((_, seat) => teamOf(seat) === team).flat();
  const result = {
    cards: pointsOf(melds.flatMap((meld) => meld.cards)),
    canastas: melds.reduce((sum, meld) => sum + canastaBonus(meld, state.config), 0),
    goingOut: winner !== null && teamOf(winner) === team ? bonus.goingOut : 0,
    // `0 -` evita o -0, que não sobrevive ao JSON.
    hand: 0 - pointsOf(held),
    morto: state.tookMorto[team] ? 0 : 0 - bonus.noMorto,
  };
  return { ...result, total: Object.values(result).reduce((sum, points) => sum + points, 0) };
}

function endRound(state: BuracoState, winner: Seat | null): BuracoEvent[] {
  const teams: RoundResult['teams'] = [scoreTeam(state, 0, winner), scoreTeam(state, 1, winner)];
  state.score = [state.score[0] + teams[0].total, state.score[1] + teams[1].total];
  state.last = { winner, teams };
  state.taken = null;
  state.phase = 'roundOver';
  const events: BuracoEvent[] = [{ type: 'roundEnded', result: state.last }];
  const [a, b] = state.score;
  // Empate acima do alvo leva a mais uma rodada.
  if (Math.max(a, b) >= state.config.target && a !== b) {
    state.winner = a > b ? 0 : 1;
    state.phase = 'gameOver';
    events.push({ type: 'gameEnded', winner: state.winner });
  }
  return events;
}

export const buraco: GameModule<BuracoConfig, BuracoState, BuracoEvent, BuracoView> = {
  id: 'buraco',
  name: 'Buraco',
  seatOptions: [2, 4],
  partners: true,
  settings: [
    {
      id: 'target',
      label: 'Partida até',
      default: defaultConfig.target,
      choices: [1500, 3000, 5000].map((value) => ({ value, label: `${value} pontos` })),
    },
    {
      id: 'closedPile',
      label: 'Pegar o lixo',
      default: 0,
      choices: [
        { value: 0, label: 'Lixo aberto' },
        { value: 1, label: 'Lixo fechado' },
      ],
    },
    {
      id: 'sets',
      label: 'Jogos que valem',
      default: 0,
      choices: [
        { value: 0, label: 'Só sequências' },
        { value: 1, label: 'Também trincas' },
      ],
    },
    {
      id: 'jokers',
      label: 'Curingas',
      default: 0,
      choices: [
        { value: 0, label: 'Só os 2' },
        { value: 1, label: 'Os 2 e coringas' },
      ],
    },
    {
      id: 'cleanToGoOut',
      label: 'Para bater',
      default: 1,
      choices: [
        { value: 1, label: 'Canastra limpa' },
        { value: 0, label: 'Qualquer canastra' },
      ],
    },
  ],
  configure: (seats, { target, closedPile, sets, jokers, cleanToGoOut }) => ({
    ...defaultConfig,
    seats,
    target: target!,
    closedPile: closedPile === 1,
    sets: sets === 1,
    jokers: jokers === 1,
    cleanToGoOut: cleanToGoOut === 1,
  }),

  setup(config, rng) {
    const state: BuracoState = {
      config,
      rng,
      phase: 'draw',
      round: 1,
      dealer: 0,
      turn: 0,
      stock: [],
      pile: [],
      mortos: [],
      hands: [],
      melds: [[], []],
      tookMorto: [false, false],
      taken: null,
      score: [0, 0],
      last: null,
      winner: null,
    };
    startRound(state);
    return state;
  },

  seatCount: (state) => state.config.seats,
  isOver: (state) => state.phase === 'gameOver',

  apply(draft, seat, action) {
    const { type, card, cards, meld } = (action ?? {}) as Record<string, unknown>;
    switch (type) {
      case 'draw':
        return draw(draft, seat);
      case 'take':
        return takePile(draft, seat, cards, meld);
      case 'meld':
        return putDown(draft, seat, cards, meld);
      case 'discard':
        return discard(draft, seat, card);
      case 'nextRound':
        if (draft.phase !== 'roundOver') throw new RuleError('A rodada ainda não terminou');
        draft.dealer = neighbor(draft.dealer, draft.config.seats, draft.config.direction);
        draft.round += 1;
        return startRound(draft);
      default:
        throw new RuleError('Ação desconhecida');
    }
  },

  viewFor(state, seat) {
    const { config, phase, pile } = state;
    const hand = state.hands[seat]!;
    const top = pile.at(-1);
    const drawing = phase === 'draw' && state.turn === seat;
    return {
      seat,
      phase,
      round: state.round,
      target: config.target,
      direction: config.direction,
      closedPile: config.closedPile,
      sets: config.sets,
      canastaSize: config.canastaSize,
      dealer: state.dealer,
      turn: state.turn,
      stockCount: state.stock.length,
      mortos: state.mortos.map((cards) => cards.length),
      pile: config.closedPile ? pile.slice(-VISIBLE_CLOSED) : pile,
      pileCount: pile.length,
      hand,
      handCounts: state.hands.map((cards) => cards.length),
      melds: state.melds,
      tookMorto: state.tookMorto,
      taken: state.turn === seat ? state.taken : null,
      canTakePile:
        drawing &&
        top !== undefined &&
        (!config.closedPile || canUse(top, hand, state.melds[teamOf(seat)], meldRules(config))),
      score: state.score,
      last: state.last,
      winner: state.winner,
    };
  },

  eventFor(event, seat) {
    return event.type === 'drew' && event.seat !== seat ? { ...event, card: null } : event;
  },
};
