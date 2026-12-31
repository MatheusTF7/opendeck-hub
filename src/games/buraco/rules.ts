import { buildDeck, isJoker, RANKS, rankOf, sortCards, suitOf, type Card } from '../../core/cards';
import { layMeld, type LaidMeld, type MeldRules } from '../../core/laidMelds';
import { packetSetting } from '../../core/deal';
import { drawSettings, drawsStarter, firstDealer } from '../../core/draw';
import { RuleError, type GameModule } from '../../core/match';
import { shuffle, type RngState } from '../../core/rng';
import { neighbor, type Direction, type Seat } from '../../core/table';

/** Uma dupla, em mesa de 4, ou um jogador, em mesa de 2 ou 3. */
export type Team = number;
type PerTeam<T> = T[];
const perTeam = <T>(make: (team: Team) => T): PerTeam<T> => [make(0), make(1)];

/** O que a dupla precisa ter na mesa para bater. */
export const GO_OUT = { free: 0, canasta: 1, clean: 2 } as const;

export interface BuracoConfig {
  seats: number;
  direction: Direction;
  handSize: number;
  mortoCount: number;
  mortoSize: number;
  target: number;
  /** Um dos valores de `GO_OUT`. */
  goOut: number;
  /** Quem chega à metade do alvo começa a rodada emburricado: só baixa se abrir com `opening` pontos. */
  buried: boolean;
  /** Pontos para sair do emburricado: os da primeira tentativa, os da segunda, e quanto sobe depois. */
  opening: { first: number; second: number; step: number };
  /** Quando alguém bate, quem não baixou nada perde `penalty` em vez das cartas da mão. */
  falls: boolean;
  /** Aceita trincas, além de sequências. */
  sets: boolean;
  /** Aceita mais de um curinga por jogo; com mais de um, ele não vira canastra. */
  manyWilds: boolean;
  /** Coringas impressos, além dos 2. */
  jokers: boolean;
  /** Fechado: para pegar o lixo, é preciso usar a carta de cima na hora. */
  closedPile: boolean;
  /** Quantas cartas o carteador dá por vez (ver `core/deal.ts`). Só muda a animação. */
  packet: number;
  /** Sorteia quem começa a primeira rodada; sem isso, começa o lugar 2. */
  drawStarter: boolean;
  canastaSize: number;
  bonus: {
    clean: number;
    dirty: number;
    /** Limpa de ás a ás, com 14 cartas. */
    aceToAce: number;
    aceToAceDiamonds: number;
    goingOut: number;
    /** Batida de vez: sem ter baixado nada em vezes anteriores. */
    goingOutAtOnce: number;
    fall: number;
  };
}

export const defaultConfig: Omit<BuracoConfig, 'seats'> = {
  direction: 'ccw',
  handSize: 15,
  mortoCount: 0,
  mortoSize: 11,
  target: 1200,
  goOut: GO_OUT.free,
  buried: true,
  opening: { first: 100, second: 120, step: 30 },
  falls: true,
  sets: true,
  manyWilds: true,
  jokers: false,
  closedPile: false,
  packet: 1,
  drawStarter: false,
  canastaSize: 7,
  bonus: {
    clean: 200,
    dirty: 100,
    aceToAce: 500,
    aceToAceDiamonds: 1000,
    goingOut: 50,
    goingOutAtOnce: 100,
    fall: 125,
  },
};

/** Pontos de uma dupla (ou de um jogador) na rodada. */
export interface TeamResult {
  cards: number;
  canastas: number;
  goingOut: number;
  /** Negativos: o que sobrou na mão e as quedas. */
  hand: number;
  falls: number;
  total: number;
}

export interface RoundResult {
  /** Quem bateu; null se as cartas acabaram antes. */
  winner: Seat | null;
  /** Bateu de vez. */
  atOnce: boolean;
  /** Quem caiu: não tinha baixado nada quando bateram. */
  fallen: Seat[];
  teams: PerTeam<TeamResult>;
}

export type Phase = 'draw' | 'chooseDraw' | 'play' | 'roundOver' | 'gameOver';

/** A pergunta "Posso bater?" ao parceiro, uma por vez: sem resposta ainda, ou a resposta. */
export type Asked = 'waiting' | 'yes' | 'no';

