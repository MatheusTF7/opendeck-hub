import { beforeEach, expect, test, vi } from 'vitest';
import type { TresseteView } from '../games/tressete/rules';
import type { HostMessage } from './protocol';

type Handler = (event: { id: number; data?: string }) => void;
const native = vi.hoisted(() => ({
  handlers: {} as Record<string, Handler>,
  sent: [] as { id: number; data: string }[],
  addresses: ['192.168.0.7'],
  start: vi.fn(),
  stop: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({
    start: native.start,
    stop: native.stop,
    addresses: async () => ({ addresses: native.addresses }),
    send: async (message: { id: number; data: string }) => void native.sent.push(message),
    disconnect: async () => {},
    addListener: async (event: string, handler: Handler) => {
      native.handlers[event] = handler;
      return { remove: async () => void delete native.handlers[event] };
    },
  }),
}));

const storage = new Map<string, string>();
vi.stubGlobal('location', { search: '' });
vi.stubGlobal('localStorage', {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => void storage.set(key, value),
});
const { AppHost } = await import('./appHost');

beforeEach(() => {
  storage.clear();
  native.sent = [];
  native.start.mockReset().mockResolvedValue({ port: 5181 });
});

async function hostPlayer(host: Awaited<ReturnType<typeof AppHost.open>>) {
  const inbox: HostMessage[] = [];
  const link = host.connect({ onMessage: (message) => inbox.push(message), onStatus() {} });
  await Promise.resolve();
  const room = () => inbox.filter((message) => message.t === 'room').at(-1)!.room;
  return { link, inbox, room };
}

test('anfitrião e convidado jogam na mesma sala, e a partida sobrevive a fechar o app', async () => {
  const host = await AppHost.open();
  const me = await hostPlayer(host);
  expect(me.room().joinUrls).toEqual(['http://192.168.0.7:5181/#rede']);
  me.link.send({ t: 'sit', seat: 0, name: 'Eu' });

  const guests = [1, 2, 3];
  const say = (id: number, message: unknown) =>
    native.handlers.message!({ id, data: JSON.stringify(message) });
  for (const id of guests) {
    native.handlers.open!({ id });
    say(id, { t: 'hello', token: String(id).repeat(32) });
    say(id, { t: 'sit', seat: id, name: `C${id}` });
  }
  me.link.send({ t: 'start', target: 21 });
  say(3, { t: 'action', action: { type: 'cut', position: 5 } });
  await Promise.resolve();
  const mine = me.inbox.at(-1)!;
  expect(mine.t === 'update' && (mine.view as TresseteView).hand).toHaveLength(10);
  const theirs = native.sent.filter(({ id }) => id === 2).map(({ data }) => data);
  expect(JSON.parse(theirs.at(-1)!)).toMatchObject({ t: 'update', view: { seat: 2 } });

  native.handlers.close!({ id: 2 });
  await Promise.resolve();
  expect(me.room().seats[2]).toEqual({ name: 'C2', online: false });

  me.link.stop();
  host.close();
  expect(native.stop).toHaveBeenCalled();
  const again = await hostPlayer(await AppHost.open());
  expect(again.room()).toMatchObject({ playing: true, you: 0 });
});

test('se a porta não abre, o erro chega à tela e nada fica pendurado', async () => {
  native.start.mockRejectedValue(new Error('Não foi possível abrir a sala neste celular'));
  await expect(AppHost.open()).rejects.toThrow('abrir a sala');
  expect(Object.keys(native.handlers)).toEqual([]);
});
