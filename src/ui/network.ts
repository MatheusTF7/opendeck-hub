import { RuleError, type SeatUpdate, type SeatView } from '../core/match';
import { outcomeOf } from '../games/outcome';
import { savedName, type HostLink, type LinkHandlers } from '../net/client';
import type { LinkLog } from '../net/linkLog';
import type { ClientMessage, HostMessage, RoomInfo } from '../net/protocol';
import type { QrInvite } from '../net/qrLink';
import type { GameChoice } from './choices';
import { h } from './dom';
import { showDraw } from './drawNotice';
import { Lobby } from './lobby';
import { notice } from './notice';
import { openQrInvite } from './qrInvite';
import { recordMatch } from './records';
import type { AnyPort, GameTable } from './table';
import { tableOf } from './tables';
import { keepScreenOn } from './wakeLock';

type Listener = (update: SeatUpdate<unknown, SeatView>) => void;

interface NetworkOptions {
  connect(handlers: LinkHandlers): HostLink;
  /** A sala roda neste aparelho: sair dela a fecha para todos. */
  hosting: boolean;
  /** Chamar alguém sem depender de serviço nenhum; só para quem hospeda no navegador. */
  invite?: (log: LinkLog) => Promise<QrInvite>;
  /** Convidado de uma sala sem endereço: só o anfitrião pode chamar mais gente. */
  joinedByQr?: boolean;
  /** O jogo escolhido antes de abrir a sala. Não muda uma sala em que já há mais gente. */
  choice?: GameChoice;
  onExit(): void;
}

/** Partida em rede vista deste aparelho: conexão, sala e mesa. */
export class NetworkGame {
  private readonly banner = notice('banner');
  private connectionProblem: string | null = null;
  private readonly leaveDialog = h('dialog', { className: 'result' });
  private readonly lobby: Lobby;
  private readonly letScreenSleep = keepScreenOn();
  private client: HostLink;
  private room: RoomInfo | null = null;
  private view: SeatView | null = null;
  private table: GameTable | null = null;
  /** Jogo e tamanho da mesa aberta. */
  private tableKind = '';
  private listener: Listener | null = null;
  /** A partida acabou de começar. */
  private starting = false;
  private inviting: ReturnType<typeof openQrInvite> | null = null;
  private choice: GameChoice | undefined;

  constructor(
    private readonly root: HTMLElement,
    private readonly options: NetworkOptions,
  ) {
    this.choice = options.choice;
    this.lobby = new Lobby({
      send: (message) => this.send(message),
      onLeave: () => this.leaveLobby() || this.exit(),
      hosting: options.hosting,
      joinedByQr: options.joinedByQr ?? false,
      ...(options.invite && { onInvite: () => this.openInvite() }),
    });
    document.body.append(this.banner.element, this.leaveDialog);
    root.replaceChildren(this.lobby.element);
    this.client = this.connect();
  }

  private connect(): HostLink {
    return this.options.connect({
      onMessage: (message) => this.receive(message),
      onStatus: (problem) => {
        // Tentativas sucessivas podem repetir o mesmo aviso, mesmo depois de ele fechar.
        if (problem === this.connectionProblem) return;
        this.connectionProblem = problem;
        if (problem === null) this.banner.dismiss();
        else this.banner.show(problem);
      },
    });
  }

  private openInvite(): void {
    this.inviting?.close();
    this.inviting = openQrInvite(this.options.invite!);
  }

  /** O botão de voltar do navegador: true se a pessoa continua aqui, talvez diante de uma pergunta. */
  back(): boolean {
    if (this.lobby.closeSheet()) return true;
    if (this.inviting?.isOpen) {
      this.inviting.close();
      return true;
    }
    if (this.table && !this.table.isOver) {
      if (!this.leaveDialog.open) this.askToLeave();
      return true;
    }
    if (this.leaveLobby()) return true;
    this.close();
    return false;
  }

  private exit(): void {
    this.close();
    this.options.onExit();
  }

  private close(): void {
    this.inviting?.close();
    this.lobby.close();
    this.client.stop();
    this.letScreenSleep();
    this.closeTable();
    this.banner.dismiss();
    this.banner.element.remove();
    this.leaveDialog.remove();
  }

  private send(message: ClientMessage): void {
    if (!this.client.send(message)) throw new RuleError('Sem conexão com a sala');
  }

  private receive(message: HostMessage): void {
    switch (message.t) {
      case 'room':
        // Na reconexão, a partida já estava em andamento: não há sorteio para contar.
        this.starting = this.room?.playing === false && message.room.playing;
        this.room = message.room;
        this.lobby.update(message.room);
        this.propose(message.room);
        if (this.table) this.updateTable(message.room);
        return;
      case 'sync':
        this.view = message.view;
        // Outro lugar, jogo ou número de jogadores: refaz a mesa.
        if (this.table?.seat !== message.view.seat || this.tableKind !== this.roomKind()) {
          this.closeTable();
        }
        if (this.table) this.table.sync(message.view);
        else this.openTable();
        this.announceDraw();
        return;
      case 'update': {
        const { game } = this.room!;
        const ended = !outcomeOf(game, this.view) && outcomeOf(game, message.view);
        this.view = message.view;
        if (ended) {
          const { names } = this.port();
          recordMatch(game, message.view, names, names.map((_, seat) => seat));
        }
        this.listener?.(message);
        return;
      }
      case 'skipDeal':
        this.table?.skipDeal();
        return;
      case 'error':
        if (this.table) this.table.showError(message.message);
        else this.lobby.showError(message.message);
        return;
      case 'replaced':
        this.client.stop();
        this.banner.show('O jogo foi aberto em outra aba.', {
          label: 'Usar aqui',
          run: () => {
            this.connectionProblem = null;
            this.client = this.connect();
          },
        });
    }
  }

