import { expect, test } from 'vitest';
import { defaultSettings, Match } from '../core/match';
import { seedFrom } from '../core/rng';
import { games } from './index';
import { buraco, defaultConfig, GO_OUT, partnerOf } from './buraco/rules';
import { playCpu } from './cpu';
import { CPU_LEVELS } from './cpuDifficulty';

const tables = games.flatMap((game) => game.seatOptions.flatMap((seats) =>
  CPU_LEVELS.map(({ value: level, label }) => ({ game, name: game.name, seats, level, label })),
));

test.each(tables)('$name com $seats lugares chega ao fim da rodada no nível $label', ({ game, seats, level }) => {
  const match = Match.create(game, game.configure(seats, defaultSettings(game)), seedFrom(13));
  for (let i = 0; i < 600; i++) {
    const { phase, turn } = match.viewFor(0);
    if (phase === 'roundOver' || phase === 'handOver' || match.isOver) return;
    expect(playCpu(match, turn, level), `${phase}, lugar ${turn + 1}`).toBe(true);
  }
  throw new Error('A rodada não terminou');
});

test('a CPU responde ao parceiro e joga com lixo fechado, mortos e saída do emburricado', () => {
  const config = { ...defaultConfig, seats: 4, handSize: 11, closedPile: true, mortoCount: 2, goOut: GO_OUT.clean };
  const state = buraco.setup(config, seedFrom(26));
  state.buried = [true, true];
  const match = Match.fromState(buraco, state);
  match.dispatch(state.turn, { type: 'ask' });
  expect(playCpu(match, partnerOf(state.turn))).toBe(true);
  expect(match.viewFor(state.turn).asked).toBe('yes');

  for (let i = 0; i < 600; i++) {
    const { phase, turn } = match.viewFor(0);
    if (phase === 'roundOver' || match.isOver) return;
    expect(playCpu(match, turn), `${phase}, lugar ${turn + 1}`).toBe(true);
  }
  throw new Error('A rodada não terminou');
});
