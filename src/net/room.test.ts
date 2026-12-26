import { beforeEach, describe, expect, test } from 'vitest';
import type { AnyGame } from '../core/match';
import type { Seat } from '../core/table';
import { tressete, type TresseteView } from '../games/tressete/rules';
import type { HostMessage, RoomInfo } from './protocol';
import { Room, type Connection } from './room';

class Phone implements Connection {
  inbox: HostMessage[] = [];
  closed = false;
  constructor(
    private room: Room,
    readonly token: string,
    isHost = false,
  ) {
    room.connect(this, isHost);
    this.say({ t: 'hello', token });
  }
  send(message: HostMessage) {
    this.inbox.push(structuredClone(message));
  }
  close() {
    this.closed = true;
  }
  say(message: unknown) {
    this.room.receive(this, JSON.stringify(message));
  }
  sit(seat: Seat, name = `J${seat}`) {
    this.say({ t: 'sit', seat, name });
  }
  get info(): RoomInfo {
    return this.inbox.filter((message) => message.t === 'room').at(-1)!.room;
  }
  get view(): TresseteView {
    return this.inbox.filter((m) => m.t === 'sync' || m.t === 'update').at(-1)!.view as TresseteView;
  }
  get error(): string | undefined {
    const last = this.inbox.at(-1);
    return last?.t === 'error' ? last.message : undefined;
  }
}

const token = (n: number) => String(n).repeat(32);
let room: Room;
let saved = '';
let clock = 0;
let phones: Phone[];

beforeEach(() => {
  clock = 0;
  room = new Room({ onSave: (data) => (saved = data), now: () => clock });
  phones = [0, 1, 2, 3].map((seat) => {
    const phone = new Phone(room, token(seat));
    phone.sit(seat);
    return phone;
  });
});
const start = () => phones[0]!.say({ t: 'start' });
const cutDeck = () => phones[3]!.say({ t: 'action', action: { type: 'cut', position: 9 } });

describe('sala', () => {
  test('mostra quem está em cada lugar e limpa os nomes', () => {
    phones[1]!.sit(1, '  Bia\u0000\u202e com nome enorme  ');
    expect(phones[2]!.info).toMatchObject({ you: 2, playing: false });
    expect(phones[2]!.info.seats[1]).toEqual({ name: 'Bia com nome', online: true });
  });

  test('não senta em lugar ocupado, mas assume o de quem caiu', () => {
    const guest = new Phone(room, token(9));
    guest.sit(1);
    expect(guest.error).toContain('ocupado');
    room.disconnect(phones[1]!);
    expect(phones[0]!.info.seats[1]!.online).toBe(false);
    guest.sit(1, 'Eva');
    expect(guest.info.you).toBe(1);
  });

  test('só começa com quatro jogadores, por quem está sentado', () => {
    new Phone(room, token(9)).say({ t: 'start' });
    phones[3]!.say({ t: 'stand' });
    start();
    expect(phones[0]!.error).toBe('Faltam jogadores');
    phones[3]!.sit(3);
    start();
    expect(phones.map((phone) => phone.view.seat)).toEqual([0, 1, 2, 3]);
  });

  test('ignora mensagens malformadas e quem não se apresentou', () => {
    const stranger = { send: () => { throw new Error('não deveria responder'); }, close() {} };
    room.connect(stranger);
    for (const raw of ['', '{', 'null', '7', '[]', '{"t":"sit","seat":0}', '{"t":"hello","token":"x"}']) {
      room.receive(stranger, raw);
    }
    for (const seat of [-1, 4, '0', null, 'length', 1.5]) phones[0]!.say({ t: 'sit', seat });
    expect(phones[0]!.info.seats.map((seat) => seat?.name)).toEqual(['J0', 'J1', 'J2', 'J3']);
  });
});

