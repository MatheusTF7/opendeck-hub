import { buildDeck, isJoker, RANKS, rankOf, SUITS, suitOf, type Card } from '../../core/cards';
import { layMeld, type LaidMeld, type MeldRules } from '../../core/laidMelds';
import { lowOf } from './meldInfo';
import {
  cardPoints, defaultConfig, GO_OUT, isCanasta, isWild, meldPoints, meldRules, teamOf, type BuracoView,
} from './rules';

// A CPU compara posições inteiras, em pontos: o que já está na mesa, a chance de cada canastra, o que
// a mão arrisca se alguém bater e o que o descarte dá aos adversários. Só usa o que a visão mostra.

/** Quanto pesa cada parte da conta. Ajustados jogando milhares de rodadas contra a versão anterior. */
export const WEIGHTS = {
  /** Uma canastra que ainda está só na mão vale menos: o parceiro não ajuda. */
  held: 0.6,
  /** Quanto uma carta sem uso na mão tira, por ponto dela. */
  dead: 0.35,
  /** Ter um curinga guardado. */
  wild: 70,
  /** Com que pressa um curinga guardado perde valor quando alguém está perto de bater. */
  hurry: 1.5,
  /** Duas cartas que pedem uma terceira. */
  pair: 9,
  /** O que o descarte dá aos adversários. */
  danger: 0.5,
  /** O que os adversários ainda fariam, por carta na mão deles, se a rodada continuar. */
  future: 3,
  /** Quantas cartas novas a dupla vê por vez, contando as pilhas que pega. */
  drawn: 1.7,
  /** Multiplica o risco medido de alguém bater logo. */
  risk: 1,
  /** Quanto conta estar perto de bater. */
  tempo: 0.6,
  /** O que uma carta solta, que não entra em nada na mesa, vale para os adversários. */
  loose: 1.5,
  /** Cada carta sem uso custa uma vez para sair da mão. */
  slow: 3,
  /** Quanto pesa morrer com jogos prontos na mão. */
  caught: 3,
  /** A chance de aproveitar uma carta que se sabe com o parceiro, e uma que se sabe com um adversário. */
  shared: 0.8,
  leaked: 0.12,
  /** Uma carta solta que faz par com outra que o próximo pegou da pilha. */
  bait: 15,
  /** Quanto sobra do perigo de uma carta parecida com o que o próximo soltou. */
  unwanted: 0.4,
  /** Pegar um morto. */
  morto: 90,
};

const { bonus } = defaultConfig;
/**
 * A chance de outro jogador bater antes da próxima vez, pelas cartas do adversário que tem menos e,
 * somada a ela, pelas do parceiro. Medido em 400 rodadas entre CPUs, em duplas; com o parceiro com duas ou
 * três cartas há poucos casos, e o número é uma estimativa entre os vizinhos.
 */
const RIVAL_ENDS = [0.47, 0.47, 0.32, 0.32, 0.31, 0.3, 0.28, 0.26, 0.23, 0.16, 0.13, 0.1];
const PARTNER_ENDS = [0.3, 0.3, 0.24, 0.14, 0.08, 0.05];
/** Quanto esta CPU se aproxima de bater, pelas cartas que sobram na mão dela. */
const OWN_ENDS = [0.7, 0.7, 0.32, 0.3, 0.27, 0.26, 0.2, 0.13, 0.12, 0.12, 0.1, 0.07];
const ACE_HIGH = 14;
const at = (suit: number, position: number) => suit * 13 + ((position - 1) % 13);
const faceOf = (card: Card) => SUITS.indexOf(suitOf(card)) * 13 + RANKS.indexOf(rankOf(card));
const pointsOf = (cards: readonly Card[]) => cards.reduce((sum, card) => sum + cardPoints(card), 0);

/** Um jogo da mesa, só com o que decide como ele cresce. */
interface Shape {
  /** O naipe de uma sequência ou, em uma trinca, −1. */
  suit: number;
  /** O valor de uma trinca. */
  rank: number;
  low: number;
  high: number;
  size: number;
  wilds: number;
  /** As posições de 1 (ás) a 14 (ás de cima) ocupadas por cartas que valem elas mesmas. */
  naturals: boolean[];
  points: number;
  key: string;
}

const shapes = new WeakMap<LaidMeld, Shape>();
function shapeOf(meld: LaidMeld): Shape {
  const known = shapes.get(meld);
  if (known) return known;
  const { cards, wilds, kind } = meld;
  const natural = cards.find((_, i) => !wilds.includes(i))!;
  const low = kind === 'run' ? lowOf(meld) : 0;
  const naturals: boolean[] = Array(ACE_HIGH + 1).fill(false);
  if (kind === 'run') cards.forEach((_, i) => (naturals[low + i] = !wilds.includes(i)));
  const shape = {
    suit: kind === 'run' ? SUITS.indexOf(suitOf(natural)) : -1,
    rank: RANKS.indexOf(rankOf(natural)),
    low, high: low + cards.length - 1, size: cards.length, wilds: wilds.length, naturals, points: pointsOf(cards),
    key: '',
  };
  shape.key = `${shape.suit},${shape.rank},${low},${cards.length},${wilds.join('-')}`;
  shapes.set(meld, shape);
  return shape;
}

