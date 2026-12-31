import { expect, test } from 'vitest';
import { cameraOver, seatsOnTable, seenSide, START_ANGLE, tablePlan, turnPoint } from './camera';
import type { Rect, Side } from './tableFrame';

const areas: [string, Rect, number][] = [
  ['celular em pé', { x: 4, y: 140, width: 382, height: 420 }, 70],
  ['celular deitado', { x: 54, y: 4, width: 560, height: 260 }, 47],
  ['computador', { x: 54, y: 4, width: 1040, height: 580 }, 86],
];
const tables: Side[][] = [[0, 2], [0, 1, 3], [0, 1, 2, 3]];

test.each(areas)('%s: girar a mesa não tira ninguém do lugar nem do tampo', (_, area, cardWidth) => {
  const plan = tablePlan(area);
  for (const sides of tables) {
    const still = seatsOnTable(plan, cardWidth, sides, true).seats;
    for (const turn of [-1, 0, 1, 2, 3, 5]) {
      const { inner, hands, names } = seatsOnTable(plan, cardWidth, sides, true, turn).seats;
      const center = turnPoint({ x: inner.x + inner.width / 2, y: inner.y + inner.height / 2 }, plan, -turn);
      expect(center.x).toBeCloseTo(still.inner.x + still.inner.width / 2);
      expect(center.y).toBeCloseTo(still.inner.y + still.inner.height / 2);
      expect(inner.width).toBeCloseTo(turn % 2 === 0 ? still.inner.width : still.inner.height);
      for (const side of sides) {
        if (side === 0) continue;
        const spot = turnPoint(hands[side]!, plan, -turn);
        expect(spot.x).toBeCloseTo(still.hands[side]!.x);
        expect(spot.y).toBeCloseTo(still.hands[side]!.y);
        expect(names[side]).toBeDefined();
      }
    }
  }
});

test.each(areas)('%s: a mesa inclinada cabe no espaço dela', (_, area) => {
  for (const fixed of [true, false]) {
    const { seen } = cameraOver(area, tablePlan(area, fixed), fixed ? START_ANGLE.fixed : START_ANGLE.outside);
    expect(seen.width).toBeLessThanOrEqual(area.width + 0.1);
    expect(seen.height).toBeLessThanOrEqual(area.height + 0.1);
  }
});

test('o lado de cada um acompanha a rotação', () => {
  expect(([0, 1, 2, 3] as const).map((side) => seenSide(side, 0))).toEqual([0, 1, 2, 3]);
  expect(([0, 1, 2, 3] as const).map((side) => seenSide(side, 1))).toEqual([3, 0, 1, 2]);
  expect(seenSide(0, -1)).toBe(1);
  expect(seenSide(2, 6)).toBe(0);
});
