import { expect, test } from 'vitest';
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
