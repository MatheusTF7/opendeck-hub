import { expect, test } from 'vitest';
import { fanOf } from './handLayout';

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