  /** Senta quem abriu a sala e leva para ela o jogo escolhido, uma vez só. */
  private propose({ seats, you, playing }: RoomInfo): void {
    const { choice } = this;
    this.choice = undefined;
    if (!choice || playing || seats.some((player, seat) => player && seat !== you)) return;
    if (you === null) this.client.send({ t: 'sit', seat: 0, name: savedName() });
    this.client.send({ t: 'setup', ...choice });
  }

  // ---- Mesa ----

  private roomKind(): string {
    return `${this.room?.game}/${this.room?.seats.length}`;
  }

  private port(): AnyPort {
    return {
      seat: this.view!.seat,
      names: this.room!.seats.map((player, seat) => player?.name ?? `Jogador ${seat + 1}`),
      hideHands: false,
      finishLabel: 'Voltar para a sala',
      deal: {
        canSkip: this.room!.host,
        always: this.room!.skipDeal,
        skip: () => void this.client.send({ t: 'skipDeal' }),
        setAlways: (on) => void this.client.send({ t: 'alwaysSkipDeal', on }),
      },
      viewFor: () => this.view!,
      subscribe: (_seat, listener) => {
        this.listener = listener;
        return () => (this.listener = null);
      },
      send: (_seat, action) => this.send({ t: 'action', action }),
      onExit: () => this.askToLeave(),
      onFinish: () => {
        // Se alguém já voltou para a sala, a partida não existe mais no host.
        if (this.room?.playing) this.client.send({ t: 'end' });
        this.showLobby();
      },
    };
  }

  private openTable(): void {
    if (!this.room) return;
    this.lobby.close();
    this.tableKind = this.roomKind();
    this.table = tableOf(this.room.game).open(this.root, this.port());
    this.updateTable(this.room);
  }

  private updateTable(room: RoomInfo): void {
    const inMatch = room.playing && room.you === this.view!.seat;
    if (inMatch) {
      this.table!.setPlayers(this.port(), room.seats.map((player) => player?.online ?? false));
    } else if (!this.table!.isOver) {
      // Encerraram a partida. No fim normal, cada um lê o resultado antes de sair.
      this.showLobby();
    }
  }

  private announceDraw(): void {
    if (!this.starting || !this.room) return;
    this.starting = false;
    const { game, settings, seats } = this.room;
    showDraw(this.root, { game, settings, seats: seats.length }, this.port().names, this.view);
  }

  private closeTable(): void {
    this.table?.close();
    this.table = null;
  }

  private showLobby(): void {
    this.closeTable();
    this.leaveDialog.close();
    this.root.replaceChildren(this.lobby.element);
  }

  /** Fechar a sala tira todo mundo dela: pergunta antes, se houver mais alguém. */
  private leaveLobby(): boolean {
    const others = this.room?.seats.some((player, seat) => player?.online && seat !== this.room!.you);
    if (!this.options.hosting || !others) return false;
    if (this.leaveDialog.open) return true;
    this.leaveDialog.replaceChildren(
      h('h2', {}, 'Fechar a sala?'),
      h('p', {}, 'Este aparelho é o anfitrião: sem ele, os outros também saem da sala.'),
      option('Continuar na sala', 'primary', () => this.leaveDialog.close()),
      option('Fechar a sala', 'secondary danger', () => this.exit()),
    );
    this.leaveDialog.showModal();
    return true;
  }

  private askToLeave(): void {
    this.leaveDialog.replaceChildren(
      h('h2', {}, 'Sair da partida?'),
      h(
        'p',
        {},
        this.options.hosting
          ? 'Este aparelho é o anfitrião: sair fecha a sala. A partida fica salva e continua quando você abrir a sala de novo.'
          : 'Seu lugar fica guardado. Os outros esperam você voltar.',
      ),
      option('Continuar jogando', 'primary', () => this.leaveDialog.close()),
      ...(this.options.invite
        ? [
            option('Ligar de novo quem caiu', 'secondary', () => {
              this.leaveDialog.close();
              this.openInvite();
            }),
          ]
        : []),
      option(this.options.hosting ? 'Fechar a sala' : 'Sair e voltar depois', 'secondary', () => this.exit()),
      option('Encerrar a partida', 'secondary danger', () => {
        this.leaveDialog.close();
        this.client.send({ t: 'end' });
      }),
    );
    this.leaveDialog.showModal();
  }
}

const option = (label: string, className: string, onclick: () => void) =>
  h('button', { className, type: 'button', onclick }, label);