describe('partida', () => {
  test('cada um joga só no próprio lugar e não recebe cartas dos outros', () => {
    start();
    phones[0]!.say({ t: 'action', action: { type: 'cut', position: 9 } });
    expect(phones[0]!.error).toContain('vez');
    cutDeck();
    const everything = JSON.stringify(phones[0]!.inbox);
    for (const phone of phones.slice(1)) {
      expect(phone.view.hand).toHaveLength(10);
      for (const card of phone.view.hand) expect(everything).not.toContain(`"${card}"`);
    }
  });

  test('quem volta recebe o mesmo lugar e a mão atual', () => {
    start();
    cutDeck();
    const { hand } = phones[2]!.view;
    room.disconnect(phones[2]!);
    const [card] = phones[1]!.view.playable;
    phones[1]!.say({ t: 'action', action: { type: 'play', card } });
    const back = new Phone(room, token(2));
    expect(back.info).toMatchObject({ you: 2, playing: true });
    expect(back.view).toMatchObject({ hand, turn: 2, trick: [{ seat: 1, card }] });
  });

  test('outro aparelho assume o lugar de quem caiu; o dono antigo não recebe mais a mão', () => {
    start();
    cutDeck();
    const { hand } = phones[2]!.view;
    room.disconnect(phones[2]!);
    const spare = new Phone(room, token(9));
    spare.sit(2, 'Reserva');
    expect(spare.view.hand).toEqual(hand);
    const former = new Phone(room, token(2));
    expect(former.info.you).toBeNull();
    expect(former.inbox.some((message) => message.t === 'sync')).toBe(false);
  });

  test('abrir em outra aba derruba a anterior', () => {
    const second = new Phone(room, token(0));
    expect(phones[0]!.closed).toBe(true);
    expect(phones[0]!.inbox.at(-1)).toEqual({ t: 'replaced' });
    room.disconnect(phones[0]!); // o fechamento chega depois e não pode afetar a nova
    expect(second.info.seats[0]!.online).toBe(true);
  });

  test('derruba quem ficou em silêncio e mantém quem responde', () => {
    for (clock = 2_000; clock <= 14_000; clock += 2_000) {
      for (const phone of phones.slice(1)) phone.say({ t: 'ping' });
      room.dropSilent();
    }
    expect(phones.map((phone) => phone.closed)).toEqual([true, false, false, false]);
    expect(phones[1]!.info.seats[0]!.online).toBe(false);
  });

  test('se o host dormiu, ninguém é derrubado antes de ter chance de falar', () => {
    clock = 60_000;
    room.dropSilent();
    expect(phones.some((phone) => phone.closed)).toBe(false);
  });

  test('o host pode reiniciar no meio da mão', () => {
    start();
    cutDeck();
    const { view } = phones[1]!;
    room = new Room({ saved });
    const back = new Phone(room, token(1));
    expect(back.view).toEqual(view);
    back.say({ t: 'action', action: { type: 'play', card: view.playable[0] } });
    expect(back.view.turn).toBe(2);
    expect(new Phone(new Room({ saved: '{"version":1' }), token(1)).info.playing).toBe(false);
  });

  test('só o anfitrião pula a animação, para todos os outros', () => {
    const host = new Phone(room, token(0), true);
    start();
    host.say({ t: 'start' });
    phones[1]!.say({ t: 'skipDeal' });
    expect(phones[1]!.error).toContain('anfitrião');
    phones[1]!.say({ t: 'alwaysSkipDeal', on: true });
    expect(phones[1]!.info).toMatchObject({ host: false, skipDeal: false });
    const skipped = (phone: Phone) => phone.inbox.filter(({ t }) => t === 'skipDeal').length;
    expect(skipped(phones[2]!)).toBe(0);
    host.say({ t: 'skipDeal' });
    expect([host, ...phones.slice(1)].map(skipped)).toEqual([0, 1, 1, 1]);
  });

  test('pular sempre vale para a sala e continua depois de reabrir', () => {
    const host = new Phone(room, token(0), true);
    host.say({ t: 'alwaysSkipDeal', on: true });
    expect(phones[2]!.info).toMatchObject({ host: false, skipDeal: true });
    const again = new Phone(new Room({ saved }), token(0), true);
    expect(again.info).toMatchObject({ host: true, skipDeal: true });
  });

  test('sala salva antes de uma regra nova continua, com o padrão dela', () => {
    start();
    const old = JSON.parse(saved);
    delete old.settings.packet;
    delete old.skipDeal;
    const back = new Phone(new Room({ saved: JSON.stringify(old) }), token(2));
    expect(back.info).toMatchObject({ playing: true, skipDeal: false, settings: { packet: 5 } });
  });

  test('encerrar volta todos para a sala, nos mesmos lugares', () => {
    start();
    phones[3]!.say({ t: 'end' });
    expect(phones[0]!.info).toMatchObject({ playing: false, you: 0 });
  });
});

test('com o sorteio, todos continuam na mesa e cada um recebe a mão do novo lugar', () => {
  const settings = { ...phones[0]!.info.settings, seating: 1 };
  phones[0]!.say({ t: 'setup', game: 'tressete', seats: 4, settings });
  const orders = new Set<string>();
  for (let i = 0; i < 30; i++) {
    start();
    const names = phones[0]!.info.seats.map((player) => player!.name);
    orders.add(names.join());
    expect([...names].sort()).toEqual(['J0', 'J1', 'J2', 'J3']);
    phones.forEach((phone, n) => {
      expect(names[phone.info.you!]).toBe(`J${n}`);
      expect(phone.view.seat).toBe(phone.info.you);
    });
    phones[0]!.say({ t: 'end' });
  }
  expect(orders.size).toBeGreaterThan(1);
});

