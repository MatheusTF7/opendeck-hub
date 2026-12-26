import { expect, test } from 'vitest';
import { flowMelds, layPiles, meldArea, zones, type Rect } from './buracoLayout';

const expectInside = (area: Rect, at: { x: number; y: number }, right: number, w: number, about: string) => {
  expect(at.x - w / 2, about).toBeGreaterThanOrEqual(area.x - 0.1);
  expect(right, about).toBeLessThanOrEqual(area.x + area.width + 0.1);
  expect(at.y - w * 0.7, about).toBeGreaterThanOrEqual(area.y - 0.1);
  expect(at.y + w * 0.7, about).toBeLessThanOrEqual(area.y + area.height + 0.1);
};
const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width - 0.1 && b.x < a.x + a.width - 0.1 && a.y < b.y + b.height - 0.1 && b.y < a.y + a.height - 0.1;

const deals = [[], [3], [14, 13], [7, 3, 4, 3, 5, 3], [7, 8, 3, 3, 4, 7, 3, 5, 3]];

test.each([
  ['celular em pé', { width: 375, height: 812, cardWidth: 71, handHeight: 131 }],
  ['celular pequeno', { width: 320, height: 568, cardWidth: 61, handHeight: 114 }],
  ['celular deitado', { width: 740, height: 360, cardWidth: 41, handHeight: 81 }],
  ['tablet em pé', { width: 768, height: 1024, cardWidth: 96, handHeight: 173 }],
  ['computador', { width: 1366, height: 768, cardWidth: 88, handHeight: 160 }],
])('%s: as áreas não se cobrem e tudo cabe nelas', (_, size) => {
  for (const theirs of deals) {
    for (const ours of deals) {
      for (const pile of [0, 1, 12, 30]) {
        const table = zones(size, { theirs, ours, pile });
        const about = `${theirs} contra ${ours}, lixo ${pile}`;
        expect(overlap(table.theirs, table.ours), about).toBe(false);
        expect(overlap(table.theirs, table.piles), about).toBe(false);
        expect(overlap(table.ours, table.piles), about).toBe(false);
        for (const [sizes, zone] of [[theirs, table.theirs], [ours, table.ours]] as const) {
          const area = meldArea(zone, table.strip);
          const { scale, step, starts } = flowMelds(sizes, area, size.cardWidth);
          const w = size.cardWidth * scale;
          sizes.forEach((count, i) =>
            expectInside(area, starts[i]!, starts[i]!.x + (count - 1) * step + w / 2, w, about),
          );
        }
        const piles = layPiles(table.piles, size.cardWidth, pile, true, false);
        const w = size.cardWidth * piles.scale;
        for (const at of [piles.stock, ...piles.pile]) expectInside(table.piles, at, at.x + w / 2, w, about);
      }
    }
  }
});

test.each([
  ['em pé', { width: 375, height: 812, cardWidth: 71, handHeight: 131 }],
  ['deitado', { width: 740, height: 360, cardWidth: 41, handHeight: 81 }],
])('%s: recolher uma área dá espaço à outra, sem cobrir nada', (_, size) => {
  const content = { theirs: [7, 3, 4], ours: [7, 8, 3, 3, 4, 7, 3, 5, 3], pile: 12 };
  const area = ({ width, height }: Rect) => width * height;
  const open = zones(size, content);
  for (const [theirs, ours] of [[true, false], [false, true], [true, true]] as const) {
    const table = zones(size, { ...content, hidden: { theirs, ours } });
    expect(overlap(table.theirs, table.ours)).toBe(false);
    expect(overlap(table.theirs, table.piles)).toBe(false);
    expect(overlap(table.ours, table.piles)).toBe(false);
    if (theirs) expect(table.theirs.height).toBe(table.strip + 2);
    else expect(area(table.theirs)).toBeGreaterThan(area(open.theirs));
    if (ours) expect(table.ours.height).toBe(table.strip + 2);
    else expect(area(table.ours)).toBeGreaterThan(area(open.ours));
  }
});

test('quem tem mais jogos ganha mais espaço no celular em pé', () => {
  const size = { width: 375, height: 812, cardWidth: 71, handHeight: 131 };
  const { theirs, ours } = zones(size, { theirs: [3], ours: [7, 8, 3, 3, 4, 7, 3, 5, 3], pile: 4 });
  expect(ours.height).toBeGreaterThan(theirs.height);
});
