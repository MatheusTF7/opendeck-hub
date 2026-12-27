import { expect, test } from 'vitest';
import { arenaBuraco, arenaBuracoPiles, arenaSlots } from './arenaLayout';
import type { Rect } from './buracoLayout';

const frames = [
  { area: { x: 8, y: 106, width: 304, height: 235 }, cardWidth: 58, wide: false },
  { area: { x: 16, y: 101, width: 536, height: 100 }, cardWidth: 38, wide: true },
];

function expectInside(outer: Rect, inner: Rect) {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 0.001);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 0.001);
}

test.each(frames)('a Arena reserva uma área para cada lado e outra para as pilhas (deitada: $wide)', ({ area, cardWidth, wide }) => {
  for (const seats of [2, 3, 4]) {
    const { ours, rivals, piles } = arenaBuraco(area, cardWidth, seats, wide);
    const fields = [ours, ...rivals];
    expect(fields.flatMap(({ sides }) => sides).sort()).toEqual(seats === 2 ? [0, 2] : seats === 3 ? [0, 1, 3] : [0, 1, 2, 3]);
    const rects = [...fields.map(({ rect }) => rect), piles];
    fields.forEach(({ rect, melds }) => expectInside(rect, melds));
    for (const [i, a] of rects.entries()) {
      expectInside(area, a);
      for (const b of rects.slice(i + 1)) {
        expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
      }
    }
  }
});

test.each(frames)('o lixo continua no mesmo alvo quando passa de vazio a cheio (deitada: $wide)', ({ area, cardWidth, wide }) => {
  const { piles } = arenaBuraco(area, cardWidth, 4, wide);
  const [stockSlot, , discardSlot] = arenaSlots(piles, 3);
  const empty = arenaBuracoPiles(piles, cardWidth, 0, false);
  const open = arenaBuracoPiles(piles, cardWidth, 70, false);
  const closed = arenaBuracoPiles(piles, cardWidth, 70, true);
  expect(open.pile).toHaveLength(70);
  expect(open.pileRect).toEqual(empty.pileRect);
  expect(closed.pileRect).toEqual(open.pileRect);
  expect(new Set(closed.pile.map(({ x }) => x)).size).toBe(1);
  const width = open.scale * cardWidth;
  const height = width * 1.4;
  const at = ({ x, y }: { x: number; y: number }) => ({ x: x - width / 2, y: y - height / 2, width, height });
  expectInside(stockSlot!, at(open.stock));
  expectInside(discardSlot!, open.pileRect);
  open.pile.forEach((point) => expectInside(open.pileRect, at(point)));
});
