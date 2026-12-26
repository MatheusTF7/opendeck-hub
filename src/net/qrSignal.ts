/**
 * Descrições do WebRTC em um texto curto o bastante para um QR code fácil de ler.
 * Vai só o que muda de um aparelho para outro; o resto do SDP é remontado de um modelo.
 */
export type QrKind = 'offer' | 'answer';

/** Letras e números que nunca aparecem no começo de um link: separa a resposta de outros QR codes. */
const ANSWER_PREFIX = 'OPENDECK1:';
const OFFER_VERSION = 1;
const ANSWER_VERSION = 2;
const TAG_SIZE = 4;
const FINGERPRINT_SIZE = 32;
const IPV4 = 4;
const MDNS = 6;
/** PCs com redes virtuais listam vários endereços; mais que isso só deixaria o QR code denso. */
const MAX_ADDRESSES = 8;

export class QrSignalError extends Error {}

export interface PackedAnswer {
  /** Convite a que esta resposta pertence. */
  tag: string;
  sdp: string;
}

export function packOffer(sdp: string): string {
  return toBase64([OFFER_VERSION, ...pack(sdp)]);
}

export function unpackOffer(text: string): string {
  const reader = new Reader(fromBase64(text));
  if (reader.byte() !== OFFER_VERSION) throw new QrSignalError('Convite inválido');
  return unpack(reader, 'offer');
}

export function packAnswer(sdp: string, tag: string): string {
  return ANSWER_PREFIX + toBase64([ANSWER_VERSION, ...hexToBytes(tag), ...pack(sdp)]);
}

export function unpackAnswer(text: string): PackedAnswer {
  if (!text.startsWith(ANSWER_PREFIX)) throw new QrSignalError('Este QR code não é de um jogador');
  const reader = new Reader(fromBase64(text.slice(ANSWER_PREFIX.length)));
  if (reader.byte() !== ANSWER_VERSION) throw new QrSignalError('QR code inválido');
  const tag = bytesToHex(reader.take(TAG_SIZE));
  return { tag, sdp: unpack(reader, 'answer') };
}

/** Identifica um convite: cada um tem a própria chave, e portanto a própria impressão digital. */
export function offerTag(sdp: string): string {
  return bytesToHex(fingerprintOf(sdp).slice(0, TAG_SIZE));
}

// ---- SDP ----

function pack(sdp: string): number[] {
  const addresses = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)]
    .map(([, host, port]) => packAddress(host!, Number(port)))
    .filter((address) => address !== null)
    .slice(0, MAX_ADDRESSES);
  if (addresses.length === 0) throw new QrSignalError('Conecte este aparelho ao Wi-Fi');
  return [
    ...packText(field(sdp, 'ice-ufrag')),
    ...packText(field(sdp, 'ice-pwd')),
    ...fingerprintOf(sdp),
    ...addresses.flat(),
  ];
}

function unpack(reader: Reader, kind: QrKind): string {
  const ufrag = reader.text(/^[A-Za-z0-9+/]{4,}$/);
  const pwd = reader.text(/^[A-Za-z0-9+/]{22,}$/);
  const fingerprint = bytesToHex(reader.take(FINGERPRINT_SIZE)).toUpperCase().match(/../g)!.join(':');
  const addresses: string[] = [];
  while (!reader.done && addresses.length < MAX_ADDRESSES) addresses.push(unpackAddress(reader));
  if (addresses.length === 0) throw new QrSignalError('QR code inválido');
  return [
    'v=0',
    'o=- 1 1 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    `a=fingerprint:sha-256 ${fingerprint}`,
    // O anfitrião começa a criptografia: só ele sabe quando os dois lados já se conhecem.
    `a=setup:${kind === 'offer' ? 'active' : 'passive'}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    ...addresses.map(
      (address, index) => `a=candidate:${index + 1} 1 udp ${2122260223 - index * 256} ${address} typ host`,
    ),
    '',
  ].join('\r\n');
}

function field(sdp: string, name: string): string {
  const value = new RegExp(`^a=${name}:(\\S+)`, 'm').exec(sdp)?.[1];
  if (!value) throw new QrSignalError('Este navegador não consegue abrir a ligação direta');
  return value;
}

function fingerprintOf(sdp: string): number[] {
  const hex = /^a=fingerprint:sha-256 (\S+)/im.exec(sdp)?.[1]?.replaceAll(':', '');
  if (hex?.length !== FINGERPRINT_SIZE * 2) {
    throw new QrSignalError('Este navegador não consegue abrir a ligação direta');
  }
  return hexToBytes(hex);
}

/** O navegador dá o IP da rede ou, para escondê-lo, um nome `<uuid>.local`. */
function packAddress(host: string, port: number): number[] | null {
  const end = [port >> 8, port & 255];
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (ip) return [IPV4, ...ip.slice(1).map(Number), ...end];
  const name = /^([0-9a-f-]{36})\.local$/i.exec(host)?.[1]?.replaceAll('-', '');
  return name?.length === 32 ? [MDNS, ...hexToBytes(name), ...end] : null;
}

function unpackAddress(reader: Reader): string {
  const type = reader.byte();
  let host: string;
  if (type === IPV4) host = reader.take(4).join('.');
  else if (type === MDNS) {
    host = bytesToHex(reader.take(16)).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5.local');
  } else throw new QrSignalError('QR code inválido');
  return `${host} ${reader.byte() * 256 + reader.byte()}`;
}

// ---- Bytes ----

/** Lê dados que vieram de outro aparelho: nada neles é confiável. */
class Reader {
  private at = 0;
  constructor(private readonly bytes: number[]) {}

  get done(): boolean {
    return this.at >= this.bytes.length;
  }

  take(count: number): number[] {
    const part = this.bytes.slice(this.at, this.at + count);
    if (part.length < count) throw new QrSignalError('QR code incompleto');
    this.at += count;
    return part;
  }

  byte(): number {
    return this.take(1)[0]!;
  }

  /** O padrão impede que o texto injete linhas no SDP. */
  text(pattern: RegExp): string {
    const text = String.fromCharCode(...this.take(this.byte()));
    if (!pattern.test(text)) throw new QrSignalError('QR code inválido');
    return text;
  }
}

const packText = (text: string) => [text.length, ...[...text].map((char) => char.charCodeAt(0))];
const hexToBytes = (hex: string) => hex.match(/../g)!.map((pair) => parseInt(pair, 16));
const bytesToHex = (bytes: number[]) => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');

const toBase64 = (bytes: number[]) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

function fromBase64(text: string): number[] {
  try {
    return [...atob(text.replaceAll('-', '+').replaceAll('_', '/'))].map((char) => char.charCodeAt(0));
  } catch {
    throw new QrSignalError('QR code inválido');
  }
}
