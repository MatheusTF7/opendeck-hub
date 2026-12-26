import { expect, test } from 'vitest';
import { games } from '../games';
import { covers } from './covers';

test('todo jogo tem capa', () => {
  expect(Object.keys(covers).sort()).toEqual(games.map(({ id }) => id).sort());
});
