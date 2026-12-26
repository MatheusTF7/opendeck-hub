import {
  checkSettings,
  defaultSettings,
  Match,
  RuleError,
  type AnyGame,
  type AnyMatch,
  type Settings,
} from '../core/match';
import { seatPlayers } from '../core/draw';
import { randomSeed } from '../core/rng';
import type { Seat } from '../core/table';
import { findGame, games, restoreMatch } from '../games';
import { SILENCE_MS, type HostMessage } from './protocol';

const NAME_LENGTH = 12;

/** Um aparelho conectado, seja qual for o transporte (WebSocket hoje, Bluetooth depois). */
export interface Connection {
  send(message: HostMessage): void;
  close(): void;
}

interface Player {
  token: string;
  name: string;
}

interface SavedRoom {
  version: 4;
  game: string;
  settings: Settings;
  seats: (Player | null)[];
  match: string | null;
  /** Não existe em salas salvas por versões anteriores. */
  skipDeal?: boolean;
}

interface RoomOptions {
  saved?: string | null;
  /** Começa uma sala vazia: do que foi salvo, só fica a preferência de pular a animação. */
  fresh?: boolean;
  /** Chamado a cada mudança, com tudo o que é preciso para retomar a sala. */
  onSave?: (saved: string) => void;
  joinUrls?: () => string[];
  now?: () => number;
  games?: readonly AnyGame[];
}

/**
 * A sala: quem está em cada lugar e a partida em andamento.
 * Roda só no host e não depende de Node nem de navegador.
 */
export class Room {
  private readonly games: readonly AnyGame[];
  private game: AnyGame;
  private settings: Settings;
  private seats: (Player | null)[];
  private match: AnyMatch | null = null;
  private skipDeal = false;
  private readonly peers = new Map<Connection, { token: string | null; lastSeen: number; isHost: boolean }>();
  private readonly now: () => number;
  private lastCheck: number;

  constructor(private readonly options: RoomOptions = {}) {
    this.now = options.now ?? Date.now;
    this.lastCheck = this.now();
    this.games = options.games ?? games;
    this.game = this.games[0]!;
    this.settings = defaultSettings(this.game);
    this.seats = emptySeats(this.game.seatOptions.at(-1)!);
    if (options.saved) this.restore(options.saved);
  }

  /** `isHost`: a conexão vem do próprio aparelho que hospeda. */
  connect(connection: Connection, isHost = false): void {
    this.peers.set(connection, { token: null, lastSeen: this.now(), isHost });
  }

  disconnect(connection: Connection): void {
    const peer = this.peers.get(connection);
    if (this.peers.delete(connection) && peer?.token) this.broadcastRoom();
  }

  /** Derruba quem parou de responder. Chame de tempos em tempos. */
  dropSilent(): void {
    const now = this.now();
    const asleep = now - this.lastCheck > SILENCE_MS / 2;
    this.lastCheck = now;
    if (asleep) {
      // Quem dormiu foi o host: os outros podem ter falado sem ele ouvir.
      for (const peer of this.peers.values()) peer.lastSeen = now;
      return;
    }
    for (const [connection, peer] of [...this.peers]) {
      if (now - peer.lastSeen <= SILENCE_MS) continue;
      connection.close();
      this.disconnect(connection);
    }
  }

  /** `raw` vem de outro aparelho: nada nele é confiável. */
  receive(connection: Connection, raw: string): void {
    const peer = this.peers.get(connection);
    if (!peer) return;
    peer.lastSeen = this.now();
    let message: Record<string, unknown>;
    try {
      message = Object(JSON.parse(raw));
    } catch {
      return;
    }
    if (message.t === 'ping') return connection.send({ t: 'pong' });
    if (message.t === 'hello') return this.hello(connection, message.token);
    if (!peer.token) return;
    try {
      this.handle(connection, peer.token, message);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      connection.send({ t: 'error', message: error.message });
    }
  }

  /** Reenvia a situação da sala a todos; use quando os endereços mudarem. */
  announce(): void {
    this.broadcastRoom();
  }

  // ---- Mensagens ----

