import { describe, expect, test } from 'vitest';
import { deckKey, deckPlacements, type DeckPose } from './deck';

const poses: DeckPose[] = [
  { kind: 'stack' },
  { kind: 'split' },
  { kind: 'riffle' },
  { kind: 'cut', position: 7 },
  { kind: 'crossing', position: 7 },
  { kind: 'joined', position: 7 },
];
const keys = (pose: DeckPose, size: number) =>
  deckPlacements(pose, size, { x: 0, y: 0 }, 70).map((placement) => placement.key);

describe.each([39, 40, 52])('monte de %i cartas', (size) => {
  test.each(poses)('nenhuma carta some ou se repete: $kind', (pose) => {
    const all = Array.from({ length: size }, (_, i) => deckKey(i));
    expect(keys(pose, size).sort()).toEqual(all.sort());
  });
});

test('depois do corte, as cartas de cima ficam embaixo', () => {
  expect(keys({ kind: 'joined', position: 2 }, 5)).toEqual(
    [3, 4, 0, 1, 2].map(deckKey),
  );
});
