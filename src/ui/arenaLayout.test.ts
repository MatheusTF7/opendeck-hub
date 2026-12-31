import { expect, test } from 'vitest';
import { arenaBuracoPiles, arenaBuracoSlots, pairPiles, trickSlots } from './arenaLayout';
import { turnPoint } from './camera';
import type { Rect } from './tableFrame';

function expectInside(outer: Rect, inner: Rect) {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.001);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - 0.001);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 0.001);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 0.001);
}

const overlap = (a: Rect, b: Rect) =>
  a.x + a.width > b.x && b.x + b.width > a.x && a.y + a.height > b.y && b.y + b.height > a.y;

test.each([
  ['em linha', { x: 8, y: 200, width: 304, height: 80 }, 58],
  ['em duas linhas', { x: 260, y: 40, width: 150, height: 250 }, 47],
] as const)('o lixo continua no mesmo alvo quando passa de vazio a cheio (%s)', (_, piles, cardWidth) => {
  for (const hasMortos of [true, false]) {
    const slots = arenaBuracoSlots(piles, hasMortos);
    const empty = arenaBuracoPiles(piles, cardWidth, 0, false, hasMortos);
    const open = arenaBuracoPiles(piles, cardWidth, 70, false, hasMortos);
    const closed = arenaBuracoPiles(piles, cardWidth, 70, true, hasMortos);
    expect(Boolean(slots.mortos)).toBe(hasMortos);
    const rects = [slots.stock, slots.discard, ...(slots.mortos ? [slots.mortos] : [])];
    rects.forEach((a, i) => {
      expectInside(piles, a);
      rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false));
    });
    expect(open.pile).toHaveLength(70);
    expect(open.pileRect).toEqual(empty.pileRect);
    expect(closed.pileRect).toEqual(open.pileRect);
    expect(new Set(closed.pile.map(({ x }) => x)).size).toBe(1);
    const width = open.scale * cardWidth;
    const height = width * 1.4;
    const at = ({ x, y }: { x: number; y: number }) => ({ x: x - width / 2, y: y - height / 2, width, height });
    expectInside(slots.stock, at(open.stock));
    expectInside(slots.discard, open.pileRect);
    open.pile.forEach((point) => expectInside(open.pileRect, at(point)));
  }
});

test.each([
  [{ x: 40, y: 120, width: 300, height: 420 }, 64],
  [{ x: 40, y: 40, width: 600, height: 240 }, 47],
])('na vaza, cada vaga fica do lado do seu jogador e dentro da mesa', (area, cardWidth) => {
  const { scale, slots } = trickSlots(area, cardWidth, 1.5);
  const rects = Object.values(slots);
  rects.forEach((a, i) => {
    expectInside(area, a);
    expect(a.width).toBeGreaterThan(cardWidth * scale);
    rects.slice(i + 1).forEach((b) => expect(overlap(a, b)).toBe(false));
  });
  expect(slots[3].x).toBeLessThan(slots[0].x);
  expect(slots[1].x).toBeGreaterThan(slots[0].x);
  expect(slots[2].y).toBeLessThan(slots[0].y);
});

test('as duas pilhas cabem e continuam no mesmo lugar do tampo quando a mesa gira', () => {
  const area = { x: 10, y: 20, width: 340, height: 240 };
  const center = { x: 180, y: 140 };
  const start = pairPiles(area, 70, { largest: 1.5, label: 18 });
  expect(start.first.x).toBeLessThan(start.second.x);
  for (const turn of [-1, 0, 1, 2, 3, 4]) {
    const seen = turn % 2 === 0 ? area : { x: 60, y: -30, width: 240, height: 340 };
    const { first, second } = pairPiles(seen, 70, { largest: 1.5, label: 18, turn });
    for (const { x, y, width, height } of [first, second]) {
      expect(x).toBeGreaterThanOrEqual(seen.x);
      expect(y).toBeGreaterThanOrEqual(seen.y);
      expect(x + width).toBeLessThanOrEqual(seen.x + seen.width);
      expect(y + height).toBeLessThanOrEqual(seen.y + seen.height);
    }
    const apart = Math.abs(first.x - second.x) >= first.width || Math.abs(first.y - second.y) >= first.height;
    expect(apart).toBe(true);
    // Desfeita a rotação, a primeira fica sempre à esquerda da segunda.
    const back = turnPoint({ x: first.x + first.width / 2, y: first.y + first.height / 2 }, seen, -turn);
    expect(back.x).toBeLessThan(center.x);
    expect(back.y).toBeCloseTo(center.y);
  }
});
