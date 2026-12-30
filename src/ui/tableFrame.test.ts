import { expect, test } from 'vitest';
import { actionsWidth, isWide, NAME_HEIGHT, seatsAround, type Rect, type Side } from './tableFrame';

const overlap = (a: Rect, b: Rect) =>
  a.x + a.width > b.x + 0.1 && b.x + b.width > a.x + 0.1 && a.y + a.height > b.y + 0.1 && b.y + b.height > a.y + 0.1;
const expectInside = (outer: Rect, inner: Rect, about: string) => {
  expect(inner.x, about).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y, about).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width, about).toBeLessThanOrEqual(outer.x + outer.width);
  expect(inner.y + inner.height, about).toBeLessThanOrEqual(outer.y + outer.height);
};
/** Uma faixa ao longo da borda: nas laterais, em pé. */
const strip = (upright: boolean, x: number, y: number, length: number, depth: number): Rect =>
  upright
    ? { x: x - depth / 2, y: y - length / 2, width: depth, height: length }
    : { x: x - length / 2, y: y - depth / 2, width: length, height: depth };

const surfaces: [string, Rect, number][] = [
  ['celular em pé', { x: 4, y: 84, width: 382, height: 560 }, 64],
  ['celular pequeno', { x: 4, y: 84, width: 312, height: 330 }, 53],
  ['celular deitado', { x: 4, y: 4, width: 667, height: 300 }, 47],
  ['celular pequeno deitado', { x: 4, y: 4, width: 412, height: 230 }, 39],
  ['computador', { x: 4, y: 4, width: 1098, height: 610 }, 86],
];
const tables: Side[][] = [[0, 2], [0, 1, 3], [0, 1, 2, 3]];

test.each(surfaces)('%s: nomes e mãos ficam na borda de cada um, sem cobrir nada', (name, surface, cardWidth) => {
  for (const sides of tables) {
    for (const showHands of [true, false]) {
      const { inner, names, hands } = seatsAround(surface, cardWidth, sides, showHands);
      const about = `${name}, lugares ${sides}, mãos ${showHands}`;
      expectInside(surface, inner, about);
      const taken: Rect[] = [inner];
      for (const side of sides) {
        if (side === 0) continue;
        const upright = side !== 2;
        const spot = names[side]!;
        const hand = hands[side]!;
        expect(spot.rotation, about).toBe({ 1: 90, 2: 0, 3: -90 }[side]);
        expect(spot.maxWidth, about).toBeGreaterThan(70);
        const reach = spot.maxWidth / 2;
        const rects = [strip(upright, spot.x + spot.away.x * reach, spot.y + spot.away.y * reach, spot.maxWidth, NAME_HEIGHT)];
        expect(hand.length > 0, about).toBe(showHands);
        if (showHands) rects.push(strip(upright, hand.x, hand.y, hand.length, hand.depth));
        for (const rect of rects) {
          expectInside(surface, rect, about);
          for (const other of taken) expect(overlap(rect, other), about).toBe(false);
          taken.push(rect);
        }
      }
    }
  }
});

test('esconder as mãos dos outros devolve espaço à mesa', () => {
  const [, surface, cardWidth] = surfaces[0]!;
  const width = (showHands: boolean) => seatsAround(surface, cardWidth, [0, 1, 2, 3], showHands).inner.width;
  expect(width(false)).toBeGreaterThan(width(true));
});

test('só a tela deitada tem a coluna de ações, e a mesa fica com a maior parte', () => {
  expect(isWide(390, 844)).toBe(false);
  expect(isWide(844, 390)).toBe(true);
  expect(isWide(1366, 768)).toBe(true);
  for (const width of [568, 844, 1366, 2560]) expect(actionsWidth(width) / width).toBeLessThan(0.27);
});