  private hello(connection: Connection, token: unknown): void {
    if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) return;
    for (const [other, peer] of [...this.peers]) {
      if (other === connection || peer.token !== token) continue;
      this.peers.delete(other);
      other.send({ t: 'replaced' });
      other.close();
    }
    this.peers.get(connection)!.token = token;
    this.broadcastRoom();
    this.sync(connection, token);
  }

  private handle(connection: Connection, token: string, message: Record<string, unknown>): void {
    switch (message.t) {
      case 'sit':
        this.sit(token, message.seat, message.name);
        this.sync(connection, token);
        return;
      case 'stand':
        if (this.match) throw new RuleError('A partida já começou');
        this.seats[this.seatOf(token)] = null;
        this.changed();
        return;
      case 'setup':
        this.setup(token, message);
        return;
      case 'start':
        this.start(token);
        return;
      case 'action': {
        const seat = this.seatOf(token);
        if (!this.match) throw new RuleError('A partida ainda não começou');
        this.match.dispatch(seat, message.action);
        this.save();
        return;
      }
      case 'skipDeal':
        this.requireHost(connection);
        if (!this.match) return;
        // Quem pediu já pulou na própria tela.
        for (const [other, { token }] of this.peers) {
          if (other !== connection && token) other.send({ t: 'skipDeal' });
        }
        return;
      case 'alwaysSkipDeal':
        this.requireHost(connection);
        this.skipDeal = message.on === true;
        this.changed();
        return;
      case 'end':
        this.seatOf(token);
        this.match = null;
        this.changed();
        return;
    }
  }

  private requireHost(connection: Connection): void {
    if (!this.peers.get(connection)?.isHost) throw new RuleError('Só o anfitrião pode pular a animação');
  }

  private sit(token: string, seat: unknown, name: unknown): void {
    if (typeof seat !== 'number' || !(seat in this.seats)) throw new RuleError('Lugar inválido');
    const current = this.seats.findIndex((player) => player?.token === token);
    if (this.match && current >= 0) throw new RuleError('Você já está na partida');
    const occupant = this.seats[seat];
    if (occupant && occupant.token !== token && this.isOnline(occupant)) {
      throw new RuleError('Esse lugar já está ocupado');
    }
    if (current >= 0) this.seats[current] = null;
    this.seats[seat] = { token, name: cleanName(name) || `Jogador ${seat + 1}` };
    this.changed();
  }

  private setup(token: string, message: Record<string, unknown>): void {
    const { game: id, seats: count } = message;
    this.seatOf(token);
    if (this.match) throw new RuleError('A partida já começou');
    const game = findGame(id, this.games);
    if (!game) throw new RuleError('Jogo desconhecido');
    if (typeof count !== 'number' || !game.seatOptions.includes(count)) {
      throw new RuleError('Número de jogadores inválido');
    }
    const settings = checkSettings(game, message.settings);
    // Cada um fica onde está; só quem perdeu o lugar vai para um vazio.
    const seats = [...this.seats.slice(0, count), ...emptySeats(count - this.seats.length)];
    for (const player of this.seats.slice(count)) {
      if (!player) continue;
      const free = seats.indexOf(null);
      if (free < 0) throw new RuleError('Há mais gente sentada do que lugares nessa mesa');
      seats[free] = player;
    }
    this.game = game;
    this.settings = settings;
    this.seats = seats;
    this.changed();
  }

  private start(token: string): void {
    this.seatOf(token);
    if (this.match) throw new RuleError('A partida já começou');
    if (this.seats.includes(null)) throw new RuleError('Faltam jogadores');
    this.seats = seatPlayers(this.seats, this.settings);
    const config = this.game.configure(this.seats.length, this.settings);
    this.host(Match.create(this.game, config, randomSeed()));
    this.changed();
    for (const [connection, peer] of this.peers) this.sync(connection, peer.token);
  }

  // ---- Estado ----

  private host(match: AnyMatch): void {
    this.match = match;
    for (let seat = 0; seat < match.seatCount; seat++) {
      match.subscribe(seat, ({ events, view }) =>
        this.connectionAt(seat)?.send({ t: 'update', events, view }),
      );
    }
  }

  private seatOf(token: string): Seat {
    const seat = this.seats.findIndex((player) => player?.token === token);
    if (seat < 0) throw new RuleError('Escolha um lugar primeiro');
    return seat;
  }

  private connectionAt(seat: Seat): Connection | undefined {
    const token = this.seats[seat]?.token;
    return [...this.peers].find(([, peer]) => token && peer.token === token)?.[0];
  }

  private isOnline(player: Player): boolean {
    return [...this.peers.values()].some((peer) => peer.token === player.token);
  }

  private sync(connection: Connection, token: string | null): void {
    const seat = this.seats.findIndex((player) => player && player.token === token);
    if (this.match && seat >= 0) connection.send({ t: 'sync', view: this.match.viewFor(seat) });
  }

  private changed(): void {
    this.save();
    this.broadcastRoom();
  }

  private broadcastRoom(): void {
    const seats = this.seats.map(
      (player) => player && { name: player.name, online: this.isOnline(player) },
    );
    const joinUrls = this.options.joinUrls?.() ?? [];
    for (const [connection, { token, isHost }] of this.peers) {
      if (!token) continue;
      const seat = this.seats.findIndex((player) => player?.token === token);
      connection.send({
        t: 'room',
        room: {
          playing: this.match !== null,
          game: this.game.id,
          settings: this.settings,
          you: seat < 0 ? null : seat,
          host: isHost,
          skipDeal: this.skipDeal,
          seats,
          joinUrls,
        },
      });
    }
  }

  private save(): void {
    const saved: SavedRoom = {
      version: 4,
      game: this.game.id,
      settings: this.settings,
      seats: this.seats,
      match: this.match?.serialize() ?? null,
      skipDeal: this.skipDeal,
    };
    this.options.onSave?.(JSON.stringify(saved));
  }

  private restore(saved: string): void {
    try {
      const data = JSON.parse(saved) as SavedRoom;
      const game = findGame(data.game, this.games);
      if (this.options.fresh) {
        this.skipDeal = data.skipDeal === true;
        return;
      }
      if (data.version !== 4 || !game?.seatOptions.includes(data.seats.length)) return;
      // Regras criadas depois de a sala ser salva entram com o padrão.
      const settings = checkSettings(game, { ...defaultSettings(game), ...data.settings });
      const match = data.match === null ? null : restoreMatch(data.match, this.games);
      this.game = game;
      this.settings = settings;
      this.seats = data.seats;
      this.skipDeal = data.skipDeal === true;
      if (match) this.host(match);
    } catch {
      // Arquivo corrompido: começa uma sala nova.
    }
  }
}

const emptySeats = (count: number): null[] => Array.from({ length: Math.max(count, 0) }, () => null);

function cleanName(name: unknown): string {
  if (typeof name !== 'string') return '';
  return [...name.replace(/\p{C}/gu, '').trim()].slice(0, NAME_LENGTH).join('');
}
