import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { batidinhaScenarios } from '../games/batidinha/scenarios';
import { tresseteScenarios } from '../games/tressete/scenarios';
import { clearRecords, loadRecords, recordMatch, standings } from './records';

const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const names = ['Ana', 'CPU 1', 'Caio', 'CPU 2'];

test('só partidas terminadas entram no histórico, com os vencedores certos', () => {
  const match = tresseteScenarios[2]!.create();
  recordMatch('tressete', match.viewFor(0), names, [0, 2]);
  expect(loadRecords()).toEqual([]);
  match.dispatch(0, { type: 'play', card: '3S' });
  recordMatch('tressete', match.viewFor(1), names, [0, 2], 5);
  const [record] = loadRecords();
  expect(record).toMatchObject({ game: 'tressete', at: 5, winners: [0, 2], people: [0, 2] });

  const other = batidinhaScenarios[4]!.create();
  other.dispatch(0, { type: 'knock' });
  recordMatch('batidinha', other.viewFor(2), ['Caio', 'Bia', 'Ana', 'Duda'], [0, 1, 2, 3]);
  expect(loadRecords().map(({ game }) => game)).toEqual(['batidinha', 'tressete']);
  expect(standings(loadRecords(), 'tressete')).toEqual([{ name: 'Ana', played: 1, won: 1 }, { name: 'Caio', played: 1, won: 1 }]);
  expect(standings(loadRecords(), 'batidinha')[0]).toEqual({ name: 'Caio', played: 1, won: 1 });
  clearRecords();
  expect(loadRecords()).toEqual([]);
});

test('um histórico estragado não derruba a tela', () => {
  for (const saved of ['{', '{"a":1}', '[1,null,{"game":"x"}]']) {
    storage.set('opendeck:records:', saved);
    expect(loadRecords()).toEqual([]);
  }
});
