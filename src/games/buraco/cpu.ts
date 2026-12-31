import type { Card } from '../../core/cards';
import type { LaidMeld } from '../../core/laidMelds';
import type { CpuLevel } from '../cpuDifficulty';
import { cardPoints, isWild, meldPoints, meldRules, partnerOf, teamOf, type BuracoAction, type BuracoView } from './rules';
import { goingOutValue, lays, lettingPartnerOut, outlookOf, pileDanger, plans, positionValue, type Lay, type Outlook, type Plan } from './strategy';

/** Quantas jogadas seguem em paralelo e quantas compras possíveis a CPU imagina. */
const DEPTH = { 1: { width: 4, samples: 4 }, 2: { width: 8, samples: 8 } } as const;
/** Com tantas cartas, há jogadas demais: a CPU segue menos delas para não travar um celular. */
const MANY_CARDS = 20;

const meldAction = ({ cards, meld }: Lay): BuracoAction => ({ type: 'meld', cards, ...(meld !== undefined && { meld }) });
const pointsOf = (cards: readonly Card[]) => cards.reduce((sum, card) => sum + cardPoints(card), 0);

/** No fácil, a CPU baixa tudo o que pode e solta a carta mais cara. */
function* easyActions(view: BuracoView): Generator<BuracoAction> {
  const { phase, hand, taken } = view;
  const team = teamOf(view.seat);
  if (phase === 'chooseDraw') return yield { type: 'keepDraw' };
  if (phase === 'draw') return yield { type: 'draw' };
  const melds = view.melds[team]!;
  const buried = view.buried[team]!;
  if (buried) {
    const move = quickOpening(melds, hand, view.opening[team]!, view);
    if (move) yield meldAction(move);
  } else {
    const options = lays(melds, hand, meldRules(view)).sort((a, b) => pointsOf(b.cards) - pointsOf(a.cards));
    yield* options.map(meldAction);
  }
  yield* discards(hand, taken);
  if (buried && melds.length > 0) yield { type: 'pickUp' };
}

/** Do mais caro para o mais barato, com os curingas por último. */
function discards(hand: readonly Card[], taken: Card | null): BuracoAction[] {
  return hand
    .filter((card) => card !== taken || hand.length === 1)
    .sort((a, b) => Number(isWild(a)) - Number(isWild(b)) || cardPoints(b) - cardPoints(a))
    .map((card) => ({ type: 'discard', card }));
}

/** Um caminho até os pontos da saída, sempre pelo jogo mais caro. */
function quickOpening(start: readonly LaidMeld[], cards: readonly Card[], required: number, view: BuracoView): Lay | undefined {
  let hand = [...cards];
  const melds = [...start];
  let first: Lay | undefined;
  while (meldPoints(melds) < required) {
    const move = lays(melds, hand, meldRules(view))
      .filter(({ cards: used }) => hand.length - used.length >= 2)
      .sort((a, b) => pointsOf(b.cards) - pointsOf(a.cards))[0];
    if (!move) return undefined;
    first ??= move;
    melds[move.meld ?? melds.length] = move.result;
    hand = hand.filter((card) => !move.cards.includes(card));
  }
  return first;
}

function bestPlan(hand: readonly Card[], pile: readonly Card[], outlook: Outlook, width: number, melds?: readonly LaidMeld[], taken?: Card): Plan | undefined {
  const { view, team } = outlook;
  const own = melds ?? view.melds[team]!;
  const options = { width, pile, taken: taken ?? null };
  const playing = plans(own, hand, outlook, { ...options, ...(view.buried[team] && { required: view.opening[team]! }) })[0];
  if (!view.buried[team] || playing) return playing;
  return holding(hand, pile, outlook)[0];
}

/** Sem baixar nada: só o descarte. */
function holding(hand: readonly Card[], pile: readonly Card[], outlook: Outlook, taken: Card | null = null): Plan[] {
  const { view, team } = outlook;
  return hand
    .filter((card) => card !== taken || hand.length === 1)
    .map((card) => {
      const rest = hand.filter((other) => other !== card);
      return {
        first: null, discard: card,
        value: positionValue(view.buried[team] ? [] : view.melds[team]!, rest, outlook, false)
          - pileDanger([...pile, card], outlook, pointsOf(rest) * 0.6),
      };
    })
    .sort((a, b) => b.value - a.value);
}

