import { isJoker, RANKS, rankOf, suitOf, type Card } from './cards';

/** Jogo baixado na mesa, que ainda pode crescer. */
export interface LaidMeld {
  kind: 'run' | 'set';
  /** Na ordem em que ficam na mesa; em uma sequência, da menor para a maior. */
  cards: Card[];
  /** Posições das cartas que estão no lugar de outras; vazio se o jogo é limpo. */
  wilds: number[];
}

export interface MeldRules {
  /** Aceita trincas: cartas do mesmo valor, podendo repetir naipe. */
  sets: boolean;
  /** Quantos curingas um jogo aceita. */
  maxWilds: number;
  isWild(card: Card): boolean;
}

const MIN_SIZE = 3;
const ACE_LOW = 1;
const ACE_HIGH = 14;

/** Valor de cada carta na sequência; null se não couberem sem repetir. */
function runValues(cards: readonly Card[], firstAce: number): Map<number, Card> | null {
  const byValue = new Map<number, Card>();
  let ace = firstAce;
  for (const card of cards) {
    let value = RANKS.indexOf(rankOf(card)) + 1;
    if (value === ACE_LOW) {
      value = ace;
      // O segundo ás fica na outra ponta.
      ace = ACE_LOW + ACE_HIGH - ace;
    }
    if (byValue.has(value)) return null;
    byValue.set(value, card);
  }
  return byValue;
}

/** Arruma uma sequência; os curingas tapam os buracos e, se sobrarem, esticam as pontas. */
function layRun(naturals: readonly Card[], wilds: readonly Card[]): LaidMeld | null {
  if (naturals.some((card) => suitOf(card) !== suitOf(naturals[0]!))) return null;
  for (const firstAce of [ACE_LOW, ACE_HIGH]) {
    const byValue = runValues(naturals, firstAce);
    if (!byValue) continue;
    let low = Math.min(...byValue.keys());
    let high = Math.max(...byValue.keys());
    if (high - low + 1 > naturals.length + wilds.length) continue;
    if (naturals.length + wilds.length > ACE_HIGH) continue;
    while (high - low + 1 < naturals.length + wilds.length) {
      if (low > ACE_LOW) low--;
      else high++;
    }
    const left = [...wilds];
    const at: number[] = [];
    const cards = Array.from({ length: high - low + 1 }, (_, i) => {
      const natural = byValue.get(low + i);
      if (!natural) at.push(i);
      return natural ?? left.shift()!;
    });
    return { kind: 'run', cards, wilds: at };
  }
  return null;
}

function laySet(naturals: readonly Card[], wilds: readonly Card[]): LaidMeld | null {
  if (naturals.some((card) => rankOf(card) !== rankOf(naturals[0]!))) return null;
  return {
    kind: 'set',
    cards: [...naturals, ...wilds],
    wilds: wilds.map((_, i) => naturals.length + i),
  };
}

/**
 * Arruma as cartas como um jogo válido, com o mínimo de curingas; null se não formarem um.
 * Uma carta que pode ser curinga também vale como ela mesma: 2♠ 3♠ 4♠ é um jogo limpo.
 * Todo jogo tem pelo menos uma carta que não pode ser curinga.
 * Para acrescentar a um jogo da mesa, passe as cartas dele junto: os curingas mudam de lugar se precisar.
 */
export function layMeld(cards: readonly Card[], { sets, maxWilds, isWild }: MeldRules): LaidMeld | null {
  if (cards.length < MIN_SIZE) return null;
  const wilds = cards.filter(isWild);
  const naturals = cards.filter((card) => !isWild(card));
  if (naturals.length === 0) return null;
  // Em uma sequência, só um dos curingas pode ser ele mesmo: o do naipe dela.
  const own = wilds.filter((card) => !isJoker(card) && suitOf(card) === suitOf(naturals[0]!)).at(-1);
  if (own && wilds.length - 1 <= maxWilds) {
    const run = layRun([...naturals, own], wilds.filter((card) => card !== own));
    if (run) return run;
  }
  if (wilds.length > maxWilds) return null;
  return layRun(naturals, wilds) ?? (sets ? laySet(naturals, wilds) : null);
}
