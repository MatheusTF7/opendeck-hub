import { renderSVG } from 'uqr';
import { drawsSeats } from '../core/draw';
import { defaultSettings, RuleError } from '../core/match';
import type { Seat } from '../core/table';
import { findGame } from '../games';
import { savedName } from '../net/client';
import type { ClientMessage, RoomInfo } from '../net/protocol';
import { backUrl } from './cardArt';
import { inPairs, type GameChoice } from './choices';
import { coverOf } from './covers';
import { h } from './dom';
import { notice } from './notice';
import { describeRules, gameField, ruleFields, rulesList, seatsField } from './rulesForm';
import { action, linkCard, screen } from './shell';
import { skipDealField } from './tableMenu';
import { youPage } from './youPage';

interface LobbyOptions {
  /** Lança RuleError sem conexão. */
  send(message: ClientMessage): void;
  onLeave(): void;
  hosting: boolean;
  /** Convidado de uma sala sem endereço: só o anfitrião pode chamar mais gente. */
  joinedByQr: boolean;
  /** Ligação direta, sem o serviço de salas. */
  onInvite?: () => void;
}

/** Onde fica cada lugar em volta da mesa, em ordem; vizinhos ficam lado a lado. */
const SIDES: Readonly<Record<number, readonly string[]>> = {
  2: ['bottom', 'top'],
  3: ['bottom', 'right', 'left'],
  4: ['bottom', 'right', 'top', 'left'],
};

/** Sala de espera: quem está em cada lugar, como chamar os outros e o que vai ser jogado. */
export class Lobby {
  private room: RoomInfo | null = null;
  private sheet: { dialog: HTMLDialogElement; onClose: () => void } | null = null;
  /** Qual dos endereços da sala o QR code mostra; o primeiro pode não alcançar os outros. */
  private address = 0;
  private inviteKey = '';

  private readonly title = h('h1', {}, 'Sala');
  private readonly you = h('button', { className: 'you-button', type: 'button', onclick: () => this.openYou() });
  private readonly invite = h('section', { className: 'invite', hidden: true });
  private readonly rules = h('div', {});
  private readonly heading = h('h2', { className: 'heading' });
  private readonly table = h('div', { className: 'round-table' });
  private readonly error = notice('action-notice');
  private readonly status = h('p', { className: 'status', role: 'status' }, 'Conectando…');
  private readonly start = action('Começar partida', () => this.trySend({ t: 'start' }));
  readonly element: HTMLElement;

  constructor(private readonly options: LobbyOptions) {
    this.start.hidden = true;
    this.element = screen(
      'lobby',
      '',
      options.onLeave,
      h('div', { className: 'lobby-info' }, this.invite, this.rules),
      h('div', { className: 'lobby-table' }, this.heading, this.table, this.error.element, this.status, this.start),
    );
    this.element.querySelector('h1')!.replaceWith(this.title);
    this.element.querySelector('.back-button')!.ariaLabel = options.hosting ? 'Fechar a sala' : 'Sair da sala';
    this.element.querySelector('.bar')!.append(this.you);
    this.drawYou();
  }

  showError(message: string): void {
    this.error.show(message);
  }

  close(): void {
    this.closeSheet();
    this.error.dismiss();
  }

  update(room: RoomInfo): void {
    this.error.dismiss();
    this.room = room;
    const { seats, you, playing } = room;
    const choice = this.choice!;
    const game = findGame(room.game)!;
    const drawn = drawsSeats(room.settings, seats.length);
    this.title.textContent = room.host ? 'Sua sala' : 'Sala';
    this.rules.replaceChildren(
      linkCard(`${game.name}, ${playersLabel(choice)}`, describeRules(choice), () => this.openRules()),
    );

    this.heading.hidden = you !== null;
    this.heading.textContent = playing ? 'Partida em andamento' : drawn ? 'Entre na mesa' : 'Escolha seu lugar';
    this.table.style.setProperty('--cover', coverOf(room.game).color);
    this.table.replaceChildren(
      h(
        'div',
        { className: 'felt' },
        h('b', {}, game.name),
        ...(drawn && !playing ? [h('small', {}, inPairs(game, seats.length) ? 'duplas por sorteio' : 'lugares por sorteio')] : []),
      ),
      ...seats.map((_, seat) => {
        const chair = this.seat(room, seat, inPairs(game, seats.length) && (!drawn || playing));
        // Com três em um jogo de duplas, cada um joga por si e já tem aqui a cor que terá na mesa.
        if (game.partners && seats.length === 3 && (!drawn || playing)) chair.classList.add(`team-${seat}`);
        return chair;
      }),
    );

    const missing = seats.filter((player) => !player).length;
    this.start.hidden = playing || you === null;
    this.start.disabled = missing > 0;
    this.status.textContent = this.situation(room, missing, drawn);
    this.drawInvite(room);
  }