/** Compras espalhadas entre as cartas que ninguém viu, sempre as mesmas para a mesma mesa. */
function sampleDraws(hidden: readonly Card[], count: number): Card[] {
  const step = hidden.length / count;
  return Array.from({ length: Math.min(count, hidden.length) }, (_, i) => hidden[Math.floor((i + 0.5) * step)]!);
}

function drawValue(outlook: Outlook, pile: readonly Card[], hand: readonly Card[], { width, samples }: { width: number; samples: number }): number {
  const values = sampleDraws(outlook.hidden, samples).map((card) =>
    bestPlan([...hand, card], pile, outlook, Math.min(width, 4))?.value ?? 0);
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Pegar a pilha, na ordem de preferência, se for melhor que comprar. */
function takes(view: BuracoView, outlook: Outlook, depth: { width: number; samples: number }): BuracoAction[] {
  const { canTakePile, pile, hand, closedPile } = view;
  const top = pile.at(-1);
  if (!canTakePile || !top) return [];
  const melds = view.melds[outlook.team]!;
  const drawing = drawValue(outlook, pile, hand, depth);
  if (!closedPile) {
    const taken = pile.length === 1 ? top : undefined;
    const plan = bestPlan([...hand, ...pile], [], outlook, depth.width, melds, taken);
    // Trocar a única carta do descarte por outra não anda com o jogo: duas CPUs fariam isso para sempre.
    if (!plan || (taken && !plan.first)) return [];
    return plan.value > drawing ? [{ type: 'take' }] : [];
  }
  // Emburricada, a CPU teria de sair com a pilha fechada na mesma vez.
  if (view.buried[outlook.team]) return [];
  return lays(melds, [top, ...hand], meldRules(view))
    .filter(({ cards }) => cards.includes(top))
    .map((lay) => {
      const next = [...melds];
      next[lay.meld ?? next.length] = lay.result;
      const rest = [...hand, ...pile.slice(0, -1)].filter((card) => !lay.cards.includes(card));
      const unknown = Math.max(view.pileCount - pile.length, 0) * 3;
      const value = rest.length === 0 ? goingOutValue(next, outlook) : bestPlan(rest, [], outlook, 3, next)?.value ?? -Infinity;
      return { lay, value: value + unknown };
    })
    .filter(({ value }) => value > drawing)
    .sort((a, b) => b.value - a.value)
    .map(({ lay: { cards, meld } }) => ({
      type: 'take', cards: cards.filter((card) => card !== top), ...(meld !== undefined && { meld }),
    }));
}

export function* buracoActions(view: BuracoView, level: CpuLevel): Generator<BuracoAction> {
  const { seat, turn, asked, phase, hand, pile, openingDraw, taken } = view;
  if (asked === 'waiting') {
    if (seat === partnerOf(turn)) yield { type: 'answer', yes: level === 0 || lettingPartnerOut(outlookOf(view, level === 2)) };
    return;
  }
  if (turn !== seat || phase === 'roundOver' || phase === 'gameOver') return;
  if (level === 0) return yield* easyActions(view);

  const team = teamOf(seat);
  const depth = hand.length + (phase === 'draw' && !view.closedPile ? pile.length : 0) > MANY_CARDS
    ? { width: 3, samples: 3 } : DEPTH[level];
  const outlook = outlookOf(view, level === 2);
  if (phase === 'chooseDraw') {
    const rest = hand.filter((card) => card !== openingDraw);
    const keeping = bestPlan(hand, [], outlook, depth.width)?.value ?? 0;
    const again = openingDraw ? drawValue(outlook, [openingDraw], rest, depth) : 0;
    yield { type: again > keeping ? 'redraw' : 'keepDraw' };
    return;
  }
  if (phase === 'draw') {
    yield* takes(view, outlook, depth);
    yield { type: 'draw' };
    return;
  }

  const melds = view.melds[team]!;
  const buried = view.buried[team]!;
  const options = { width: depth.width, pile, taken };
  const found = plans(melds, hand, outlook, buried ? { ...options, required: view.opening[team]! } : options);
  if (buried && found.length === 0) {
    const move = quickOpening(melds, hand, view.opening[team]!, view);
    if (move) yield meldAction(move);
    found.push(...holding(hand, pile, outlook, taken));
  }
  const tried = new Set<string>();
  for (const { first, discard } of found) {
    const action: BuracoAction | null = first ? meldAction(first) : discard && { type: 'discard', card: discard };
    const key = JSON.stringify(action);
    if (!action || tried.has(key)) continue;
    tried.add(key);
    yield action;
  }
  yield* discards(hand, taken);
  if (buried && melds.length > 0) yield { type: 'pickUp' };
}
