import { renderSVG } from 'uqr';
import { RuleError, type SeatUpdate, type SeatView } from '../core/match';
import type { Seat } from '../core/table';
import { savedName, saveName, type HostLink, type LinkHandlers } from '../net/client';
import type { ClientMessage, HostMessage, RoomInfo } from '../net/protocol';
import type { QrInvite } from '../net/qrLink';
import { findGame } from '../games';
import { h } from './dom';
import { deckPicker } from './deckPicker';
import { describeChoice, gamePicker, seatGroups, type GameChoice } from './gamePicker';
import { openQrInvite } from './qrInvite';
import type { AnyPort, GameTable } from './table';
import { skipDealField } from './tableMenu';
import { tableOf } from './tables';
import { keepScreenOn } from './wakeLock';

type Listener = (update: SeatUpdate<unknown, SeatView>) => void;

interface NetworkOptions {
  connect(handlers: LinkHandlers): HostLink;
  /** A sala roda neste aparelho: sair dela a fecha para todos. */
  hosting: boolean;
  /** Chamar alguém sem depender de serviço nenhum; só para quem hospeda no navegador. */
  invite?: () => Promise<QrInvite>;
  /** Convidado de uma sala sem endereço: só o anfitrião pode chamar mais gente. */
  joinedByQr?: boolean;
  /** O jogo escolhido antes de abrir a sala. Não muda uma sala em que já há mais gente. */
  choice?: GameChoice;
  onExit(): void;
}

/** Partida em rede vista deste aparelho: conexão, sala e mesa. */
export class NetworkGame {
  private readonly banner = h('div', { className: 'banner', role: 'status', hidden: true });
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
  private inviting: ReturnType<typeof openQrInvite> | null = null;
  private choice: GameChoice | undefined;

  constructor(
    private readonly root: HTMLElement,
    private readonly options: NetworkOptions,
  ) {
    this.choice = options.choice;
    this.lobby = new Lobby((message) => this.send(message), () => this.leaveLobby() || this.exit(), options.hosting,
      options.invite && (() => this.openInvite()), options.joinedByQr);
    document.body.append(this.banner, this.leaveDialog);
    root.replaceChildren(this.lobby.element);
    this.client = this.connect();
  }

  private connect(): HostLink {
    return this.options.connect({
      onMessage: (message) => this.receive(message),
      onStatus: (problem) => this.showBanner(problem),
    });
  }

  private openInvite(): void {
    this.inviting?.close();
    this.inviting = openQrInvite(this.options.invite!);
  }

  /** O botão de voltar do navegador: true se a pessoa continua aqui, talvez diante de uma pergunta. */
  back(): boolean {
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
    this.client.stop();
    this.letScreenSleep();
    this.closeTable();
    this.banner.remove();
    this.leaveDialog.remove();
  }

  private send(message: ClientMessage): void {
    if (!this.client.send(message)) throw new RuleError('Sem conexão com a sala');
  }

