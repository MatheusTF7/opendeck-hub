import { expect, test, vi } from 'vitest';
import { buildDeck, RANKS } from '../core/cards';
import { artUrl, backs, backUrl, decks } from './cardArt';

test.each(decks)('$label tem arte para todas as cartas', (deck) => {
  const urls = buildDeck(RANKS, 1, true).map((card) => artUrl(card, deck));
  expect(new Set(urls).size).toBe(54);
});

test('a figura é a da carta', () => {
  // Os clássicos trazem a carta no próprio arquivo: face="QH".
  const svgs = import.meta.glob<string>('../assets/classic-*/*.svg', { eager: true, query: '?raw', import: 'default' });
  for (const deck of decks.filter(({ id }) => id.startsWith('classic'))) {
    for (const card of buildDeck(RANKS)) {
      const path = artUrl(card, deck).replace(/^.*assets/, '../assets');
      expect(svgs[path]).toContain(`face="${card.replace('10', 'T')}"`);
    }
  }
});

test('todo verso tem arte', () => {
  expect(new Set(backs.map((back) => backUrl(back))).size).toBe(backs.length);
});

test('a preferência antiga abre em Mini e trocar de baralho restaura seu verso padrão', async () => {
  const saved = new Map([['opendeck:reduced-hand:', 'on']]);
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  });
  try {
    vi.resetModules();
    const art = await import('./cardArt');
    expect(art.hasReducedHand()).toBe(true);
    expect(art.currentBack().id).toBe('back-black-large');
    expect(art.currentMiniBackground()).toBe('neutral');
    art.chooseMiniBackground('classic');

    art.chooseDeck(art.decks[1]!);
    expect(art.hasReducedHand()).toBe(false);
    expect(art.currentBack().id).toBe('back-red-large');
    expect(saved.get('opendeck:reduced-hand:')).toBe('off');

    art.chooseBack(art.backs[3]!);
    art.chooseReducedHand(true);
    expect(art.currentBack().id).toBe('back-blue-custom');
    expect(art.currentMiniBackground()).toBe('classic');
    expect(saved.get('opendeck:mini-background:')).toBe('classic');
  } finally {
    vi.unstubAllGlobals();
  }
});
