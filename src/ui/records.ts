import { outcomeOf } from '../games/outcome';
import { readSaved, writeSaved } from '../net/storage';

/** Uma partida terminada. Fica só neste aparelho. */
export interface MatchRecord {
  game: string;
  /** Quando terminou, em ms. */
  at: number;
  names: string[];
  /** Lugares de pessoas; os outros eram da CPU. */
  people: number[];
  winners: number[];
  score: string;
}

const KEY = 'records';
const MOST = 200;

const isRecord = (value: any): value is MatchRecord =>
  typeof value?.game === 'string' && typeof value.at === 'number' && typeof value.score === 'string' &&
  Array.isArray(value.names) && Array.isArray(value.people) && Array.isArray(value.winners);

/** Da mais nova para a mais antiga. */
export function loadRecords(): MatchRecord[] {
  try {
    const saved: unknown = JSON.parse(readSaved(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(isRecord) : [];
  } catch {
    return [];
  }
}

/** Guarda o resultado, se a partida terminou. */
export function recordMatch(game: string, view: unknown, names: readonly string[], people: readonly number[], at = Date.now()): void {
  const outcome = outcomeOf(game, view);
  if (!outcome) return;
  const record: MatchRecord = { game, at, names: [...names], people: [...people], ...outcome };
  writeSaved(KEY, JSON.stringify([record, ...loadRecords()].slice(0, MOST)));
}

export const clearRecords = () => writeSaved(KEY, '[]');

/** Partidas e vitórias de cada pessoa em um jogo, de quem mais venceu para quem menos venceu. */
export function standings(records: readonly MatchRecord[], game: string): { name: string; played: number; won: number }[] {
  const totals = new Map<string, { name: string; played: number; won: number }>();
  for (const record of records) {
    if (record.game !== game) continue;
    for (const seat of record.people) {
      const name = record.names[seat] ?? '';
      const total = totals.get(name) ?? { name, played: 0, won: 0 };
      total.played++;
      if (record.winners.includes(seat)) total.won++;
      totals.set(name, total);
    }
  }
  return [...totals.values()].sort((a, b) => b.won - a.won || a.played - b.played || a.name.localeCompare(b.name));
}
