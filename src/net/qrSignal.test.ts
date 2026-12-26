import { expect, test } from 'vitest';
import { offerTag, packAnswer, packOffer, QrSignalError, unpackAnswer, unpackOffer } from './qrSignal';

const fingerprint = Array.from({ length: 32 }, (_, i) => (i * 7).toString(16).padStart(2, '0').toUpperCase()).join(':');
const sdpWith = (...candidates: string[]) =>
  [
    'v=0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'a=ice-ufrag:aB+/',
    'a=ice-pwd:abcdefghijklmnopqrstuv+/',
    `a=fingerprint:sha-256 ${fingerprint}`,
    'a=setup:actpass',
    ...candidates.map((candidate) => `a=candidate:${candidate}`),
    '',
  ].join('\r\n');
const name = '0a1b2c3d-1111-4222-8333-444455556666.local';
const sdp = sdpWith(
  `1 1 udp 2122260223 ${name} 54321 typ host generation 0`,
  '2 1 udp 2122194687 192.168.0.15 443 typ host',
  '3 1 tcp 1518280447 192.168.0.15 9 typ host tcptype active',
  '4 1 udp 2122194687 fe80::1 5000 typ host',
);

test('a oferta vai e volta com chave, impressão digital e endereços', () => {
  const packed = packOffer(sdp);
  expect(packed).toMatch(/^[\w-]+$/);
  expect(packed.length).toBeLessThan(150);
  const back = unpackOffer(packed);
  expect(back).toContain('a=ice-ufrag:aB+/\r\n');
  expect(back).toContain('a=ice-pwd:abcdefghijklmnopqrstuv+/\r\n');
  expect(back).toContain(`a=fingerprint:sha-256 ${fingerprint}\r\n`);
  expect(back).toContain(`${name} 54321 typ host`);
  expect(back).toContain('192.168.0.15 443 typ host');
  expect(back.match(/a=candidate/g)).toHaveLength(2);
});

test('a resposta diz a qual convite pertence, mesmo lida do SDP remontado', () => {
  const tag = offerTag(unpackOffer(packOffer(sdp)));
  expect(tag).toBe(offerTag(sdp));
  const answer = unpackAnswer(packAnswer(sdp, tag));
  expect(answer.tag).toBe(tag);
  expect(answer.sdp).toContain('a=setup:passive');
});

test('recusa QR codes de outra coisa, cortados ou com linhas injetadas', () => {
  const packed = packOffer(sdp);
  for (const text of ['', '!!', packed.slice(0, 40), packed.slice(0, -3), packAnswer(sdp, '00000000')]) {
    expect(() => unpackOffer(text)).toThrow(QrSignalError);
  }
  for (const text of ['https://exemplo.com', packed, 'OPENDECK1:', `OPENDECK1:${packed}`]) {
    expect(() => unpackAnswer(text)).toThrow(QrSignalError);
  }
  const bytes = atob(packed.replaceAll('-', '+').replaceAll('_', '/'));
  const injected = btoa(bytes.replace('aB+/', 'a\r\nb'));
  expect(() => unpackOffer(injected)).toThrow(QrSignalError);
});

test('sem endereço na rede, avisa em vez de gerar um QR code inútil', () => {
  expect(() => packOffer(sdpWith())).toThrow('Wi-Fi');
});