/** O que alguém atento lembraria da rodada, por lugar. */
export interface Seen {
  /** Cartas que foram para a mão à vista de todos, da pilha ou da mesa, e ainda estão nela. */
  held: Card[][];
  /** Descartes, do primeiro ao último. */
  discards: Card[][];
}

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
  /** Primeira compra da rodada, enquanto quem abriu a rodada decide se fica com ela. */
  openingDraw: Card | null;
  /** Os que ainda não foram pegos. */
  mortos: Card[][];
  hands: Card[][];
  /** Por dupla. Enquanto ela está emburricada, são os jogos da tentativa de sair. */
  melds: PerTeam<LaidMeld[]>;
  tookMorto: PerTeam<boolean>;
  /** Duplas emburricadas, que ainda não saíram nesta rodada. */
  buried: PerTeam<boolean>;
  /** Quantos pontos cada dupla precisa para sair. */
  opening: PerTeam<number>;
  /** Antes da tentativa de sair em andamento, para devolver tudo se ela não bastar. */
  before: Pick<BuracoState, 'phase' | 'pile' | 'taken' | 'swapping'> & { hand: Card[] } | null;
  /** Quem já baixou alguma carta na rodada. */
  laid: boolean[];
  /** Quem tem a vez ainda não tinha baixado nada quando ela começou. */
  fresh: boolean;
  /** A única carta do lixo, pega nesta vez: não pode voltar para lá. */
  taken: Card | null;
  /** Estava de fino e pegou a única carta do lixo: não pode bater nesta vez. */
  swapping: boolean;
  /** null se quem tem a vez ainda não perguntou. */
  asked: Asked | null;
  /** Quem tem a vez já baixou alguma carta nela, mesmo que a tenha levantado depois. */
  showed: boolean;
  /** O que a mesa toda viu nesta rodada. Partidas salvas antes disto não o têm. */
  seen?: Seen;
  score: PerTeam<number>;
  last: RoundResult | null;
  winner: Team | null;
}

export type BuracoAction =
  | { type: 'draw' }
  | { type: 'keepDraw' }
  | { type: 'redraw' }
  /** Com o lixo fechado, `cards` e a carta de cima formam um jogo novo ou entram no jogo `meld`. */
  | { type: 'take'; cards?: Card[]; meld?: number }
  /** Baixa um jogo novo ou, com `meld`, acrescenta a um da própria dupla. */
  | { type: 'meld'; cards: Card[]; meld?: number }
  /** Levanta as cartas da tentativa de sair do emburricado, para reorganizar; não custa nada. */
  | { type: 'pickUp'; meld?: number }
  /** Encerra a vez. No meio de uma tentativa de sair, as cartas baixadas voltam para a mão e a saída sobe. */
  | { type: 'discard'; card: Card }
  /** "Posso bater?", para o parceiro. Depois de baixar cartas na vez, vale como um "não". */
  | { type: 'ask' }
  /** A resposta do parceiro. */
  | { type: 'answer'; yes: boolean }
  | { type: 'nextRound' };

export type BuracoEvent =
  | { type: 'roundStarted'; dealer: Seat }
  /** `card` é null para quem não pode vê-la. */
  | { type: 'drew'; seat: Seat; card: Card | null; replaced?: true }
  | { type: 'keptDraw'; seat: Seat }
  | { type: 'tookPile'; seat: Seat; cards: Card[] }
  | { type: 'melded'; seat: Seat; meld: number; cards: Card[]; canasta: boolean }
  /** Saiu do emburricado, com `points` na mesa. */
  | { type: 'opened'; seat: Seat; points: number }
  /** Levantou as cartas. `failed`: encerrou a vez sem sair, e a saída subiu para `opening` pontos. */
  | { type: 'pickedUp'; seat: Seat; cards: Card[]; opening: number; failed: boolean }
  /** `late`: perguntou depois de baixar cartas; não pode bater, e o parceiro nem responde. */
  | { type: 'asked'; seat: Seat; late: boolean }
  | { type: 'answered'; seat: Seat; yes: boolean }
  | { type: 'discarded'; seat: Seat; card: Card }
  /** Terminou a vez com uma carta só. */
  | { type: 'fino'; seat: Seat }
  | { type: 'tookMorto'; seat: Seat }
  | { type: 'mortoToStock' }
  | { type: 'roundEnded'; result: RoundResult }
  | { type: 'gameEnded'; winner: Team };