/** As cartas da mão, contadas por valor e naipe. O 2 conta como ele mesmo e como curinga. */
interface Hold {
  counts: number[];
  wilds: number;
}

function holdOf(cards: readonly Card[]): Hold {
  const counts: number[] = Array(52).fill(0);
  let wilds = 0;
  for (const card of cards) {
    if (isWild(card)) wilds++;
    if (!isJoker(card)) counts[faceOf(card)]!++;
  }
  return { counts, wilds };
}
const EMPTY = holdOf([]);

/** Tudo o que não muda enquanto a CPU compara as jogadas de uma vez. */
export interface Outlook {
  view: BuracoView;
  rules: MeldRules;
  team: number;
  rivals: number;
  /** A chance de a dupla ainda conseguir cada carta, e de os adversários conseguirem. */
  ours: number[];
  theirs: number[];
  /** Quantas cópias de cada carta ninguém viu. */
  unseen: number[];
  hidden: Card[];
  /** A chance de alguém bater antes da próxima vez. */
  endSoon: number;
  /** Lugares dos adversários, e o que joga logo depois. */
  opponents: number[];
  /** O que a dupla ganha ao bater agora: o prêmio e as cartas que sobram com os adversários. */
  outGain: number;
  /** Contas já feitas nesta vez: muitas jogadas passam pelas mesmas cartas. */
  memory: Map<string, Growth>;
  /** Por lugar, o que se sabe da mão dos outros e o que cada um descartou. Vazio para quem não tem memória. */
  held: readonly (readonly Card[])[];
  discards: readonly (readonly Card[])[];
}

/** `memory`: lembra as cartas que já saíram, as que cada um pegou à vista e o que descartou. */
export function outlookOf(view: BuracoView, memory: boolean): Outlook {
  const { seat, handCounts, stockCount, melds, hand, pile, mortos } = view;
  const team = teamOf(seat);
  const held = handCounts.map((_, other) => (memory && other !== seat && view.seen?.held[other]) || []);
  const seen = new Set([...hand, ...pile, ...held.flat(), ...melds.flat().flatMap(({ cards }) => cards)]);
  const hidden = buildDeck(RANKS, 2).filter((card) => !seen.has(card));
  const unseen: number[] = Array(52).fill(0);
  hidden.forEach((card) => unseen[faceOf(card)]!++);
  // Quem não conta as cartas só desconta as que tem na mão.
  const mine = holdOf(hand).counts;
  const copies = memory ? unseen : unseen.map((_, face) => 1.6 - mine[face]! * 0.6);
  const opponents = handCounts.map((_, other) => other).filter((other) => teamOf(other) !== team);
  const least = Math.min(...opponents.map((other) => handCounts[other]!));
  const turns = stockCount / handCounts.length;
  const pairs = handCounts.length === 4;
  const partner = pairs ? handCounts[(seat + 2) % 4]! : Infinity;
  /** Se esta dupla já pode acabar a rodada: sem morto para pegar e com o que a mesa exige. */
  const mayEnd = (side: number) => (mortos.length === 0 || view.tookMorto[side]!) && !view.buried[side]
    && (!view.goOut || melds[side]!.some((meld) =>
      isCanasta(meld, view) && (view.goOut === GO_OUT.canasta || meld.wilds.length === 0)));
  // Com dois na mesa, a vez volta antes.
  const rivalEnds = mayEnd(1 - team) ? (RIVAL_ENDS[least] ?? 0.08) * (pairs ? 1 : 0.5) : 0.02;
  const partnerEnds = pairs && mayEnd(team) ? PARTNER_ENDS[partner] ?? 0.03 : 0;
  const ending = Math.min(1, (1 - (1 - rivalEnds) * (1 - partnerEnds)) * WEIGHTS.risk);
  const endSoon = Math.min(0.8, turns < 1 ? 0.8 : turns < 2 ? Math.max(0.4, ending) : ending);
  // Quantas vezes cada um ainda deve ter.
  const shortest = mayEnd(team) ? Math.min(least, partner + 1) : least;
  const left = Math.min(turns, pairs ? 1 + shortest * 0.35 : 2 + least * 0.8) + (mayEnd(1 - team) ? 0 : 2);
  const total = Math.max(hidden.length, 1);
  const reach = (seats: number[]) =>
    (seats.reduce((sum, other) => sum + (other === seat ? 0 : (handCounts[other]! - held[other]!.length) * 0.6), 0) + seats.length * left * WEIGHTS.drawn) / total;
  const chance = (seats: number[]) => {
    const each = Math.min(0.75, reach(seats));
    const misses = copies.map((count) => (count <= 0 ? 1 : (1 - each) ** count));
    held.forEach((cards, other) => cards.forEach((card) => {
      if (!isJoker(card)) misses[faceOf(card)]! *= 1 - (seats.includes(other) ? WEIGHTS.shared : WEIGHTS.leaked);
    }));
    return misses.map((miss) => 1 - miss);
  };
  const outGain = bonus.goingOut + opponents.reduce((sum, other) => sum + leftover(view, other, held[other]), 0);
  return {
    held, discards: (memory && view.seen?.discards) || [],
    outGain, memory: new Map(),
    view, rules: meldRules(view), team, unseen, hidden, endSoon,
    rivals: 1 - team, opponents,
    ours: chance(handCounts.map((_, other) => other).filter((other) => teamOf(other) === team)),
    theirs: chance(opponents),
  };
}

