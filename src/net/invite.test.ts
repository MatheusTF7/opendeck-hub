import { expect, test } from 'vitest';
import { inviteIn, readInvite, roomHash } from './invite';

test('lê o código da sala e a oferta de um QR code', () => {
  expect(readInvite(`https://exemplo.com/jogo/${roomHash('K7M4QX')}`)).toEqual({ kind: 'room', code: 'K7M4QX' });
  expect(readInvite('https://exemplo.com/#sala=k7m4qx')).toEqual({ kind: 'room', code: 'K7M4QX' });
  expect(readInvite('https://exemplo.com/#oferta=aB9-_x')).toEqual({ kind: 'offer', offer: 'aB9-_x' });
});

test.each(['', 'https://exemplo.com/', 'https://exemplo.com/#rede', 'https://exemplo.com/#sala', '#sala=K7M4Q', '#sala=K7M4Q0'])(
  '"%s" não é um convite',
  (text) => expect(readInvite(text)).toBeNull(),
);

test('sem nada depois do #, não há convite no endereço', () => expect(inviteIn('')).toBeNull());