  /** Fecha a tela aberta por cima da sala; false se não havia nenhuma. */
  closeSheet(): boolean {
    if (!this.sheet) return false;
    const { dialog, onClose } = this.sheet;
    this.sheet = null;
    dialog.remove();
    onClose();
    return true;
  }

  private get choice(): GameChoice | null {
    if (!this.room) return null;
    const { game, seats, settings } = this.room;
    // O anfitrião pode estar em uma versão anterior, sem as regras mais novas.
    return { game, seats: seats.length, settings: { ...defaultSettings(findGame(game)!), ...settings } };
  }

  private situation({ you, playing, seats, game }: RoomInfo, missing: number, drawn: boolean): string {
    if (playing) return 'Você pode assumir o lugar de quem caiu.';
    if (you === null) {
      if (drawn) return 'Toque em qualquer lugar: a ordem é sorteada no começo.';
      return inPairs(findGame(game)!, seats.length) ? 'Parceiros ficam frente a frente.' : 'Toque em um lugar livre.';
    }
    if (missing > 0) return missing === 1 ? 'Falta 1 jogador.' : `Faltam ${missing} jogadores.`;
    return 'Todos prontos.';
  }

  // ---- Mesa ----

  private seat({ seats, you, playing }: RoomInfo, seat: Seat, pairs: boolean): HTMLElement {
    const player = seats[seat];
    const mine = you === seat;
    const free = !player || !player.online;
    const canUse = mine ? !playing : free && (!playing || (you === null && player !== null));
    const pair = `dupla ${(seat % 2) + 1}`;
    const place = pairs ? pair : `lugar ${seat + 1}`;
    const name = player?.name ?? (you === null && !playing ? 'Sentar' : 'Livre');
    const note = mine ? 'você' : !player ? place : player.online ? 'na sala' : canUse ? 'caiu: assumir' : 'caiu';
    const button = h(
      'button',
      {
        className: `chair ${SIDES[seats.length]![seat]}${player ? ' taken' : ''}${mine ? ' mine' : ''}${pairs ? ` team-${seat % 2}` : ''}`,
        type: 'button',
        disabled: !canUse,
        onclick: () => (mine ? this.trySend({ t: 'stand' }) : this.sit(seat)),
      },
      h('b', {}, name),
      h('small', {}, note),
    );
    const does = mine ? 'você, tocar para levantar' : !player ? 'livre, tocar para sentar' : note;
    button.ariaLabel = `Lugar ${seat + 1}${pairs ? `, ${pair}` : ''}: ${player ? `${player.name}, ` : ''}${does}`;
    return button;
  }

  /** Quem ainda não tem nome escolhe um antes de sentar. */
  private sit(seat: Seat): void {
    const sit = () => this.trySend({ t: 'sit', seat, name: savedName() });
    if (savedName()) sit();
    else this.openYou(sit);
  }

  // ---- Convite ----

  private drawInvite({ joinUrls, host }: RoomInfo): void {
    // Quem já entrou pelo IP da rede sabe qual endereço funciona.
    const working = joinUrls.filter((url) => new URL(url).host === location.host);
    const urls = working.length > 0 ? working : joinUrls;
    const key = JSON.stringify([urls, host]);
    if (key === this.inviteKey) return;
    this.inviteKey = key;
    this.address = 0;
    this.invite.hidden = false;
    // Só quem abriu a sala precisa do convite sempre à vista.
    const small = !host && urls.length > 0;
    this.invite.classList.toggle('small', small);
    if (small) this.rules.after(this.invite);
    this.invite.replaceChildren(
      ...(small
        ? [linkCard('Chamar mais alguém', 'Mostrar o QR code desta sala', () =>
            this.openSheet('Chamar mais alguém', this.inviteCard(urls)))]
        : [this.inviteCard(urls)]),
    );
  }