/** O que um jogador perde, em média, se a rodada acabar agora. */
function leftover({ handCounts, laid, falls }: BuracoView, seat: number, known: readonly Card[] = []): number {
  return falls && laid && !laid[seat] ? bonus.fall : pointsOf(known) + (handCounts[seat]! - known.length) * 8.3;
}

const WILD_CHANCE = 0.3;

interface Growth {
  /** Pontos de canastra esperados, com o que o jogo já garantiu. */
  value: number;
  /** As cartas da mão que contam para isso, e se um curinga conta. */
  uses: number[];
  wild: boolean;
}

/** O quanto um jogo com estas posições ainda promete, indo de `from` a `to`. */
function growRun(
  suit: number, naturals: readonly boolean[] | null, wilds: number, from: number, to: number, { counts, wilds: spare }: Hold, chance: readonly number[],
): Growth {
  const uses: number[] = [];
  let all = 1;
  let worst = 1;
  let gaps = 0;
  for (let position = from; position <= to; position++) {
    if (naturals?.[position]) continue;
    const face = at(suit, position);
    const twice = position === ACE_HIGH && from === 1 && !naturals?.[1];
    if (counts[face]! > (twice ? 1 : 0)) {
      uses.push(face);
      continue;
    }
    const p = chance[face]!;
    gaps++;
    if (p < worst) {
      all *= worst;
      worst = p;
    } else all *= p;
  }
  // `all` deixa de fora a carta mais difícil: é a que um curinga cobre.
  if (wilds > 1) return { value: 0, uses: [], wild: false };
  if (wilds === 1) return { value: all * bonus.dirty, uses, wild: false };
  const clean = all * worst;
  const dirty = gaps === 0 ? 0 : all * (spare > 0 ? 0.95 : WILD_CHANCE);
  const useWild = spare > 0 && gaps > 0 && dirty * bonus.dirty > clean * bonus.clean;
  return { value: clean * bonus.clean + Math.max(dirty - clean, 0) * bonus.dirty, uses, wild: useWild };
}

/** A chance de vir pelo menos `need` das cartas de um valor. */
function drawAtLeast(need: number, rank: number, { counts }: Hold, chance: readonly number[], unseen: readonly number[]): number {
  if (need <= 0) return 1;
  let odds = [1];
  for (let suit = 0; suit < 4; suit++) {
    const face = suit * 13 + rank;
    const copies = Math.min(unseen[face]!, 2 - counts[face]!);
    const each = copies > 0 ? 1 - (1 - chance[face]!) ** (1 / copies) : 0;
    for (let i = 0; i < copies; i++) {
      const next = Array(odds.length + 1).fill(0) as number[];
      odds.forEach((p, n) => {
        next[n]! += p * (1 - each);
        next[n + 1]! += p * each;
      });
      odds = next;
    }
  }
  return odds.slice(need).reduce((sum, p) => sum + p, 0);
}

function growSet(rank: number, size: number, wilds: number, hold: Hold, chance: readonly number[], unseen: readonly number[], canasta: number): Growth {
  const uses: number[] = [];
  for (let suit = 0; suit < 4; suit++) {
    for (let i = 0; i < hold.counts[suit * 13 + rank]!; i++) uses.push(suit * 13 + rank);
  }
  if (wilds > 1) return { value: 0, uses: [], wild: false };
  const need = canasta - size - uses.length;
  const reach = drawAtLeast(need, rank, hold, chance, unseen);
  if (wilds === 1) return { value: reach * bonus.dirty, uses, wild: false };
  const dirty = need > 0 ? drawAtLeast(need - 1, rank, hold, chance, unseen) * (hold.wilds > 0 ? 0.95 : WILD_CHANCE) : 0;
  return {
    value: reach * bonus.clean + Math.max(dirty - reach, 0) * bonus.dirty,
    uses, wild: hold.wilds > 0 && need > 0 && dirty * bonus.dirty > reach * bonus.clean,
  };
}

/** As cartas da mão que interessam a um naipe ou, com −1, a um valor. */
function handKey({ counts, wilds }: Hold, suit: number, rank: number): string {
  let key = wilds > 0 ? 1 : 0;
  if (suit < 0) for (let s = 0; s < 4; s++) key = key * 3 + counts[s * 13 + rank]!;
  else for (let i = 0; i < 13; i++) key = key * 3 + counts[suit * 13 + i]!;
  return `${suit}.${rank}.${key}`;
}

