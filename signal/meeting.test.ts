import { beforeEach, expect, test } from 'vitest';
import type { SignalReply } from '../src/net/signalProtocol';
import { Meeting, type Peer, type Role } from './meeting';

let open: FakePeer[];
let owner: string | undefined;
let meeting: Meeting;

class FakePeer implements Peer {
  role: Role = { kind: 'new' };
  inbox: SignalReply[] = [];
  constructor() {
    open.push(this);
  }
  send(reply: SignalReply) {
    this.inbox.push(reply);
  }
  close() {
    open = open.filter((peer) => peer !== this);
  }
  say(message: unknown) {
    return meeting.receive(this, JSON.stringify(message));
  }
  get last() {
    return this.inbox.at(-1);
  }
}

const key = 'a'.repeat(32);
const sdp = { sdp: { type: 'offer', sdp: 'x' } };

beforeEach(() => {
  open = [];
  owner = undefined;
  meeting = new Meeting(() => open, { get: async () => owner, set: async (k) => void (owner = k) });
});

test('apresenta convidado e anfitrião, em qualquer ordem de chegada', async () => {
  const [early, host, late] = [new FakePeer(), new FakePeer(), new FakePeer()];
  await early.say({ t: 'guest' });
  expect(early.last).toEqual({ t: 'waiting' });
  await host.say({ t: 'host', key });
  expect(host.last).toEqual({ t: 'hosting' });
  expect(early.last).toEqual({ t: 'ready' });
  await late.say({ t: 'guest' });
  expect(late.last).toEqual({ t: 'ready' });

  await late.say({ t: 'signal', data: sdp });
  const received = host.last as { from: string };
  expect(received).toMatchObject({ t: 'signal', data: sdp });
  await host.say({ t: 'signal', to: received.from, data: sdp });
  expect(late.last).toEqual({ t: 'signal', data: sdp });
  expect(early.last).toEqual({ t: 'ready' }); // a conversa é só entre os dois
});

test('só o dono da chave hospeda; ao voltar, substitui a conexão antiga', async () => {
  const [host, thief, again] = [new FakePeer(), new FakePeer(), new FakePeer()];
  await host.say({ t: 'host', key });
  await thief.say({ t: 'host', key: 'b'.repeat(32) });
  expect(thief.last).toEqual({ t: 'taken' });
  expect(open).toContain(host);
  await again.say({ t: 'host', key });
  expect(host.last).toEqual({ t: 'replaced' });
  expect(open).toEqual([again]);
});

test('derruba mensagens inválidas e troca de papel', async () => {
  for (const raw of ['{', 'x'.repeat(20_000), new ArrayBuffer(4)]) {
    const peer = new FakePeer();
    await meeting.receive(peer, raw);
    expect(open).not.toContain(peer);
  }
  const guest = new FakePeer();
  await guest.say({ t: 'signal', data: sdp }); // sem se apresentar: ignorado
  await guest.say({ t: 'guest' });
  await guest.say({ t: 'host', key });
  expect(open).not.toContain(guest);
  expect(owner).toBeUndefined();
});
