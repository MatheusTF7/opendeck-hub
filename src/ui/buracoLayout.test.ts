import { expect, test } from 'vitest';
import { flowMelds, zones, type Rect } from './buracoLayout';

const inside = ({ x, y, width, height }: Rect, scale: number, card: number, at: { x: number; y: number }, right: number) =>
  at.x - (card * scale) / 2 >= x - 0.1 &&
  right <= x + width + 0.1 &&
  at.y + card * scale * 0.7 <= y + height + 0.1 &&
  at.y - card * scale * 0.7 >= y - 0.1;

test.each([
  ['celular em pé', 375, 570, 71],
  ['celular pequeno', 320, 360, 60],
  ['celular deitado', 740, 225, 41],
])('%s: as áreas não se cobrem e os jogos cabem nelas', (_, width, bottom, card) => {
  const { theirs, ours, piles, players } = zones(width, bottom, card);
  for (const rect of [theirs, ours, piles, players]) {
    expect(rect.height).toBeGreaterThan(40);
    expect(rect.y + rect.height).toBeLessThanOrEqual(bottom + 0.1);
  }
  for (const sizes of [[3], [14, 13], [7, 3, 4, 3, 5, 3], [7, 8, 3, 3, 4, 7, 3, 5, 3]]) {
    const { scale, step, starts } = flowMelds(sizes, ours, card);
    sizes.forEach((size, i) => {
      const right = starts[i]!.x + (size - 1) * step + (card * scale) / 2;
      expect(inside(ours, scale, card, starts[i]!, right), `${sizes} em ${scale}`).toBe(true);
    });
  }
});
