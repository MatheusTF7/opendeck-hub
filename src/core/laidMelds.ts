import { isJoker, RANKS, rankOf, suitOf, type Card } from './cards';

/** Jogo baixado na mesa, que ainda pode crescer. */
export interface LaidMeld {
  kind: 'run' | 'set';
  /** Na ordem em que ficam na mesa; em uma sequência, da menor para a maior. */
  cards: Card[];
  /** Posição da carta que está no lugar de outra; null se o jogo é limpo. */
  wild: number | null;
}

export interface MeldRules {
  /** Aceita trincas: cartas do mesmo valor, podendo repetir naipe. */
  sets: boolean;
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

function layRun(naturals: readonly Card[], wild: Card | null): LaidMeld | null {
  if (naturals.some((card) => suitOf(card) !== suitOf(naturals[0]!))) return null;
  for (const firstAce of [ACE_LOW, ACE_HIGH]) {
    const byValue = runValues(naturals, firstAce);
    if (!byValue) continue;
    let low = Math.min(...byValue.keys());
    let high = Math.max(...byValue.keys());
    const gaps = high - low + 1 - byValue.size;
    if (gaps > (wild ? 1 : 0)) continue;
    if (wild && gaps === 0) {
      // Sem buraco para tapar, o curinga fica na ponta de baixo, se couber.
      if (low > ACE_LOW) low--;
      else if (high < ACE_HIGH) high++;
      else continue;
    }
    const values = Array.from({ length: high - low + 1 }, (_, i) => low + i);
    const at = values.findIndex((value) => !byValue.has(value));
    return {
      kind: 'run',
      cards: values.map((value) => byValue.get(value) ?? wild!),
      wild: at < 0 ? null : at,
    };
  }
  return null;
}

function laySet(naturals: readonly Card[], wild: Card | null): LaidMeld | null {
  if (naturals.some((card) => rankOf(card) !== rankOf(naturals[0]!))) return null;
  const cards = wild ? [...naturals, wild] : [...naturals];
  return { kind: 'set', cards, wild: wild ? naturals.length : null };
}

/**
 * Arruma as cartas como um jogo válido, com no máximo um curinga; null se não formarem um.
 * Uma carta que pode ser curinga também vale como ela mesma: 2♠ 3♠ 4♠ é um jogo limpo.
 * Para acrescentar a um jogo da mesa, passe as cartas dele junto: o curinga muda de lugar se precisar.
 */
export function layMeld(cards: readonly Card[], { sets, isWild }: MeldRules): LaidMeld | null {
  if (cards.length < MIN_SIZE) return null;
  for (const wild of [null, ...cards.filter(isWild)]) {
    const naturals = cards.filter((card) => card !== wild);
    if (naturals.some(isJoker)) continue;
    const run = layRun(naturals, wild);
    if (run) return run;
    // Trinca só de curingas não existe.
    if (!sets || naturals.some(isWild)) continue;
    const set = laySet(naturals, wild);
    if (set) return set;
  }
  return null;
}