export interface BuracoView
  extends Pick<
    BuracoState,
    | 'phase' | 'round' | 'dealer' | 'turn' | 'melds' | 'tookMorto' | 'buried' | 'opening' | 'taken'
    | 'asked' | 'score' | 'last' | 'winner'
  >,
  Pick<
    BuracoConfig,
    'target' | 'direction' | 'closedPile' | 'sets' | 'manyWilds' | 'canastaSize' | 'mortoCount' | 'packet'
  > {
  seat: Seat;
  stockCount: number;
  /** Quantas cartas tem cada morto que ainda está na mesa. */
  mortos: number[];
  /** Todas, com o lixo aberto; só as de cima, com ele fechado. A última é a de cima. */
  pile: Card[];
  pileCount: number;
  hand: Card[];
  handCounts: number[];
  /** Só quem comprou pode ver a carta enquanto decide. */
  openingDraw: Card | null;
  canTakePile: boolean;
  /** Quem já baixou, o que se exige para bater e se há quedas: todos veem isso na mesa. */
  laid?: boolean[];
  goOut?: number;
  falls?: boolean;
  seen?: Seen;
  /** Pode perguntar ao parceiro se bate. */
  canAsk: boolean;
  /** Quantos pontos a saída da própria dupla pede se esta tentativa falhar. */
  nextOpening: number;
  /** Jogo que precisa ficar baixado para manter o descarte fechado comprado. */
  liftRestoresPile?: number;
}

/** Com o lixo fechado, a de baixo só aparece quando a de cima sai. */
const VISIBLE_CLOSED = 2;

/** Em 4, joga junto quem está frente a frente; em 2 ou 3, cada um por si. */
export const teamOf = (seat: Seat): Team => seat % 2;
export const isWild = (card: Card) => isJoker(card) || rankOf(card) === '2';
export const meldRules = ({ sets, manyWilds }: Pick<BuracoConfig, 'sets' | 'manyWilds'>): MeldRules => ({
  sets,
  maxWilds: manyWilds ? Infinity : 1,
  isWild,
});

export function cardPoints(card: Card): number {
  if (isJoker(card)) return 20;
  const rank = rankOf(card);
  if (rank === 'A') return 15;
  if (rank === '2') return 10;
  return RANKS.indexOf(rank) + 1 <= 7 ? 5 : 10;
}
const pointsOf = (cards: readonly Card[]) => cards.reduce((sum, card) => sum + cardPoints(card), 0);
export const meldPoints = (melds: readonly LaidMeld[]) => pointsOf(melds.flatMap((meld) => meld.cards));

/** Um curinga suja a canastra; dois ou mais a desfazem. */
export const isCanasta = ({ cards, wilds }: LaidMeld, { canastaSize }: Pick<BuracoConfig, 'canastaSize'>) =>
  cards.length >= canastaSize && wilds.length <= 1;