test('uma sala nova não herda a partida nem os lugares, só a preferência da animação', () => {
  const host = new Phone(room, token(0), true);
  host.say({ t: 'alwaysSkipDeal', on: true });
  host.say({ t: 'start' });
  const fresh = new Phone(new Room({ saved, fresh: true }), token(0), true);
  expect(fresh.info).toMatchObject({ playing: false, you: null, skipDeal: true });
  expect(fresh.info.seats.every((player) => player === null)).toBe(true);
});

/** Jogo mínimo de 2 a 4 lugares: cada um passa a vez para o seguinte. */
const passing: AnyGame = {
  id: 'passar',
  name: 'Passar',
  seatOptions: [2, 3, 4],
  partners: false,
  settings: [
    { id: 'target', label: 'Pontos', default: 5, min: 1, max: 9 },
    { id: 'rule', label: 'Regra', default: 0, choices: [{ value: 0, label: 'a' }, { value: 3, label: 'b' }] },
  ],
  configure: (seats, { target, rule }) => ({ seats, target, rule }),
  setup: (config) => ({ ...config, turn: 0 }),
  seatCount: (state) => state.seats,
  isOver: () => false,
  apply(draft) {
    draft.turn = (draft.turn + 1) % draft.seats;
    return ['passou'];
  },
  viewFor: (state, seat) => ({ ...state, seat }),
  eventFor: (event) => event,
};

describe('escolha do jogo', () => {
  const games = [tressete, passing];
  const agreed = { target: 7, rule: 3 };
  const setup = (phone: Phone, game: unknown, seats: unknown, settings: unknown = agreed) =>
    phone.say({ t: 'setup', game, seats, settings });

  beforeEach(() => {
    room = new Room({ games, onSave: (data) => (saved = data) });
    phones = [0, 1, 2, 3].map((n) => new Phone(room, token(n)));
  });

  test.each([2, 3, 4])('joga e retoma com %i lugares', (count) => {
    phones[0]!.sit(0);
    setup(phones[0]!, 'passar', count);
    for (let seat = 1; seat < count; seat++) phones[seat]!.sit(seat);
    expect(phones[3]!.info).toMatchObject({ game: 'passar', settings: agreed, playing: false });
    expect(phones[3]!.info.seats).toHaveLength(count);
    phones[0]!.say({ t: 'start' });
    phones[0]!.say({ t: 'action', action: {} });
    const last = phones[count - 1]!;
    expect(last.view).toMatchObject({ seat: count - 1, seats: count, ...agreed, turn: 1 });
    setup(phones[0]!, 'tressete', 4);
    expect(phones[0]!.error).toBe('A partida já começou');

    const back = new Phone(new Room({ games, saved }), token(count - 1));
    expect(back.info).toMatchObject({ game: 'passar', playing: true, you: count - 1 });
    expect(back.view).toEqual(last.view);
  });

  test('ao diminuir a mesa, quem perdeu o lugar vai para um vazio', () => {
    phones[0]!.sit(0);
    phones[3]!.sit(3);
    setup(phones[0]!, 'passar', 2);
    expect(phones[3]!.info).toMatchObject({ you: 1 });
    expect(phones[3]!.info.seats.map((player) => player?.name)).toEqual(['J0', 'J3']);
  });

  test('não deixa ninguém de pé, nem aceita jogo ou mesa que não existe', () => {
    for (const seat of [0, 1, 2]) phones[seat]!.sit(seat);
    setup(phones[0]!, 'passar', 2);
    expect(phones[0]!.error).toContain('mais gente sentada');
    setup(phones[0]!, 'xadrez', 2);
    expect(phones[0]!.error).toBe('Jogo desconhecido');
    for (const seats of [1, 5, '2', null, 2.5]) {
      setup(phones[0]!, 'passar', seats);
      expect(phones[0]!.error).toBe('Número de jogadores inválido');
    }
    for (const settings of [null, {}, { target: 7 }, { target: 0, rule: 3 }, { target: 1.5, rule: 3 }, { target: 7, rule: 1 }]) {
      setup(phones[0]!, 'passar', 4, settings);
      expect(phones[0]!.error).toContain('valor inválido');
    }
    setup(phones[3]!, 'passar', 4);
    expect(phones[3]!.error).toBe('Escolha um lugar primeiro');
    expect(phones[0]!.info).toMatchObject({ game: 'tressete' });
  });
});
