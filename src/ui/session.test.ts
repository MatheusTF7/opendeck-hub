import { expect, test, vi } from 'vitest';
import { Match } from '../core/match';
import { seedFrom } from '../core/rng';
import { buraco, defaultConfig } from '../games/buraco/rules';
import { loadSession, localPort } from './session';

test('abrir e terminar um cenário preserva a partida local salva', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  try {
    const config = { ...defaultConfig, seats: 2 };
    const session = { names: ['Ana', 'Bia'], hideHands: true, match: Match.create(buraco, config, seedFrom(1)) };
    localPort(session, () => {});
    const saved = loadSession()?.match.serialize();
    expect(saved).toBe(session.match.serialize());

    const state = buraco.setup(config, seedFrom(2));
    const hand = state.hands[0]!;
    const card = hand.pop()!;
    state.stock.push(...hand);
    state.hands[0] = [card];
    state.turn = 0;
    state.phase = 'play';
    state.score = [config.target - 1, 0];
    const match = Match.fromState(buraco, state);
    const port = localPort({ ...session, hideHands: false, match }, () => {}, { temporary: true });
    expect(loadSession()?.match.serialize()).toBe(saved);

    port.send(0, { type: 'discard', card });
    expect(match.isOver).toBe(true);
    expect(loadSession()?.match.serialize()).toBe(saved);
  } finally {
    vi.unstubAllGlobals();
  }
});
