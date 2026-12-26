/**
 * Conversa com o serviço que apresenta os celulares uns aos outros.
 * Ele só repassa os dados para abrir a conexão direta; a partida nunca passa por ele.
 */
export const SIGNAL_PATH = '/signal/';
/** Sem 0/O, 1/I/L: o código também pode ser lido em voz alta e digitado. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_LENGTH = 6;
export const CODE_PATTERN = /^[2-9A-HJKMNP-Z]{6}$/;

export type RtcSignal =
  | { sdp: { type: 'offer' | 'answer'; sdp: string } }
  | { candidate: { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null } };

export type SignalRequest =
  /** A chave prova que é o mesmo anfitrião voltando para a sala dele. */
  | { t: 'host'; key: string }
  | { t: 'guest' }
  /** `to` só vale vindo do anfitrião; o convidado sempre fala com ele. */
  | { t: 'signal'; to?: string; data: RtcSignal };

export type SignalReply =
  | { t: 'hosting' }
  /** O código já é de outro anfitrião. */
  | { t: 'taken' }
  /** O mesmo anfitrião abriu a sala em outro lugar. */
  | { t: 'replaced' }
  /** O anfitrião está presente: pode ligar para ele. */
  | { t: 'ready' }
  /** Ainda não há anfitrião; `ready` vem quando ele chegar. */
  | { t: 'waiting' }
  | { t: 'signal'; from?: string; data: RtcSignal };