function remember(outlook: Outlook, key: string, make: () => Growth): Growth {
  const known = outlook.memory.get(key);
  if (known) return known;
  const growth = make();
  outlook.memory.set(key, growth);
  return growth;
}

/** Os pontos de canastra que um jogo da mesa tem ou promete. */
function growMeld(shape: Shape, hold: Hold, chance: readonly number[], outlook: Outlook): Growth {
  const side = chance === outlook.ours ? 'o' : 't';
  return remember(outlook, `${side}${shape.key}/${handKey(hold, shape.suit, shape.rank)}`, () => meldGrowth(shape, hold, chance, outlook));
}

function meldGrowth(shape: Shape, hold: Hold, chance: readonly number[], { view, unseen }: Outlook): Growth {
  const { suit, rank, low, high, size, wilds, naturals } = shape;
  const { canastaSize } = view;
  if (suit < 0) return growSet(rank, size, wilds, hold, chance, unseen, canastaSize);
  let best: Growth = { value: 0, uses: [], wild: false };
  const span = Math.max(canastaSize, size);
  for (let from = Math.max(1, high - span + 1); from <= Math.min(low, ACE_HIGH - span + 1); from++) {
    const growth = growRun(suit, naturals, wilds, from, from + span - 1, hold, chance);
    if (growth.value > best.value) best = growth;
  }
  if (wilds === 0) {
    // De ás a ás: 500, ou 1000 em ouros.
    const { value, uses } = growRun(suit, naturals, 0, 1, ACE_HIGH, { ...hold, wilds: 0 }, chance);
    const full = SUITS[suit] === 'D' ? bonus.aceToAceDiamonds : bonus.aceToAce;
    const clean = size === ACE_HIGH ? 1 : Math.min(value / bonus.clean, 1);
    // Sem as cartas certas, é uma esperança pequena: o caminho até lá tem de ser quase certo.
    const extra = clean * (full - bonus.clean);
    return { ...best, value: best.value + extra, uses: extra > 20 ? [...new Set([...best.uses, ...uses])] : best.uses };
  }
  return best;
}

function consume(hold: Hold, { uses, wild }: Growth): Hold {
  const counts = [...hold.counts];
  let { wilds } = hold;
  for (const face of uses) {
    if (counts[face]! > 0) counts[face]!--;
    if (face % 13 === 1) wilds--;
  }
  return { counts, wilds: Math.max(0, wilds - (wild ? 1 : 0)) };
}

/** Quais cartas da mão já poderiam ir para a mesa. */
function layable(melds: readonly Shape[], { counts }: Hold, sets: boolean): boolean[] {
  const ready: boolean[] = Array(52).fill(false);
  for (const { suit, rank, low, high } of melds) {
    if (suit < 0) {
      for (let s = 0; s < 4; s++) ready[s * 13 + rank] = true;
      continue;
    }
    for (let p = low - 1; p >= 1 && counts[at(suit, p)]! > 0; p--) ready[at(suit, p)] = true;
    for (let p = high + 1; p <= ACE_HIGH && counts[at(suit, p)]! > 0; p++) ready[at(suit, p)] = true;
  }
  for (let suit = 0; suit < 4; suit++) {
    for (let p = 1; p <= ACE_HIGH - 2; p++) {
      if (counts[at(suit, p)]! > 0 && counts[at(suit, p + 1)]! > 0 && counts[at(suit, p + 2)]! > 0) {
        ready[at(suit, p)] = ready[at(suit, p + 1)] = ready[at(suit, p + 2)] = true;
      }
    }
  }
  if (sets) {
    for (let rank = 0; rank < 13; rank++) {
      if (rank === 1) continue;
      const faces = [rank, 13 + rank, 26 + rank, 39 + rank];
      if (faces.reduce((sum, face) => sum + counts[face]!, 0) >= 3) faces.forEach((face) => (ready[face] = true));
    }
  }
  return ready;
}

/** As canastras que podem sair só da mão, uma por vez, sem usar a mesma carta em duas. */
function heldValue(hold: Hold, outlook: Outlook): number {
  const { view: { canastaSize, sets }, ours, unseen } = outlook;
  let value = 0;
  let left = hold;
  for (let i = 0; i < 4; i++) {
    let best: Growth | null = null;
    const consider = (growth: Growth, count: number) => {
      if (count >= 2 && growth.value > (best?.value ?? 4)) best = growth;
    };
    for (let suit = 0; suit < 4; suit++) {
      const hold = left;
      const growth = remember(outlook, `m${handKey(hold, suit, 0)}`, () => {
        let top: Growth = { value: 0, uses: [], wild: false };
        for (let from = 1; from <= ACE_HIGH - canastaSize + 1; from++) {
          const next = growRun(suit, null, 0, from, from + canastaSize - 1, hold, ours);
          if (next.uses.length >= 2 && next.value > top.value) top = next;
        }
        return top;
      });
      consider(growth, growth.uses.length);
    }
    if (sets) {
      for (let rank = 0; rank < 13; rank++) {
        if (rank === 1) continue;
        const hold = left;
        const growth = remember(outlook, `m${handKey(hold, -1, rank)}`, () => growSet(rank, 0, 0, hold, ours, unseen, canastaSize));
        consider(growth, growth.uses.length);
      }
    }
    if (!best) break;
    value += (best as Growth).value;
    left = consume(left, best);
  }
  return value;
}

