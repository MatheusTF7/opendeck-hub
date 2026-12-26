import { describe, expect, test } from 'vitest';
import { games } from '../games';
import { drawsSeats, seatPlayers } from './draw';
import { defaultSettings, Match, settingsAt, type AnyGame } from './match';
import { seedFrom } from './rng';

const PLAYERS = ['Ana', 'Bia', 'Caio', 'Duda'];

test('só sorteia os lugares quando a mesa pediu e há mais de dois', () => {
  expect(seatPlayers(PLAYERS, { seating: 0 })).toEqual(PLAYERS);
  expect(seatPlayers(PLAYERS, {})).toEqual(PLAYERS);
  expect(drawsSeats({ seating: 1 }, 2)).toBe(false);
  const partners = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const seats = seatPlayers(PLAYERS, { seating: 1 });
    expect([...seats].sort()).toEqual(PLAYERS);
    partners.add(seats[(seats.indexOf('Ana') + 2) % 4]!);
  }
  expect([...partners].sort()).toEqual(['Bia', 'Caio', 'Duda']);
});

describe.each(games.map((game): [string, AnyGame] => [game.name, game]))('%s', (_, game) => {
  const seats = game.seatOptions.at(-1)!;
  const dealers = (starter: number) => {
    const config = game.configure(seats, { ...defaultSettings(game), starter });
    return new Set(
      Array.from({ length: 60 }, (_, seed) => Match.create(game, config, seedFrom(seed)).viewFor(0).dealer),
    );
  };

  test('começa o lugar 2, ou qualquer um com o sorteio', () => {
    expect([...dealers(0)]).toEqual([0]);
    expect(dealers(1).size).toBe(seats);
  });

  test('com dois na mesa, não oferece o sorteio de lugares', () => {
    expect(settingsAt(game, 2).map(({ id }) => id)).not.toContain('seating');
    expect(settingsAt(game, 4).map(({ id }) => id)).toContain('seating');
  });
});
