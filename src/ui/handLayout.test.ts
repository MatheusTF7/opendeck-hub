import { expect, test } from 'vitest';
import { fanOf, layoutHand } from './handLayout';

test.each([
  [320, 61],
  [375, 71],
  [740, 41],
  [1366, 88],
])('o leque cabe em %i px de largura', (width, cardWidth) => {
  const cardHeight = cardWidth * 1.4;
  for (const count of [1, 2, 3, 9, 11, 22, 40]) {
    const { height, pose } = fanOf(count, width, cardWidth);
    let before = -Infinity;
    for (let i = 0; i < count; i++) {
      const { x, y, rotation } = pose(i);
      const angle = Math.abs(rotation) * (Math.PI / 180);
      const halfWidth = (cardWidth * Math.cos(angle) + cardHeight * Math.sin(angle)) / 2;
      const halfHeight = (cardHeight * Math.cos(angle) + cardWidth * Math.sin(angle)) / 2;
      const about = `carta ${i} de ${count}`;
      expect(Math.abs(x) + halfWidth, about).toBeLessThanOrEqual(width / 2);
      expect(y + halfHeight, about).toBeLessThanOrEqual(0.1);
      // As cartas do meio podem passar um pouco: é a folga que a mesa já reserva.
      expect(halfHeight - y, about).toBeLessThanOrEqual(height + cardHeight * 0.2);
      expect(x, about).toBeGreaterThan(before);
      before = x;
    }
  }
});

test('o leque é simétrico e a carta do meio fica em pé', () => {
  const { pose } = fanOf(11, 375, 71);
  expect(pose(5)).toMatchObject({ x: 0, rotation: 0 });
  expect(pose(0).x).toBeCloseTo(-pose(10).x);
  expect(pose(0).y).toBeGreaterThan(pose(5).y);
});

test.each(['line', 'fan'] as const)('%s só divide a mão quando falta largura', (style) => {
  const width = 375;
  const cardWidth = 63;
  for (const [count, rows] of [[24, 2], [36, 3]] as const) {
    const wide = layoutHand(style, count, 740, 42);
    expect(wide.height).toBe(layoutHand(style, count, 740, 42, false).height);

    const hand = layoutHand(style, count, width, cardWidth);
    const perRow = Math.ceil(count / rows);
    let previousOffset = Infinity;
    let height = 0;
    for (let row = 0; row < rows; row++) {
      const start = row * perRow;
      const single = layoutHand(style, perRow, width, cardWidth, false);
      const offset = single.pose(0).y - hand.pose(start).y;
      expect(offset).toBeLessThan(previousOffset);
      previousOffset = offset;
      height = Math.max(height, single.height + offset);
      for (let index = 0; index < perRow; index++) {
        const original = single.pose(index);
        expect(hand.pose(start + index)).toMatchObject({ x: original.x, rotation: original.rotation });
        expect(hand.pose(start + index).y).toBeCloseTo(original.y - offset);
      }
    }
    expect(previousOffset).toBeCloseTo(0);
    expect(hand.height).toBeCloseTo(height);
  }
});
