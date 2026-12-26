import { beforeEach, describe, expect, test } from 'vitest';
import type { Seat } from '../core/table';
import type { TresseteView } from '../games/tressete/rules';
import type { HostMessage, RoomInfo } from './protocol';
import { Room, type Connection } from './room';

class Phone implements Connection {
  inbox: HostMessage[] = [];
  closed = false;
  constructor(
    private room: Room,
    readonly token: string,
  ) {
    room.connect(this);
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
    return this.inbox.filter((m) => m.t === 'sync' || m.t === 'update').at(-1)!.view;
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
const start = () => phones[0]!.say({ t: 'start', target: 21 });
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
    new Phone(room, token(9)).say({ t: 'start', target: 21 });
    phones[3]!.say({ t: 'stand' });
    start();
    expect(phones[0]!.error).toBe('Faltam jogadores');
    phones[3]!.sit(3);
    phones[0]!.say({ t: 'start', target: 0 });
    expect(phones[0]!.error).toBe('Pontuação inválida');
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

  test('encerrar volta todos para a sala, nos mesmos lugares', () => {
    start();
    phones[3]!.say({ t: 'end' });
    expect(phones[0]!.info).toMatchObject({ playing: false, you: 0 });
  });
});