/** Quanto vale para a dupla ter esta mesa e esta mão, com a rodada em andamento. */
export function positionValue(melds: readonly LaidMeld[], hand: readonly Card[], outlook: Outlook, laid: boolean): number {
  const { ours, endSoon, view, outGain } = outlook;
  const table = melds.map(shapeOf);
  const full = holdOf(hand);
  let hold = full;
  let spares = full.wilds;
  let value = 0;
  // Primeiro os jogos que mais prometem: uma carta da mão só conta para um.
  const order = table
    .map((shape) => ({ shape, now: growMeld(shape, full, ours, outlook).value }))
    .sort((a, b) => b.now - a.now);
  for (const { shape } of order) {
    const growth = growMeld(shape, hold, ours, outlook);
    // O que depende de cartas ainda na mão se perde se alguém bater antes.
    const secure = Math.min(growMeld(shape, EMPTY, ours, outlook).value, growth.value);
    value += shape.points + secure + (growth.value - secure) * (1 - endSoon);
    const next = consume(hold, growth);
    // Um curinga já contado em uma canastra provável não vale também como guardado.
    spares -= (hold.wilds - next.wilds) * Math.min(1, (growth.value - secure) / bonus.dirty);
    hold = next;
  }
  value += heldValue(hold, outlook) * WEIGHTS.held * (1 - endSoon);
  value += spares * WEIGHTS.wild * Math.max(0, 1 - WEIGHTS.hurry * endSoon);

  const ready = layable(table, full, view.sets);
  for (const card of hand) {
    const points = cardPoints(card);
    if (isWild(card)) value -= points * endSoon;
    else if (ready[faceOf(card)]) value += points * (0.95 - WEIGHTS.caught * endSoon);
    else value += nearby(faceOf(card), full, outlook) - points * (WEIGHTS.dead + endSoon * 0.65) - WEIGHTS.slow;
  }
  const mayGoOut = !view.goOut || melds.some((meld) =>
    isCanasta(meld, view) && (view.goOut === GO_OUT.canasta || meld.wilds.length === 0));
  if (mayGoOut) {
    const stuck = hand.filter((card) => !isWild(card) && !ready[faceOf(card)]).length;
    const near = (hand.length + stuck) / 2;
    const low = Math.floor(near);
    const odds = (n: number) => OWN_ENDS[n] ?? 0.05;
    value += (odds(low) + (odds(low + 1) - odds(low)) * (near - low)) * outGain * WEIGHTS.tempo;
  }
  if (!laid && view.falls) value -= bonus.fall * endSoon;
  return value;
}

/** Uma carta que ainda não serve, mas tem companhia. */
function nearby(face: number, { counts }: Hold, { ours, unseen, view }: Outlook): number {
  const suit = Math.floor(face / 13);
  const rank = face % 13;
  let best = 0;
  for (const position of rank === 0 ? [1, ACE_HIGH] : [rank + 1]) {
    for (const step of [-2, -1, 1, 2]) {
      const other = position + step;
      if (other < 1 || other > ACE_HIGH || counts[at(suit, other)]! === 0) continue;
      const fills = Math.abs(step) === 2 ? [position + step / 2] : [Math.min(position, other) - 1, Math.max(position, other) + 1];
      const miss = fills.reduce((p, fill) => p * (fill < 1 || fill > ACE_HIGH ? 1 : 1 - ours[at(suit, fill)]!), 1);
      best = Math.max(best, 1 - miss);
    }
  }
  if (view.sets) {
    const same = [rank, 13 + rank, 26 + rank, 39 + rank];
    if (same.reduce((sum, other) => sum + counts[other]!, 0) >= 2) {
      best = Math.max(best, 1 - same.reduce((p, other) => p * (unseen[other]! > 0 ? 1 - ours[other]! * 0.6 : 1), 1));
    }
  }
  return best * WEIGHTS.pair;
}

