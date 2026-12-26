import { CODE_PATTERN } from './signalProtocol';

/** Sala sem código, só com convites por QR code; no endereço, ela sobrevive a recarregar. */
export const HOST_HASH = '#sala';
const ROOM_HASH = '#sala=';
/** Convite para a ligação direta, que vale para um jogador só. */
export const OFFER_HASH = '#oferta=';

export const roomHash = (code: string) => ROOM_HASH + code;

export type Invite = { kind: 'room'; code: string } | { kind: 'offer'; offer: string };

/** O convite que veio depois do `#` de um endereço; null se não houver um. */
export function inviteIn(hash: string): Invite | null {
  if (hash.startsWith(OFFER_HASH)) return { kind: 'offer', offer: hash.slice(OFFER_HASH.length) };
  if (!hash.startsWith(ROOM_HASH)) return null;
  const code = hash.slice(ROOM_HASH.length).toUpperCase();
  return CODE_PATTERN.test(code) ? { kind: 'room', code } : null;
}

/**
 * O convite em um QR code lido pela câmera. Só interessa o que vem depois do `#`: o site do
 * endereço não importa, porque a página nunca sai do lugar.
 */
export function readInvite(text: string): Invite | null {
  const hash = text.indexOf('#');
  return hash < 0 ? null : inviteIn(text.slice(hash).trim());
}
