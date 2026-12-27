import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

test('os tamanhos da carta e do índice têm padrões próprios e são salvos separadamente', async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });

  vi.resetModules();
  const sizes = await import('./cardSize');
  expect(sizes.cardWidthAtSize(80)).toBe(72);
  expect(sizes.currentCardIndexSize()).toBe(100);
  sizes.chooseCardIndexSize(85);
  expect(sizes.cardWidthAtSize(80)).toBe(72);
  sizes.chooseCardSize(75);
  expect(sizes.cardWidthAtSize(80)).toBe(60);
  expect(sizes.currentCardIndexSize()).toBe(85);

  vi.resetModules();
  const reloaded = await import('./cardSize');
  expect(reloaded.currentCardSize()).toBe(75);
  expect(reloaded.currentCardIndexSize()).toBe(85);
});