  private inviteCard(urls: string[]): HTMLElement {
    const { onInvite, hosting, joinedByQr } = this.options;
    const card = (text: string, ...rest: Node[]) =>
      h('div', { className: 'invite-card' }, h('h2', {}, 'Chame os outros'), h('p', {}, text), ...rest);
    if (urls.length === 0) {
      if (onInvite) {
        return card(
          'Todos no mesmo Wi-Fi. Você e cada convidado leem um QR code na tela do outro.',
          action('Chamar por QR code', onInvite, 'main', 'scan'),
        );
      }
      return h(
        'p',
        { className: 'invite-card' },
        hosting
          ? 'Conecte este celular ao Wi-Fi, ou ligue o roteador dele, para chamar os outros.'
          : joinedByQr
            ? 'Para chamar mais alguém, use o aparelho de quem criou a sala.'
            : 'Os celulares ainda não alcançam este PC. Inicie o jogo com "npm run host".',
      );
    }

    const url = urls[this.address % urls.length]!;
    const code = url.split('#sala=')[1];
    const qr = h('div', { className: 'qr', role: 'img', ariaLabel: 'QR code da sala' });
    qr.innerHTML = renderSVG(url, { border: 2 });
    const element = h(
      'div',
      { className: 'invite-card with-qr' },
      qr,
      h(
        'div',
        {},
        h('h2', {}, 'Chame os outros'),
        h(
          'p',
          {},
          code
            ? 'Eles tocam em Entrar em uma sala e leem este QR code, ou digitam:'
            : 'No mesmo Wi-Fi, eles apontam a câmera do celular para este QR code, ou abrem:',
        ),
        code
          ? h('b', { className: 'room-code' }, `${code.slice(0, 3)} ${code.slice(3)}`)
          : h('span', { className: 'url' }, url.replace(/^https?:\/\//, '')),
      ),
    );
    const buttons = [
      ...(code ? shareButton(url) : []),
      ...(onInvite ? [action('Sem internet', onInvite, 'plain')] : []),
      ...(urls.length > 1
        ? [
            action('Não abriu? Outro endereço', () => {
              this.address++;
              box.replaceWith(this.inviteCard(urls));
            }, 'plain'),
          ]
        : []),
    ];
    const box = h('div', { className: 'invite-box' }, element, h('div', { className: 'invite-buttons', hidden: buttons.length === 0 }, ...buttons));
    return box;
  }

  // ---- Telas por cima da sala ----

  private openSheet(title: string, ...children: Node[]): void {
    this.openPage(screen('sheet-page', title, () => this.closeSheet(), ...children));
  }

  private openPage(page: HTMLElement, onClose: () => void = () => {}): void {
    this.closeSheet();
    const dialog = h('dialog', { className: 'sheet' }, page);
    // Esc fecha pelo mesmo caminho dos botões.
    dialog.oncancel = (event) => {
      event.preventDefault();
      this.closeSheet();
    };
    this.sheet = { dialog, onClose };
    document.body.append(dialog);
    dialog.showModal();
  }

  private openYou(onClose = () => this.rename()): void {
    this.openPage(youPage(() => this.closeSheet()).element, () => {
      this.drawYou();
      onClose();
    });
  }

  /** Quem já está sentado troca de nome sem precisar levantar. */
  private rename(): void {
    if (!this.room || this.room.playing || this.room.you === null) return;
    const { you, seats } = this.room;
    if (savedName() && savedName() !== seats[you]!.name) this.trySend({ t: 'sit', seat: you, name: savedName() });
  }

  private drawYou(): void {
    this.you.replaceChildren(savedName() || 'Seu nome', h('img', { src: backUrl(), alt: '' }));
    this.you.ariaLabel = `Seu nome e suas cartas: ${savedName() || 'escolher'}`;
  }

  /** Quem está sentado muda o jogo e as regras; os outros só veem. */
  private openRules(): void {
    const { host, skipDeal, you, playing } = this.room!;
    const choice = this.choice!;
    const skip = skipDealField((on) => this.trySend({ t: 'alwaysSkipDeal', on }));
    skip.field.className = 'switch';
    skip.input.setAttribute('role', 'switch');
    skip.input.checked = skipDeal;
    const forHost = host ? [h('div', { className: 'switches' }, skip.field)] : [];
    if (you === null || playing) {
      const why = playing ? 'As regras não mudam durante a partida.' : 'Para mudar as regras, escolha um lugar na mesa.';
      return this.openSheet('Regras da mesa', h('p', { className: 'about' }, why), rulesList(choice), ...forHost);
    }
    const before = JSON.stringify(choice);
    const fields = h('div', { className: 'fields' });
    const draw = () =>
      fields.replaceChildren(gameField(choice, draw), ...seatsField(choice, draw), ...ruleFields(choice, () => {}));
    draw();
    this.openSheet(
      'Regras da mesa',
      fields,
      ...forHost,
      h(
        'footer',
        {},
        action('Usar estas regras', () => {
          this.closeSheet();
          if (JSON.stringify(choice) !== before) this.trySend({ t: 'setup', ...choice });
        }),
      ),
    );
  }

  private trySend(message: ClientMessage): void {
    try {
      this.options.send(message);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      this.showError(error.message);
    }
  }
}

const playersLabel = ({ game, seats }: GameChoice) =>
  inPairs(findGame(game)!, seats) ? '4 em duplas' : `${seats} jogadores`;

/** Compartilha o link da sala ou, onde isso não existe, copia. */
function shareButton(url: string): HTMLElement[] {
  if (navigator.share) {
    // Rejeita quando a pessoa desiste de compartilhar; não há o que avisar.
    return [action('Enviar link', () => void navigator.share({ title: 'OpenDeck', url }).catch(() => {}), 'plain')];
  }
  if (!navigator.clipboard) return [];
  const button = action('Copiar link', () => {
    navigator.clipboard.writeText(url).then(
      () => (button.textContent = 'Link copiado'),
      () => (button.textContent = 'Não deu para copiar'),
    );
  }, 'plain');
  return [button];
}
