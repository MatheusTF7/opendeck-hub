import { expect, test, vi } from 'vitest';
import { defaultSettings, Match } from '../core/match';
import { seedFrom } from '../core/rng';
import { batidinha } from '../games/batidinha/rules';
import { buraco, defaultConfig } from '../games/buraco/rules';
import { configFor, tressete } from '../games/tressete/rules';
import { loadSession, localPort, newSession } from './session';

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
    expect(loadSession()?.humanSeat).toBeUndefined();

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

test('uma partida com CPU mantém o lugar sorteado e retoma só a próxima jogada automática', () => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.useFakeTimers();
  try {
    const drawn = newSession(
      { game: tressete.id, seats: 4, settings: { ...defaultSettings(tressete), seating: 1 } },
      ['Ana', 'CPU 1', 'CPU 2', 'CPU 3'],
      false,
      { humanSeat: 0 },
    );
    expect(drawn.names[drawn.humanSeat!]).toBe('Ana');
    expect(drawn.names[(drawn.humanSeat! + 2) % 4]).toMatch(/^CPU /);

    const match = Match.create(tressete, configFor(4), seedFrom(1));
    const session = { ...drawn, match, names: ['CPU 1', 'CPU 2', 'Ana', 'CPU 3'], humanSeat: 2 };
    const first = localPort(session, () => {});
    const cutter = match.viewFor(2).turn;
    expect(cutter).not.toBe(first.seat);
    first.ready?.(cutter);
    first.close?.();
    vi.runAllTimers();
    expect(match.viewFor(2).phase).toBe('cut');

    const saved = loadSession()!;
    expect(saved.cpuLevels).toEqual({ opponents: 1, partner: 1 });
    saved.cpuLevels = { opponents: 2, partner: 0 };
    const port = localPort(saved, () => {});
    expect(port.seat).toBe(2);
    const update = vi.fn();
    port.subscribe(2, update);
    port.ready?.(cutter);
    port.ready?.(cutter);
    vi.runAllTimers();
    expect(update).toHaveBeenCalledTimes(1);
    expect(port.viewFor(2).phase).toBe('play');
    expect(loadSession()?.match.serialize()).toBe(saved.match.serialize());
    expect(loadSession()?.cpuLevels).toEqual({ opponents: 2, partner: 0 });
    expect(update.mock.calls[0]![0].events.filter((event: { type: string; seat?: number; cards?: unknown }) =>
      event.type === 'cardsDealt' && event.seat !== 2 && event.cards !== null,
    )).toEqual([]);

    port.ready?.(2);
    port.ready?.(null);
    vi.runAllTimers();
    expect(update).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test('a CPU usa a dificuldade da sua posição em relação ao jogador', () => {
  vi.useFakeTimers();
  try {
    for (const [seat, expected] of [[3, '4S'], [2, '3S']] as const) {
      const state = tressete.setup(configFor(4), seedFrom(7));
      tressete.apply(state, state.turn, { type: 'cut', position: 20 });
      state.turn = seat;
      state.hands[seat] = ['3S', '4S'];
      const match = Match.fromState(tressete, state);
      const port = localPort({
        match, humanSeat: 1, names: ['CPU 1', 'Ana', 'CPU 2', 'CPU 3'], hideHands: false,
        cpuLevels: { partner: 0, opponents: 2 },
      }, () => {}, { temporary: true });

      port.ready?.(seat);
      vi.runAllTimers();
      expect(match.viewFor(1).trick).toEqual([{ seat, card: expected }]);
    }
  } finally {
    vi.useRealTimers();
  }
});

test('deixar passar na batidinha entrega a vez à CPU mesmo sem animação', () => {
  vi.useFakeTimers();
  try {
    const state = batidinha.setup(batidinha.configure(3, defaultSettings(batidinha)), seedFrom(7));
    state.phase = 'claim';
    state.turn = 1;
    state.claimants = [0];
    const match = Match.fromState(batidinha, state);
    const port = localPort({ match, humanSeat: 0, names: ['Ana', 'CPU 1', 'CPU 2'], hideHands: false }, () => {}, { temporary: true });
    port.subscribe(0, ({ events, view }) => {
      if (events.length === 0) port.ready?.(view.turn);
    });

    port.send(0, { type: 'pass' });
    vi.runAllTimers();
    expect(port.viewFor(0).phase).toBe('discard');
    expect(port.viewFor(0).turn).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});