/** O que a pilha de descarte daria aos adversários, com `cards` nela. */
export function pileDanger(cards: readonly Card[], outlook: Outlook, ownRisk: number): number {
  const { view, rivals, rules, theirs, opponents, unseen } = outlook;
  const next = opponents.length === 1 ? opponents[0]! : nextSeat(view);
  const count = view.handCounts[next]!;
  const closed = view.closedPile;
  const buried = view.buried[rivals]!;
  const offered = closed ? cards.slice(-1) : cards;
  let melds = view.melds[rivals]!;
  let total = 0;
  let fits = false;
  for (const card of offered) {
    if (buried) {
      // Emburricados, eles precisam de pontos: cada carta alta encurta a saída.
      total += isWild(card) ? 45 : cardPoints(card) * 1.3 + company(card, unseen) * 2;
      continue;
    }
    let best = 0;
    let chosen: { index: number; meld: LaidMeld } | null = null;
    melds.forEach((meld, index) => {
      const grown = layMeld([...meld.cards, card], rules);
      if (!grown) return;
      const gain = growMeld(shapeOf(grown), EMPTY, theirs, outlook).value - growMeld(shapeOf(meld), EMPTY, theirs, outlook).value;
      fits = true;
      if (gain + cardPoints(card) > best) {
        best = gain + cardPoints(card);
        chosen = { index, meld: grown };
      }
    });
    if (chosen) {
      const { index, meld } = chosen as { index: number; meld: LaidMeld };
      melds = melds.map((other, i) => (i === index ? meld : other));
    }
    total += isWild(card) ? Math.max(best, 45) : Math.max(best, looseDanger(card, next, outlook));
  }
  // Com poucas cartas, um encaixe basta para o próximo bater.
  if (fits && count <= 2 && !buried) total += (3 - count) * 25 + ownRisk;
  // No descarte fechado, sem encaixe na mesa, eles precisam de um par na mão; se tiverem, levam a pilha.
  if (closed && !fits) total *= 0.5;
  if (closed) total += (fits ? 5 : 1.5) * Math.min(view.pileCount, 12);
  return total * WEIGHTS.danger;
}

/** Uma carta que não entra na mesa deles, mas pode servir para o que o próximo tem na mão. */
function looseDanger(card: Card, next: number, { view, rules, unseen, held, discards }: Outlook): number {
  const known = held[next]!;
  for (let i = 0; i < known.length; i++) {
    for (let j = i + 1; j < known.length; j++) {
      const cards = [card, known[i]!, known[j]!];
      // Com o que ele pegou à vista, já forma um jogo.
      if (!cards.some(isWild) && layMeld(cards, rules)) return pointsOf(cards) + 15;
    }
  }
  const pair = known.some((other) => related(card, other, view.sets)) ? WEIGHTS.bait : 0;
  // O que ele soltou há pouco, ou deixou na pilha, diz o que não quer.
  const unwanted = (discards[next] ?? []).slice(-3).some((other) => related(card, other, view.sets))
    || (discards.length > 0 && !view.closedPile && view.pile.slice(0, 1 - view.handCounts.length).some((other) => sameFace(card, other)));
  return pair + company(card, unseen) * WEIGHTS.loose * (unwanted ? WEIGHTS.unwanted : 1);
}

const sameFace = (a: Card, b: Card) => !isJoker(a) && !isJoker(b) && faceOf(a) === faceOf(b);

/** Duas cartas que podem ir para o mesmo jogo pequeno. */
function related(a: Card, b: Card, sets: boolean): boolean {
  if (isWild(a) || isWild(b)) return false;
  if (rankOf(a) === rankOf(b)) return sets;
  if (suitOf(a) !== suitOf(b)) return false;
  const gap = Math.abs(RANKS.indexOf(rankOf(a)) - RANKS.indexOf(rankOf(b)));
  return gap <= 2 || gap >= 11;
}

function nextSeat({ seat, direction, handCounts }: BuracoView): number {
  return (seat + (direction === 'ccw' ? 1 : -1) + handCounts.length) % handCounts.length;
}

/** Quantas companhias esta carta ainda pode ter em outra mão: nenhuma, se as vizinhas já saíram. */
function company(card: Card, unseen: readonly number[]): number {
  if (isWild(card)) return 2;
  const face = faceOf(card);
  const suit = Math.floor(face / 13);
  const position = (face % 13) + 1;
  const copies = (p: number) => (p < 1 || p > ACE_HIGH ? 0 : Math.min(unseen[at(suit, p)]!, 1));
  const runs = copies(position - 1) * copies(position + 1) + copies(position - 2) * copies(position - 1)
    + copies(position + 1) * copies(position + 2);
  const same = [0, 1, 2, 3].reduce((sum, other) => sum + unseen[other * 13 + (face % 13)]!, 0);
  return Math.min(2, runs * 0.5 + same * 0.12);
}

/** O que muda no placar da rodada se ela acabar agora com esta mesa, batida por esta CPU. */
export function goingOutValue(melds: readonly LaidMeld[], outlook: Outlook): number {
  const { view, team, rivals, theirs, opponents } = outlook;
  const laid = view.laid ?? view.handCounts.map(() => true);
  const table = melds.map(shapeOf).reduce((sum, shape) => sum + shape.points + canastaNow(shape, view), 0);
  const cost = (other: number) => leftover(view, other, outlook.held[other]);
  const partners = view.handCounts.map((_, other) => other).filter((other) => other !== view.seat && teamOf(other) === team);
  const lost = view.melds[rivals]!.reduce((sum, meld) => {
    const shape = shapeOf(meld);
    return sum + growMeld(shape, EMPTY, theirs, outlook).value - canastaNow(shape, view);
  }, 0);
  return table + (laid[view.seat] ? bonus.goingOut : bonus.goingOutAtOnce)
    + opponents.reduce((sum, other) => sum + cost(other) + view.handCounts[other]! * WEIGHTS.future, 0)
    - partners.reduce((sum, other) => sum + cost(other) + view.handCounts[other]! * WEIGHTS.future, 0)
    + lost;
}

