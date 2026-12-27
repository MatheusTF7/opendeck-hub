import { beforeEach, expect, test, vi } from 'vitest';

const storage = new Map<string, string>();
vi.stubGlobal('location', { search: '' });
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
});
const { loadChoice, saveChoice } = await import('./choices');
const { describeRules } = await import('./rulesForm');

beforeEach(() => storage.clear());

test('lembra a escolha de cada jogo', () => {
  const choice = loadChoice('buraco');
  expect(choice).toMatchObject({ seats: 4, settings: { target: 1200, falls: 1 } });
  saveChoice({ ...choice, seats: 2, settings: { ...choice.settings, falls: 0 } });
  expect(loadChoice('buraco')).toMatchObject({ seats: 2, settings: { target: 1200, falls: 0 } });
  expect(loadChoice('tressete')).toMatchObject({ seats: 4, settings: { target: 21 } });
});

test.each(['{', 'null', '{"seats":9,"settings":{"target":7}}'])('ignora uma escolha inválida: %s', (saved) => {
  storage.set('opendeck:choice:buraco:', saved);
  expect(loadChoice('buraco')).toMatchObject({ seats: 4, settings: { target: 1200 } });
});

test('o resumo traz o principal e o que foge do padrão', () => {
  const choice = loadChoice('buraco');
  expect(describeRules(choice)).toBe('1200 pontos, 15 cartas, sem mortos');
  expect(describeRules({ ...choice, settings: { ...choice.settings, mortoCount: 2, closedPile: 1 } })).toBe(
    '1200 pontos, 15 cartas, dois mortos de 11, descarte fechado',
  );
});