  private receive(message: HostMessage): void {
    switch (message.t) {
      case 'room':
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
        return;
      case 'update':
        this.view = message.view;
        this.listener?.(message);
        return;
      case 'skipDeal':
        this.table?.skipDeal();
        return;
      case 'error':
        if (this.table) this.table.showError(message.message);
        else this.lobby.showError(message.message);
        return;
      case 'replaced':
        this.client.stop();
        this.showBanner('O jogo foi aberto em outra aba.', () => {
          this.showBanner(null);
          this.client = this.connect();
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

  private showBanner(text: string | null, onRetry?: () => void): void {
    this.banner.hidden = text === null;
    this.banner.replaceChildren(text ?? '');
    if (onRetry) {
      this.banner.append(h('button', { type: 'button', onclick: onRetry }, 'Usar aqui'));
    }
  }
}

const option = (label: string, className: string, onclick: () => void) =>
  h('button', { className, type: 'button', onclick }, label);

/** Sala de espera: QR code, nome e escolha de lugar. */
class Lobby {
  private readonly name = h('input', {
    type: 'text', name: 'name', maxLength: 12, autocomplete: 'off', placeholder: 'Seu nome', value: savedName(),
  });
  private readonly game = h('div', { className: 'picker' });
  private gameKey = '';
  /** A escolha é redesenhada a cada mudança: guarda se ela estava aberta. */
  private gameOpen = false;
  private readonly skip = skipDealField((on) => this.trySend({ t: 'alwaysSkipDeal', on }));
  private room: RoomInfo | null = null;
  private readonly seats = h('div', { className: 'pairs' });
  private readonly message = h('p', { className: 'message', role: 'status' }, 'Conectando…');
  private readonly start = h('button', { className: 'primary', type: 'button' }, 'Começar partida');
  private readonly invite = h('section', { className: 'invite' });
  private inviteUrls = '';
  readonly element: HTMLElement;

  constructor(
    private readonly send: (message: ClientMessage) => void,
    onBack: () => void,
    private readonly hosting: boolean,
    private readonly onInvite?: () => void,
    private readonly joinedByQr = false,
  ) {
    this.start.onclick = () => this.trySend({ t: 'start' });
    this.name.onchange = () => {
      const name = this.name.value.trim();
      saveName(name);
      // Quem já está sentado troca de nome sem precisar levantar.
      const { you, playing } = this.room ?? { you: null, playing: false };
      if (you !== null && !playing) this.trySend({ t: 'sit', seat: you, name });
    };
    this.element = h(
      'div',
      { className: 'home' },
      h(
        'div',
        { className: 'row' },
        h('h1', {}, 'Sala'),
        h('button', { className: 'exit', type: 'button', onclick: onBack }, hosting ? 'Fechar sala' : 'Sair'),
      ),
      h('label', { className: 'field' }, 'Seu nome', this.name),
      // Quem abriu a sala já escolheu o jogo: falta chamar os outros.
      ...(hosting ? [this.invite] : []),
      this.seats,
      this.message,
      this.start,
      this.game,
      this.skip.field,
      deckPicker(),
      ...(hosting ? [] : [this.invite]),
    );
  }

  showError(message: string): void {
    // A opção recusada volta para a que vale na sala.
    this.gameKey = '';
    if (this.room) this.drawGame(this.room);
    this.message.textContent = message;
  }

  /** Quem está sentado escolhe o jogo; os outros só veem qual é. */
  private drawGame({ game: id, settings, seats, you, playing }: RoomInfo): void {
    const canChoose = you !== null && !playing;
    const key = JSON.stringify([id, seats.length, settings, canChoose]);
    if (key === this.gameKey) return;
    const choice = { game: id, seats: seats.length, settings };
    this.gameKey = key;
    const about = h('p', {}, describeChoice(choice));
    if (!canChoose) return this.game.replaceChildren(about);
    const change = h(
      'details',
      { className: 'fold', open: this.gameOpen },
      h('summary', {}, 'Mudar o jogo ou as regras'),
      h('div', { className: 'picker' }, ...gamePicker(choice, (next) => this.trySend({ t: 'setup', ...next }))),
    );
    change.ontoggle = () => (this.gameOpen = change.open);
    this.game.replaceChildren(about, change);
  }

  update(room: RoomInfo): void {
    const { seats, you, playing } = room;
    const game = findGame(room.game)!;
    this.room = room;
    this.drawGame(room);
    this.skip.field.hidden = !room.host;
    this.skip.input.checked = room.skipDeal;
    const groups = seatGroups(game, seats.length);
    this.seats.replaceChildren(
      ...groups.map((group) =>
        h('fieldset', {}, h('legend', {}, group.title), ...group.seats.map((seat) => this.seat(room, seat))),
      ),
    );
    this.seats.classList.toggle('single', groups.length === 1);

    const missing = seats.filter((player) => !player).length;
    this.start.hidden = playing || you === null;
    this.start.disabled = missing > 0;
    if (playing && you === null) {
      this.message.textContent = 'Partida em andamento. Você pode assumir o lugar de quem caiu.';
    } else if (you === null) {
      this.message.textContent =
        groups.length > 1 ? 'Escolha um lugar. Parceiros ficam frente a frente.' : 'Escolha um lugar.';
    } else if (missing > 0) {
      this.message.textContent = missing === 1 ? 'Falta 1 jogador.' : `Faltam ${missing} jogadores.`;
    } else {
      this.message.textContent = 'Todos prontos.';
    }
    this.showInvite(room.joinUrls);
  }

  private seat({ seats, you, playing }: RoomInfo, seat: Seat): HTMLElement {
    const player = seats[seat];
    const mine = you === seat;
    const free = !player || !player.online;
    const label = mine ? 'Levantar' : player ? 'Assumir lugar' : 'Sentar';
    const button = h('button', { className: 'secondary', type: 'button' }, label);
    button.onclick = () => {
      if (mine) return this.trySend({ t: 'stand' });
      const name = this.name.value.trim();
      saveName(name);
      this.trySend({ t: 'sit', seat, name });
    };
    const canUse = mine ? !playing : free && (!playing || (you === null && player !== null));
    return h(
      'div',
      { className: `seat${mine ? ' mine' : ''}` },
      h('b', {}, player?.name ?? `Lugar ${seat + 1}`),
      h('small', {}, mine ? 'você' : !player ? 'vazio' : player.online ? 'na sala' : 'desconectado'),
      ...(canUse ? [button] : []),
    );
  }

  private showInvite(urls: string[]): void {
    // Quem já entrou pelo IP da rede sabe qual endereço funciona.
    const working = urls.filter((url) => new URL(url).host === location.host);
    const candidates = working.length > 0 ? working : urls;
    if (this.inviteUrls === candidates.join() && this.invite.hasChildNodes()) return;
    this.inviteUrls = candidates.join();

    const direct = this.onInvite
      ? [h('button', { className: 'secondary', type: 'button', onclick: this.onInvite }, 'Ligar direto por QR code')]
      : [];
    if (candidates.length === 0 && this.onInvite) {
      direct[0]!.className = 'primary';
      this.invite.replaceChildren(
        h('h2', {}, 'Chamar os outros'),
        h('p', {}, 'Todos no mesmo Wi-Fi. Você e cada convidado leem um QR code na tela do outro.'),
        ...direct,
        h('p', {}, 'Você é o anfitrião: deixe o jogo aberto na tela. Se recarregar a página, todos precisam se ligar de novo.'),
      );
      return;
    }
    if (candidates.length === 0) {
      this.invite.replaceChildren(
        h(
          'p',
          {},
          this.hosting
            ? 'Conecte este celular ao Wi-Fi, ou ligue o roteador dele, para chamar os outros.'
            : this.joinedByQr
              ? 'Para chamar mais alguém, use o aparelho do anfitrião.'
              : 'Os celulares ainda não alcançam este PC. Inicie o jogo com "npm run host".',
        ),
      );
      return;
    }
    let current = 0;
    const qr = h('div', { className: 'qr', role: 'img', ariaLabel: 'QR code para entrar na sala' });
    const link = h('p', { className: 'url' });
    const show = () => {
      const url = candidates[current]!;
      qr.innerHTML = renderSVG(url, { border: 2 });
      link.textContent = url;
    };
    show();
    const code = candidates[0]!.split('#sala=')[1];
    this.invite.replaceChildren(
      h('h2', {}, 'Chamar os outros'),
      h('p', {}, code ? 'Eles tocam em “Entrar em uma sala” e leem este QR code:' : 'No mesmo Wi-Fi, aponte a câmera do celular:'),
      qr,
      link,
    );
    if (code) {
      link.replaceChildren('ou digite o código ', h('b', {}, code));
      this.invite.append(...this.shareButton(candidates[0]!));
      if (this.hosting) {
        this.invite.append(
          h('p', {}, 'Você é o anfitrião: deixe o jogo aberto na tela. Se sair dele, a partida pausa para todos.'),
        );
      }
    }
    this.invite.append(...direct);
    if (candidates.length > 1) {
      const next = h('button', { className: 'secondary', type: 'button' }, 'Não abriu? Tentar outro endereço');
      next.onclick = () => {
        current = (current + 1) % candidates.length;
        show();
      };
      this.invite.append(next);
    }
  }

  private shareButton(url: string): HTMLElement[] {
    if (!navigator.share) return [];
    // Rejeita quando a pessoa desiste de compartilhar; não há o que avisar.
    const share = () => navigator.share({ title: 'OpenDeck Hub', url }).catch(() => {});
    return [h('button', { className: 'secondary', type: 'button', onclick: share }, 'Enviar o link')];
  }

  private trySend(message: ClientMessage): void {
    try {
      this.send(message);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      this.showError(error.message);
    }
  }
}