function canastaNow({ size, wilds, suit }: Shape, { canastaSize }: BuracoView): number {
  if (size < canastaSize || wilds > 1) return 0;
  if (wilds === 1) return bonus.dirty;
  if (suit < 0 || size < ACE_HIGH) return bonus.clean;
  return SUITS[suit] === 'D' ? bonus.aceToAceDiamonds : bonus.aceToAce;
}

/** O parceiro pergunta se pode bater: não, se a mão desta CPU ainda promete mais do que a batida dá. */
export function lettingPartnerOut(outlook: Outlook): boolean {
  const { view, team, outGain } = outlook;
  const { hand, seat, laid, falls } = view;
  const melds = view.melds[team]!;
  const table = melds.map(shapeOf).reduce((sum, shape) => sum + shape.points + canastaNow(shape, view), 0);
  const lost = falls && laid && !laid[seat] ? bonus.fall : pointsOf(hand);
  return table + outGain - lost + 20 >= positionValue(melds, hand, outlook, laid?.[seat] ?? true);
}

export interface Lay {
  cards: Card[];
  meld?: number;
  result: LaidMeld;
}

/** Os jogos que vale a pena considerar: sequências e trincas com até um curinga, e o que entra na mesa. */
export function lays(melds: readonly LaidMeld[], hand: readonly Card[], rules: MeldRules): Lay[] {
  const found: Lay[] = [];
  const tried = new Set<string>();
  const offer = (cards: Card[], meld?: number) => {
    const key = `${meld ?? ''}:${[...cards].sort().join()}`;
    if (tried.has(key)) return;
    tried.add(key);
    const result = layMeld([...(meld === undefined ? [] : melds[meld]!.cards), ...cards], rules);
    if (result) found.push({ cards, result, ...(meld !== undefined && { meld }) });
  };
  const byFace = new Map<number, Card[]>();
  const wilds = hand.filter(isWild);
  for (const card of hand) if (!isJoker(card)) byFace.set(faceOf(card), [...(byFace.get(faceOf(card)) ?? []), card]);
  const take = (suit: number, position: number, low: number) =>
    byFace.get(at(suit, position))?.[position === ACE_HIGH && low === 1 ? 1 : 0];
  const singles = [...byFace.values()].map(([card]) => card!);
  const joker = hand.find(isJoker);
  if (joker) singles.push(joker);

  melds.forEach((meld, index) => {
    for (const card of singles) offer([card], index);
    const { suit, rank, low, high } = shapeOf(meld);
    if (suit < 0) {
      const same = hand.filter((card) => !isWild(card) && rankOf(card) === RANKS[rank]);
      if (same.length > 1) offer(same, index);
      return;
    }
    const down: Card[] = [];
    for (let p = low - 1; p >= 1 && take(suit, p, 2); p--) down.push(take(suit, p, 2)!);
    const up: Card[] = [];
    for (let p = high + 1; p <= ACE_HIGH && take(suit, p, 2); p++) up.push(take(suit, p, 2)!);
    for (const side of [down, up]) for (let n = 2; n <= side.length; n++) offer(side.slice(0, n), index);
    // Um buraco de uma carta, tapado por um curinga, com o que vem depois dele.
    for (const [start, step] of [[low - 1, -1], [high + 1, 1]] as const) {
      const beyond: Card[] = [];
      for (let p = start + step; p >= 1 && p <= ACE_HIGH && take(suit, p, 2); p += step) beyond.push(take(suit, p, 2)!);
      const wild = wilds.find((card) => !beyond.includes(card));
      if (wild && beyond.length > 0 && !take(suit, start, 2)) offer([wild, ...beyond], index);
    }
  });

  for (let suit = 0; suit < 4; suit++) {
    for (let low = 1; low <= ACE_HIGH - 2; low++) {
      const cards: Card[] = [];
      let gap = false;
      for (let p = low; p <= ACE_HIGH; p++) {
        const card = take(suit, p, low);
        if (card) cards.push(card);
        else if (gap) break;
        else gap = true;
        const wild = gap ? wilds.find((other) => !cards.includes(other)) : undefined;
        if (gap && !wild) break;
        if (cards.length + (gap ? 1 : 0) >= 3) offer(gap ? [...cards, wild!] : [...cards]);
      }
    }
  }
  if (rules.sets) {
    for (const rank of RANKS) {
      if (rank === '2') continue;
      const same = hand.filter((card) => !isJoker(card) && rankOf(card) === rank);
      if (same.length >= 3) offer(same);
      if (same.length > 3) for (const card of same) offer(same.filter((other) => other !== card));
      if (same.length === 5) for (const card of same) offer(same.filter((other) => other !== card).slice(1));
      if (same.length === 2 && wilds[0]) offer([...same, wilds[0]]);
    }
  }
  // Para acabar a mão, valem também jogos com vários curingas.
  if (hand.length <= 6 && wilds.length > 1) {
    for (const card of singles) if (!isWild(card)) offer([card, ...wilds.slice(0, 2)]);
  }
  return found;
}

