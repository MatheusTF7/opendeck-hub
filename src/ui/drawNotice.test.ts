import { expect, test } from 'vitest';
import { defaultSettings } from '../core/match';
import { findGame } from '../games';
import { describeDraw } from './drawNotice';

const NAMES = ['Ana', 'Bia', 'Caio', 'Duda'];
const draw = (game: string, seats: number, drawn: object) =>
  describeDraw(
    { game, seats, settings: { ...defaultSettings(findGame(game)!), ...drawn } },
    NAMES.slice(0, seats),
    1,
  );

test('conta só o que foi sorteado', () => {
  expect(draw('buraco', 4, {})).toBeNull();
  expect(draw('buraco', 4, { starter: 1 })).toBe('Sorteio: Bia começa.');
  expect(draw('buraco', 4, { seating: 1 })).toBe('Sorteio: Ana e Caio contra Bia e Duda. Bia começa.');
  expect(draw('batidinha', 3, { seating: 1 })).toBe('Sorteio: Ana, Bia, Caio. Bia começa.');
  expect(draw('buraco', 2, { seating: 1 })).toBeNull();
});