export function canastaBonus(meld: LaidMeld, config: Pick<BuracoConfig, 'canastaSize' | 'bonus'>): number {
  const { bonus } = config;
  if (!isCanasta(meld, config)) return 0;
  if (meld.wilds.length > 0) return bonus.dirty;
  if (meld.kind === 'run' && meld.cards.length === RANKS.length + 1) {
    return suitOf(meld.cards[0]!) === 'D' ? bonus.aceToAceDiamonds : bonus.aceToAce;
  }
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

/** Em mesa de 4, o parceiro senta em frente. */
export const partnerOf = (seat: Seat): Seat => (seat + 2) % 4;

const mayTakeMorto = (state: BuracoState, team: Team) =>
  !state.tookMorto[team] && state.mortos.length > 0;

/** Por que este lugar não pode ficar sem cartas agora; null se pode bater. */
function whyNotGoOut(state: BuracoState, seat: Seat): string | null {
  const { config } = state;
  if (state.asked === 'no') return 'Você não pode bater nesta vez';
  if (state.swapping) return 'Com uma carta na mão, você não pode bater pegando a única carta da pilha de descarte';
  const canastas = state.melds[teamOf(seat)]!.filter((meld) => isCanasta(meld, config));
  if (config.goOut === GO_OUT.canasta && canastas.length === 0) return 'Para bater falta uma canastra';
  if (config.goOut === GO_OUT.clean && !canastas.some(({ wilds }) => wilds.length === 0)) {
    return 'Para bater falta uma canastra limpa';
  }
  return null;
}

function startRound(state: BuracoState): BuracoEvent[] {
  const { seats, direction, handSize, mortoCount, mortoSize, jokers, buried, target, opening } = state.config;
  const deck = shuffle(buildDeck(RANKS, 2, jokers), state.rng);
  state.hands = Array.from({ length: seats }, () => sortCards(deck.splice(-handSize), RANKS));
  state.mortos = Array.from({ length: mortoCount }, () => deck.splice(-mortoSize));
  state.stock = deck;
  state.pile = [];
  state.openingDraw = null;
  state.melds = perTeam(() => []);
  state.tookMorto = perTeam(() => false);
  state.buried = perTeam((team) => buried && state.score[team]! >= target / 2);
  state.opening = perTeam(() => opening.first);
  state.before = null;
  state.laid = state.hands.map(() => false);
  state.taken = null;
  state.swapping = false;
  state.asked = null;
  state.showed = false;
  state.turn = neighbor(state.dealer, seats, direction);
  state.phase = 'draw';
  state.seen = { held: state.hands.map(() => []), discards: state.hands.map(() => []) };
  return [{ type: 'roundStarted', dealer: state.dealer }];
}

/** Anota o que a mesa toda viu. */
function witness(state: BuracoState, events: readonly BuracoEvent[]): BuracoEvent[] {
  const { hands } = state;
  const seen = (state.seen ??= { held: hands.map(() => []), discards: hands.map(() => []) });
  for (const event of events) {
    if (event.type === 'tookPile' || event.type === 'pickedUp') seen.held[event.seat]!.push(...event.cards);
    else if (event.type === 'discarded') seen.discards[event.seat]!.push(event.card);
  }
  seen.held = seen.held.map((cards, seat) => [...new Set(cards)].filter((card) => hands[seat]!.includes(card)));
  return [...events];
}

function requireTurn(state: BuracoState, seat: Seat, phase: Phase, message: string): void {
  if (state.phase !== phase) throw new RuleError(message);
  if (state.turn !== seat) throw new RuleError('Não é a sua vez');
  if (state.asked === 'waiting') throw new RuleError('Espere a resposta do seu parceiro');
}

/** Confere cartas que podem vir de outro aparelho: todas da mão, sem repetir. */
function ownCards(state: BuracoState, seat: Seat, raw: unknown): Card[] {
  const hand = state.hands[seat]!;
  if (!Array.isArray(raw) || new Set(raw).size !== raw.length) throw new RuleError('Cartas inválidas');
  if (!raw.every((card) => hand.includes(card))) throw new RuleError('Você não tem essas cartas');
  return raw as Card[];
}

/** Emburricada, a dupla só começa uma tentativa se der para voltar atrás. */
function rememberBefore(state: BuracoState, seat: Seat): void {
  if (!state.buried[teamOf(seat)] || state.before) return;
  const { phase, pile, taken, swapping, hands } = state;
  state.before = { phase, pile, taken, swapping, hand: hands[seat]! };
}

/** Põe as cartas na mesa, em um jogo novo ou no jogo `index` da dupla. */
function lay(state: BuracoState, seat: Seat, cards: Card[], index: unknown): BuracoEvent {
  const melds = state.melds[teamOf(seat)]!;
  const target = index === undefined ? null : melds[index as number];
  if (target === undefined) throw new RuleError('Esse jogo não existe');
  const laid = layMeld([...(target?.cards ?? []), ...cards], meldRules(state.config));
  if (!laid) {
    throw new RuleError(target ? 'Essas cartas não entram nesse jogo' : 'Essas cartas não formam um jogo');
  }
  const meld = target ? (index as number) : melds.length;
  melds[meld] = laid;
  state.showed = true;
  const canasta = isCanasta(laid, state.config) && !(target && isCanasta(target, state.config));
  return { type: 'melded', seat, meld, cards, canasta };
}

/** Depois de baixar: sai do emburricado, pega o morto, bate, ou garante que ainda dá para descartar. */
function afterLaying(state: BuracoState, seat: Seat, previousCount: number): BuracoEvent[] {
  const team = teamOf(seat);
  const left = state.hands[seat]!.length;
  const events: BuracoEvent[] = [];
  if (previousCount > 1 && left === 1) events.push({ type: 'fino', seat });
  if (state.buried[team]) {
    const points = meldPoints(state.melds[team]!);
    if (points < state.opening[team]!) return events;
    state.buried[team] = false;
    state.before = null;
    events.push({ type: 'opened', seat, points });
  }
  state.laid[seat] = true;
  if (mayTakeMorto(state, team)) return left === 0 ? [...events, takeMorto(state, seat)] : events;
  // Quem não pode bater precisa de uma carta para descartar e outra para ficar.
  const obstacle = left < 2 ? whyNotGoOut(state, seat) : null;
  if (obstacle) throw new RuleError(obstacle);
  return left === 0 ? [...events, ...endRound(state, seat)] : events;
}

function nextOpening({ config, opening }: BuracoState, team: Team): number {
  const { first, second, step } = config.opening;
  return opening[team] === first ? second : opening[team]! + step;
}

/** Só existe na saída do emburricado: em nenhum outro caso uma carta baixada volta para a mão. */
function pickUp(state: BuracoState, seat: Seat, failed: boolean, index?: unknown): BuracoEvent {
  requireTurn(state, seat, 'play', 'Não há cartas para levantar');
  const team = teamOf(seat);
  if (!state.buried[team] || !state.before) throw new RuleError('Não há cartas para levantar');
  const melds = state.melds[team]!;
  if (index !== undefined) {
    const meld = typeof index === 'number' && Number.isInteger(index) ? melds[index] : undefined;
    if (!meld) throw new RuleError('Esse jogo não existe');
    const top = state.before.phase === 'draw' ? state.before.pile.at(-1) : undefined;
    if (!top || !meld.cards.includes(top)) {
      melds.splice(index as number, 1);
      state.hands[seat] = [...state.hands[seat]!, ...meld.cards];
      if (melds.length === 0) state.before = null;
      return { type: 'pickedUp', seat, cards: meld.cards, opening: state.opening[team]!, failed: false };
    }
  }
  const { hand, ...rest } = state.before;
  const cards = melds.flatMap((meld) => meld.cards).filter((card) => hand.includes(card));
  Object.assign(state, rest);
  state.hands[seat] = hand;
  state.melds[team] = [];
  state.before = null;
  if (failed) state.opening[team] = nextOpening(state, team);
  return { type: 'pickedUp', seat, cards, opening: state.opening[team]!, failed };
}

/** Com uma carta só, sem morto, só resta bater: um "não" deixaria a pessoa sem jogada. */
function mustGoOut(state: BuracoState, seat: Seat): boolean {
  return (
    state.phase === 'play' && state.hands[seat]!.length < 2 && !state.before && !mayTakeMorto(state, teamOf(seat))
  );
}

function canAsk(state: BuracoState, seat: Seat): boolean {
  const { config, phase, turn, asked } = state;
  const playing = phase === 'draw' || phase === 'play';
  return config.seats === 4 && playing && turn === seat && !asked && !mustGoOut(state, seat);
}

function ask(state: BuracoState, seat: Seat): BuracoEvent[] {
  if (!canAsk(state, seat)) {
    if (state.config.seats !== 4) throw new RuleError('Só há a quem perguntar em duplas');
    if (state.turn !== seat) throw new RuleError('Não é a sua vez');
    throw new RuleError(state.asked ? 'Você já perguntou nesta vez' : 'Pergunte antes de ficar com uma carta só');
  }
  // O parceiro não pode responder já sabendo o que foi baixado.
  const late = Boolean(state.showed);
  state.asked = late ? 'no' : 'waiting';
  return [{ type: 'asked', seat, late }];
}

function answer(state: BuracoState, seat: Seat, yes: unknown): BuracoEvent[] {
  if (state.asked !== 'waiting' || seat !== partnerOf(state.turn)) throw new RuleError('Ninguém perguntou a você');
  if (typeof yes !== 'boolean') throw new RuleError('Resposta inválida');
  state.asked = yes ? 'yes' : 'no';
  return [{ type: 'answered', seat, yes }];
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
  state.fresh = !state.laid[seat];
  // Depois da primeira vez, só se chega à compra após um descarte.
  const canReplace = state.pile.length === 0 && state.stock.length > 0;
  state.openingDraw = canReplace ? card : null;
  state.phase = canReplace ? 'chooseDraw' : 'play';
  return [{ type: 'drew', seat, card }];
}

function keepDraw(state: BuracoState, seat: Seat): BuracoEvent[] {
  requireTurn(state, seat, 'chooseDraw', 'A escolha da primeira carta já passou');
  state.openingDraw = null;
  state.phase = 'play';
  return [{ type: 'keptDraw', seat }];
}

function redraw(state: BuracoState, seat: Seat): BuracoEvent[] {
  requireTurn(state, seat, 'chooseDraw', 'Só é possível trocar a primeira compra da rodada');
  const first = state.openingDraw;
  const card = state.stock.at(-1);
  if (!first || !card) throw new RuleError('Não há carta para trocar');
  state.stock.pop();
  state.pile.push(first);
  state.hands[seat] = [...without(state.hands[seat]!, [first]), card];
  state.openingDraw = null;
  state.phase = 'play';
  return [{ type: 'drew', seat, card, replaced: true }];
}

function takePile(state: BuracoState, seat: Seat, rawCards: unknown, meld: unknown): BuracoEvent[] {
  requireTurn(state, seat, 'draw', 'Nesta fase da jogada, você não pode pegar a pilha de descarte');
  const cards = state.pile;
  const top = cards.at(-1);
  if (!top) throw new RuleError('A pilha de descarte está vazia');
  const events: BuracoEvent[] = [{ type: 'tookPile', seat, cards }];
  const { closedPile } = state.config;
  const previousCount = state.hands[seat]!.length;
  const used = closedPile ? ownCards(state, seat, rawCards ?? []) : [];
  if (closedPile) rememberBefore(state, seat);
  state.swapping = cards.length === 1 && state.hands[seat]!.length === 1;
  state.fresh = !state.laid[seat];
  state.pile = [];
  state.phase = 'play';
  if (!closedPile) {
    state.hands[seat]!.push(...cards);
    state.taken = cards.length === 1 ? top : null;
    return events;
  }
  events.push(lay(state, seat, [top, ...used], meld));
  state.hands[seat] = [...without(state.hands[seat]!, used), ...cards.slice(0, -1)];
  return [...events, ...afterLaying(state, seat, previousCount)];
}

function putDown(state: BuracoState, seat: Seat, rawCards: unknown, meld: unknown): BuracoEvent[] {
  requireTurn(state, seat, 'play', 'Compre antes de baixar');
  const cards = ownCards(state, seat, rawCards);
  if (cards.length === 0) throw new RuleError('Escolha as cartas');
  const previousCount = state.hands[seat]!.length;
  rememberBefore(state, seat);
  const event = lay(state, seat, cards, meld);
  state.hands[seat] = without(state.hands[seat]!, cards);
  return [event, ...afterLaying(state, seat, previousCount)];
}

function discard(state: BuracoState, seat: Seat, card: unknown): BuracoEvent[] {
  requireTurn(state, seat, 'play', 'Não é hora de descartar');
  const team = teamOf(seat);
  const events: BuracoEvent[] = [];
  if (state.before) {
    // O lixo fechado foi pego para sair: sem a saída, ele volta, e a vez recomeça da compra.
    if (state.before.phase === 'draw') {
      throw new RuleError('Se não atingir o mínimo de pontos, recolha as cartas baixadas para devolver os descartes à pilha');
    }
    ownCards(state, seat, [card]);
    events.push(pickUp(state, seat, true));
  }
  const [played] = ownCards(state, seat, [card]);
  const hand = state.hands[seat]!;
  if (played === state.taken && hand.length > 1) {
    throw new RuleError('Você não pode descartar nesta vez a carta que acabou de pegar');
  }
  state.hands[seat] = without(hand, [played!]);
  state.pile.push(played!);
  state.taken = null;
  events.push({ type: 'discarded', seat, card: played! });

  const left = state.hands[seat]!.length;
  if (left === 1) events.push({ type: 'fino', seat });
  if (left === 0) {
    if (mayTakeMorto(state, team)) events.push(takeMorto(state, seat));
    else {
      const obstacle = whyNotGoOut(state, seat);
      if (obstacle) throw new RuleError(obstacle);
      return [...events, ...endRound(state, seat)];
    }
  }
  if (state.stock.length === 0) {
    const morto = state.mortos.pop();
    if (!morto) return [...events, ...endRound(state, null)];
    state.stock = morto;
    events.push({ type: 'mortoToStock' });
  }
  state.swapping = false;
  state.asked = null;
  state.showed = false;
  state.turn = neighbor(seat, state.config.seats, state.config.direction);
  state.phase = 'draw';
  return events;
}

function endRound(state: BuracoState, winner: Seat | null): BuracoEvent[] {
  const { config, hands, laid } = state;
  const { bonus, falls } = config;
  const atOnce = winner !== null && state.fresh;
  const seats = hands.map((_, seat) => seat);
  // Sem batida não há queda: contam as cartas da mão.
  const fallen = falls && winner !== null ? seats.filter((seat) => seat !== winner && !laid[seat]) : [];
  const teams = perTeam((team): TeamResult => {
    const melds = state.melds[team]!;
    const members = seats.filter((seat) => teamOf(seat) === team);
    const down = members.filter((seat) => fallen.includes(seat));
    const held = members.filter((seat) => !fallen.includes(seat)).flatMap((seat) => hands[seat]!);
    const result = {
      cards: meldPoints(melds),
      canastas: melds.reduce((sum, meld) => sum + canastaBonus(meld, config), 0),
      goingOut:
        winner === null || teamOf(winner) !== team ? 0 : atOnce ? bonus.goingOutAtOnce : bonus.goingOut,
      // `0 -` evita o -0, que não sobrevive ao JSON.
      hand: 0 - pointsOf(held),
      falls: 0 - down.length * bonus.fall,
    };
    const subtotal = Object.values(result).reduce((sum, points) => sum + points, 0);
    // Arredonda o saldo da rodada para a dezena mais próxima, inclusive nas perdas.
    const rounded = Math.round(Math.abs(subtotal) / 10) * 10;
    return { ...result, total: subtotal < 0 ? -rounded : rounded };
  });
  state.score = state.score.map((score, team) => score + teams[team]!.total);
  state.last = { winner, atOnce, fallen, teams };
  state.taken = null;
  state.asked = null;
  state.phase = 'roundOver';
  const events: BuracoEvent[] = [{ type: 'roundEnded', result: state.last }];
  const best = Math.max(...state.score);
  // Empate na frente, acima do alvo, leva a mais uma rodada.
  if (best >= config.target && state.score.filter((score) => score === best).length === 1) {
    state.winner = state.score.indexOf(best);
    state.phase = 'gameOver';
    events.push({ type: 'gameEnded', winner: state.winner });
  }
  return events;
}

const yesNo = (id: string, label: string, yes: string, no: string, on: boolean, name: string, about: string) => ({
  id,
  label,
  default: Number(on),
  choices: [
    { value: 1, label: yes },
    { value: 0, label: no },
  ],
  toggle: { label: name, about },
});

function act(draft: BuracoState, seat: Seat, action: unknown): BuracoEvent[] {
  const { type, card, cards, meld, yes } = (action ?? {}) as Record<string, unknown>;
  switch (type) {
    case 'draw':
      return draw(draft, seat);
    case 'keepDraw':
      return keepDraw(draft, seat);
    case 'redraw':
      return redraw(draft, seat);
    case 'take':
      return takePile(draft, seat, cards, meld);
    case 'meld':
      return putDown(draft, seat, cards, meld);
    case 'pickUp':
      return [pickUp(draft, seat, false, meld)];
    case 'discard':
      return discard(draft, seat, card);
    case 'ask':
      return ask(draft, seat);
    case 'answer':
      return answer(draft, seat, yes);
    case 'nextRound':
      if (draft.phase !== 'roundOver') throw new RuleError('A rodada ainda não terminou');
      draft.dealer = neighbor(draft.dealer, draft.config.seats, draft.config.direction);
      draft.round += 1;
      return startRound(draft);
    default:
      throw new RuleError('Ação desconhecida');
  }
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
      choices: [1200, 2000, 3000].map((value) => ({ value, label: `${value} pontos` })),
    },
    {
      id: 'handSize',
      label: 'Cartas para cada um',
      default: defaultConfig.handSize,
      choices: [15, 11].map((value) => ({ value, label: `${value} cartas` })),
    },
    {
      id: 'mortoCount',
      label: 'Mãos de reserva (mortos)',
      default: defaultConfig.mortoCount,
      choices: [
        { value: 0, label: 'Sem mortos' },
        { value: 2, label: 'Dois mortos de 11' },
      ],
    },
    {
      id: 'goOut',
      label: 'Para bater',
      default: defaultConfig.goOut,
      choices: [
        { value: GO_OUT.free, label: 'Sem canastra' },
        { value: GO_OUT.canasta, label: 'Com canastra' },
        { value: GO_OUT.clean, label: 'Com canastra limpa' },
      ],
    },
    yesNo('buried', 'Na metade dos pontos', 'Com emburricado', 'Sem emburricado', defaultConfig.buried,
      'Emburricado', 'Na metade dos pontos, a dupla só baixa com 100 em jogos'),
    yesNo('falls', 'Quem não baixou quando batem', 'Com quedas', 'Sem quedas', defaultConfig.falls,
      'Quedas', 'Quem não baixou perde 125 quando alguém bate'),
    yesNo('sets', 'Jogos que valem', 'Com trincas', 'Só sequências', defaultConfig.sets,
      'Trincas', 'Além das sequências'),
    yesNo('manyWilds', 'Curingas por jogo', 'Vários curingas', 'Um curinga', defaultConfig.manyWilds,
      'Vários curingas por jogo', 'Com mais de um, não vira canastra'),
    yesNo('jokers', 'Cartas curinga', 'Os 2 e coringas', 'Só os 2', defaultConfig.jokers,
      'Coringas do baralho', 'Além dos 2'),
    yesNo('closedPile', 'Pilha de descarte', 'Descarte fechado', 'Descarte aberto', defaultConfig.closedPile,
      'Descarte fechado', 'Para pegar a pilha, use a carta do topo em um jogo'),
    packetSetting(defaultConfig.packet),
    ...drawSettings(true),
  ],
  configure: (seats, { target, handSize, mortoCount, goOut, buried, falls, sets, manyWilds, jokers, closedPile, packet, ...rest }) => ({
    ...defaultConfig,
    seats,
    target: target!,
    handSize: handSize!,
    mortoCount: mortoCount!,
    goOut: goOut!,
    buried: buried === 1,
    falls: falls === 1,
    sets: sets === 1,
    manyWilds: manyWilds === 1,
    jokers: jokers === 1,
    closedPile: closedPile === 1,
    packet: packet!,
    drawStarter: drawsStarter(rest),
  }),

  setup(config, rng) {
    if (!buraco.seatOptions.includes(config.seats)) throw new RuleError('Buraco é para 2 jogadores ou 4 em duplas');
    const state: BuracoState = {
      config,
      rng,
      phase: 'draw',
      round: 1,
      dealer: firstDealer(rng, config.seats, config.drawStarter),
      turn: 0,
      stock: [],
      pile: [],
      openingDraw: null,
      mortos: [],
      hands: [],
      melds: [],
      tookMorto: [],
      buried: [],
      opening: [],
      before: null,
      laid: [],
      fresh: true,
      taken: null,
      swapping: false,
      asked: null,
      showed: false,
      score: perTeam(() => 0),
      last: null,
      winner: null,
    };
    startRound(state);
    return state;
  },

  seatCount: (state) => state.config.seats,
  isOver: (state) => state.phase === 'gameOver',

  apply: (draft, seat, action) => witness(draft, act(draft, seat, action)),

  viewFor(state, seat) {
    const { config, phase, pile } = state;
    const team = teamOf(seat);
    const hand = state.hands[seat]!;
    const top = pile.at(-1);
    const drawing = phase === 'draw' && state.turn === seat;
    const boughtTop = state.turn === seat && state.before?.phase === 'draw' ? state.before.pile.at(-1) : undefined;
    // De fino com a única carta do lixo: usá-la na hora seria bater com ela.
    const stuck = hand.length === 1 && pile.length === 1 && !mayTakeMorto(state, team);
    return {
      seat,
      phase,
      round: state.round,
      target: config.target,
      direction: config.direction,
      closedPile: config.closedPile,
      sets: config.sets,
      manyWilds: config.manyWilds,
      canastaSize: config.canastaSize,
      mortoCount: config.mortoCount,
      // Partidas salvas antes desta regra não a têm.
      packet: config.packet ?? defaultConfig.packet,
      dealer: state.dealer,
      turn: state.turn,
      stockCount: state.stock.length,
      mortos: state.mortos.map((cards) => cards.length),
      pile: config.closedPile ? pile.slice(-VISIBLE_CLOSED) : pile,
      pileCount: pile.length,
      hand,
      laid: state.laid,
      goOut: config.goOut,
      falls: config.falls,
      ...(state.seen && { seen: state.seen }),
      handCounts: state.hands.map((cards) => cards.length),
      openingDraw: phase === 'chooseDraw' && state.turn === seat ? state.openingDraw ?? null : null,
      melds: state.melds,
      tookMorto: state.tookMorto,
      buried: state.buried,
      opening: state.opening,
      taken: state.turn === seat ? state.taken : null,
      canTakePile:
        drawing &&
        top !== undefined &&
        (!config.closedPile || (!stuck && canUse(top, hand, state.melds[team]!, meldRules(config)))),
      canAsk: canAsk(state, seat),
      nextOpening: nextOpening(state, team),
      ...(boughtTop && { liftRestoresPile: state.melds[team]!.findIndex(({ cards }) => cards.includes(boughtTop)) }),
      // Partidas salvas antes desta regra não a têm.
      asked: state.asked ?? null,
      score: state.score,
      last: state.last,
      winner: state.winner,
    };
  },

  eventFor(event, seat) {
    return event.type === 'drew' && event.seat !== seat ? { ...event, card: null } : event;
  },
};