export interface Plan {
  value: number;
  /** O primeiro passo; sem ele, só falta descartar. */
  first: Lay | null;
  discard: Card | null;
}

interface Step {
  melds: LaidMeld[];
  hand: Card[];
  first: Lay | null;
  value: number;
}

/** A melhor vez inteira a partir daqui. Com `required`, só valem as que põem esses pontos na mesa. */
export function plans(start: readonly LaidMeld[], cards: readonly Card[], outlook: Outlook, options: {
  width: number; pile: readonly Card[]; required?: number; taken?: Card | null;
}): Plan[] {
  const { view, team, rules } = outlook;
  const { width, pile, required = 0, taken } = options;
  const laid = view.laid?.[view.seat] ?? true;
  const morto = view.mortos.length > 0 && !view.tookMorto[team];
  const opens = (melds: readonly LaidMeld[]) => required === 0 || meldPoints(melds) >= required;
  const mayGoOut = (melds: readonly LaidMeld[]) => view.asked !== 'no' && opens(melds) && (view.goOut === undefined
    || view.goOut === GO_OUT.free || melds.some((meld) => isCanasta(meld, view) && (view.goOut === GO_OUT.canasta || meld.wilds.length === 0)));
  const worth = (melds: LaidMeld[], hand: Card[], first: Lay | null) =>
    // Enquanto a saída não chega, o que importa são os pontos na mesa.
    positionValue(melds, hand, outlook, laid || first !== null) + (opens(melds) ? 0 : meldPoints(melds) * 4 - 1_000);

  const done: Plan[] = [];
  const all: Step[] = [];
  let edge: Step[] = [{ melds: [...start], hand: [...cards], first: null, value: 0 }];
  edge[0]!.value = worth(edge[0]!.melds, edge[0]!.hand, null);
  const known = new Set<string>();
  while (edge.length > 0) {
    all.push(...edge);
    const next: Step[] = [];
    for (const step of edge) {
      for (const lay of lays(step.melds, step.hand, rules)) {
        const hand = step.hand.filter((card) => !lay.cards.includes(card));
        const melds = [...step.melds];
        melds[lay.meld ?? melds.length] = lay.result;
        const first = step.first ?? lay;
        if (hand.length < 2 && !(morto && opens(melds)) && !mayGoOut(melds)) continue;
        if (hand.length === 0) {
          if (!opens(melds)) continue;
          done.push({
            value: morto ? positionValue(melds, [], outlook, true) + WEIGHTS.morto : goingOutValue(melds, outlook),
            first, discard: null,
          });
          continue;
        }
        const key = `${hand.join()}|${melds.map(({ cards: { length } }) => length).join()}`;
        if (known.has(key)) continue;
        known.add(key);
        next.push({ melds, hand, first, value: worth(melds, hand, first) });
      }
    }
    edge = next.sort((a, b) => b.value - a.value).slice(0, width);
  }

  // O descarte é caro de avaliar: só para as mesas que mais prometem e, sempre, para as que quase acabam a mão.
  const ends = all.filter(({ melds, first }) => first === null ? required === 0 || opens(melds) : opens(melds))
    .sort((a, b) => b.value - a.value);
  const base = pile.length > 0 && !view.closedPile ? pileDanger(pile, outlook, 0) : 0;
  for (const { melds, hand, first } of ends.filter(({ hand: { length } }, i) => i < width || length === 1)) {
    const tried = new Set<number>();
    for (const card of hand) {
      if (card === taken && hand.length > 1) continue;
      const face = isJoker(card) ? 52 : faceOf(card);
      if (tried.has(face)) continue;
      tried.add(face);
      const rest = hand.filter((other) => other !== card);
      if (rest.length === 0) {
        if (morto) done.push({ value: positionValue(melds, [], outlook, true) + WEIGHTS.morto * 0.8, first, discard: card });
        else if (mayGoOut(melds)) done.push({ value: goingOutValue(melds, outlook), first, discard: card });
        continue;
      }
      const risk = pointsOf(rest) * 0.6;
      const danger = view.closedPile ? pileDanger([...pile, card], outlook, risk)
        : Math.max(base, pileDanger([...pile, card], outlook, risk));
      done.push({ value: positionValue(melds, rest, outlook, laid || first !== null) - danger, first, discard: card });
    }
  }
  return done.sort((a, b) => b.value - a.value);
}
