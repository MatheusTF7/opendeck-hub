import type { Card } from '../core/cards';
import { RuleError, type SeatUpdate, type SeatView } from '../core/match';
import type { Direction, Seat } from '../core/table';
import type { PlayNote } from '../games/notes';
import { readSaved, writeSaved } from '../net/storage';
import { seatsOnTable } from './camera';
import { backUrl, hasReducedHand } from './cardArt';
import { cardWidthAtSize, currentCardIndexSize } from './cardSize';
import { deckKey, deckPlacements, type DeckPose } from './deck';
import { h, wait } from './dom';
import { currentHandStyle, layoutHand } from './handLayout';
import { notice } from './notice';
import { playLog } from './playLog';
import { linkCard } from './shell';
import { CardScene, createFront, MOVE_MS, type Placement, type Point } from './scene';
import type { GameTable, TablePort } from './table';
import { TableCamera, type Stand, type Tilted } from './tableCamera';
import { actionsWidth, isWide, LOW_HEIGHT, seatsAround, type Rect, type Seats, type Side } from './tableFrame';
import { checkField, leaveFullscreen, optionsField, tableMenu } from './tableMenu';

export const handKey = (seat: Seat, index: number) => `hand-${seat}-${index}`;
const REVEAL_HAND = 'reveal-hand';
const DIRECTION_ARROWS =
  '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M10 29a22 22 0 0 1 36-14m-1-7 2 8-8 1M54 35a22 22 0 0 1-36 14m1 7-2-8 8-1"/></svg>';

/** As visualizações, na ordem em que o botão passa por elas. Valem para todos os jogos. */
const TABLE_VIEWS = ['overhead', 'classic', 'outside', 'fixed', 'arena'] as const;
type TableView = (typeof TABLE_VIEWS)[number];
const TABLE_VIEW_LABELS: Record<TableView, string> = { classic: 'Clássica', outside: '3D', fixed: '2.5D', arena: 'Arena', overhead: '2D' };
const OTHER_HANDS_KEY = 'arena-hands';
/** Cada mão fica virada para o dono dela. */
const SEAT_ROTATIONS = [0, -90, 180, 90] as const;
const TABLE_VIEW_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8">' +
  '<path d="M7 9h10l4 9H3z" stroke-linejoin="round"/><circle cx="12" cy="4.5" r="2"/></svg>';

/** Com mais atualizações que isto na fila, a mesa pula para o estado atual em vez de animar tudo. */
const MAX_BACKLOG = 3;

/** Quanto dura, no máximo, a soma das pausas entre um pacote de cartas e o seguinte, em ms. */
const DEAL_PAUSES = 1_500;

/** Com as ações embaixo da mão, espaço da seta que leva a elas. */
const ACTIONS_INSET = 22;

/** Folga entre a mesa e a borda da tela. */
const EDGE = 4;

/** Quanto a carta arrastada para fora da mão fica acima do dedo, em alturas de carta. */
const LIFT = 0.35;
/** Folga em volta do lixo ao soltar uma carta, em larguras de carta. */
const DROP_MARGIN = 0.3;

/** O que toda visão de jogo de cartas precisa ter para a mesa comum funcionar. */
export interface CardView extends SeatView {
  hand: Card[];
  handCounts: number[];
  direction: Direction;
}

interface TurnNotice {
  key: number | string;
  /** Avisos de ações fora da ordem normal, como responder ao parceiro. */
  text?: string;
}

/** Como a tela se divide entre a mesa, a mão e as ações. */
export interface Frame {
  /** Largura da mesa e da mão, sem a coluna de ações. */
  width: number;
  height: number;
  cardWidth: number;
  cardHeight: number;
  /** Altura da mão deste lugar, com a folga de baixo. */
  handHeight: number;
  /** Centro da fileira de baixo da mão deste lugar. */
  hand: Point;
  /** Todo o espaço da mesa. */
  area: Rect;
}

/** Medidas da mesa no tamanho atual da tela. */
export interface Geometry extends Frame {
  /** O meio da mesa, sem os lugares dos outros jogadores. */
  inner: Rect;
  center: Point;
  seats: Seats;
}

export interface HandDrop {
  area: Rect;
  label: string;
  run(): void;
}

/** O que muda de um jogo para outro ao montar a mesa. */
export interface TableOptions<Event> {
  /** O `id` do jogo: separa as opções que cada jogo guarda. */
  id: string;
  /** Onde ficam as ações, com a tela em pé, até a pessoa escolher. */
  actions: 'below' | 'above';
  /** Como cada jogada aparece em "Últimas jogadas"; null se não aparece. */
  note(event: Event, name: (seat: Seat) => string): PlayNote | null;
}

interface HandLook {
  look?: Placement['look'];
  /** Em alturas de carta, para cima. */
  raise?: number;
}

/** Onde fica cada carta de uma mão, pela posição dela. */
export type HandPose = (index: number) => Point & { rotation: number; scale: number };

interface HandOptions {
  look(card: Card): HandLook;
  /** De onde vem uma carta que ainda não estava na mão. */
  origin?(seat: Seat, index: number, card: Card | null): string | undefined;
}

/**
 * O que é igual em qualquer mesa: placar, nomes, avisos, fila de animações, monte e mãos.
 * Em rede ou contra a CPU, a visão é a do lugar deste aparelho; ao passar o aparelho, ela gira para
 * quem tem a vez. Quem herda chama `start()` no fim do próprio construtor.
 */
export abstract class BaseTable<Event, View extends CardView, Action> implements GameTable {
  protected readonly scene: CardScene;
  private readonly scenes: CardScene[] = [];
  protected readonly scoreBar = h('div', { className: 'score' });
  protected readonly info = h('div', { className: 'info' });
  protected readonly status = h('p', { role: 'status' });
  private readonly announcement = h('div', { className: 'banner table-announcement', hidden: true });
  private announcementTimer: ReturnType<typeof setTimeout> | undefined;
  private announcedTurn: { seat: Seat; key: TurnNotice['key'] } | null = null;
  protected readonly controls = h('div', { className: 'controls' });
  protected readonly dialog = h('dialog', { className: 'result' });
  protected readonly error = notice('action-notice');
  protected readonly prompt = h('div', { className: 'prompt' }, this.error.element, this.status, this.controls);
  protected readonly bar: HTMLElement;
  /** Com a tela deitada, a coluna com os botões, o placar e as ações; em pé, não ocupa lugar. */
  protected readonly side: HTMLElement;
  protected readonly surface = h('div', { className: 'surface', ariaHidden: 'true' });
  protected readonly arenaSlotLayer = h('div', { className: 'arena-slots' });
  protected wide = false;
  protected showOtherHands = readSaved(OTHER_HANDS_KEY) !== 'off';
  private readonly otherHands = checkField('Mostrar as mãos dos outros jogadores', OTHER_HANDS_KEY, (on) => {
    this.showOtherHands = on;
    writeSaved(OTHER_HANDS_KEY, on ? 'on' : 'off');
    void this.layout();
  });
  private tableView: TableView;
  private readonly viewLabel = h('span');
  private readonly viewButton = h('button', {
    className: 'table-view',
    type: 'button',
    onclick: () => this.cycleTableView(),
  }, h('span', { className: 'table-view-icon', ariaHidden: 'true', innerHTML: TABLE_VIEW_ICON }), this.viewLabel);
  /** Nomes dos lados 1, 2 e 3. */
  protected readonly plates = [1, 2, 3].map((side) => h('div', { className: `plate side-${side}` }));
  protected readonly board: HTMLElement;
  /** Rola quando a mesa é mais alta que a tela ou quando as ações ficam embaixo da mão. */
  private readonly scrollView = h('div', { className: 'table-scroll' });
  /** Com as ações fora da tela, o aviso da vez fica no alto da mesa. */
  private readonly tableStatus = h('div', { className: 'turn-status', hidden: true });
  private readonly actionsArrow = this.button('⌄', () => this.showActions(), 'actions-arrow');
  private readonly tableLink = this.button('Voltar à mesa ↑', () => this.scrollView.scrollTo({ top: 0 }), 'secondary table-link');
  private actionsBelow: boolean;
  protected readonly camera = new TableCamera({
    onFace: () => void this.layout(300),
    onAim: () => this.tableAimed(),
    scrolls: () => this.actionsBelow,
  });
  /** Em terceira pessoa, a mão de quem joga fica fora da mesa, de frente. */
  private readonly held: CardScene;
  private moveMs = MOVE_MS;
  protected readonly menu: ReturnType<typeof tableMenu>;
  private readonly resize = new ResizeObserver(() => void this.layout());
  private readonly promptResize = new ResizeObserver(() => {
    // Deitado, as ações não tiram espaço da mesa.
    if (!this.wide) void this.layout();
  });

  protected view: View;
  protected selected: Card | null = null;
  protected concealed = false;
  protected busy = false;
  /** A ordem que cada um deu à própria mão. Só existe neste aparelho. */
  protected readonly orders = new Map<Seat, Card[]>();
  /** `lifted`: já saiu da mão, a caminho do lixo, e segue o dedo. */
  private dragging: { card: Card; at: Point; lifted: boolean } | null = null;
  /** Mostra onde soltar a carta para descartar. */
  protected readonly dropMark = h('div', { className: 'drop', hidden: true, ariaHidden: 'true' }, h('span'));
  /** Uma carta de uma pilha ou de um jogo da mesa, a caminho da mão, e a figura que segue o dedo. */
  private sourceDrag: { id: string; at: Point } | null = null;
  private readonly sourceGhost = h('div', { className: 'card source-ghost', hidden: true, ariaHidden: 'true' });
  private readonly noteOf: TableOptions<Event>['note'];
  protected readonly plays = playLog();
  private geometry: Geometry | null = null;
  private handStyle = currentHandStyle();
  /** Ação enviada ao host, ainda sem resposta. */
  protected awaiting = false;
  protected closed = false;
  /** null quando não há monte de embaralhar na mesa. */
  protected deck: DeckPose | null = null;
  protected deckSize = 0;
  /** Durante a distribuição: ordem em que cada carta sai do monte, e quanto espera. */
  private deal: Map<string, { index: number; delay: number }> | null = null;
  /** Embaralhando ou dando as cartas. */
  private dealing = false;
  /** O anfitrião pulou o que está sendo animado. */
  private skipped = false;
  private stopWaiting = () => {};
  private readonly skipButton = this.button('Pular animação', () => {
    this.port.deal.skip();
    this.skipDeal();
  }, 'secondary');
  /** Última mão mostrada aberta, para as mesmas cartas virarem ao serem escondidas. */
  private shown: { seat: Seat; cards: readonly Card[] } = { seat: 0, cards: [] };
  private queue: SeatUpdate<Event, View>[] = [];
  private online: readonly boolean[] = [];
  private unsubscribe = () => {};

  protected constructor(
    root: HTMLElement,
    protected port: TablePort<Event, View, Action>,
    { id, actions, note }: TableOptions<Event>,
  ) {
    this.noteOf = note;
    const saved = readSaved('table-view');
    this.tableView = TABLE_VIEWS.find((view) => view === saved) ?? TABLE_VIEWS[0];
    const actionsKey = `${id}-actions-position`;
    this.actionsBelow = (readSaved(actionsKey) ?? actions) === 'below';
    this.scene = this.createScene();
    this.held = this.createScene();
    this.held.element.classList.add('held');
    const { camera } = this;
    camera.under.append(...this.plates);
    camera.world.append(this.surface, camera.under, this.arenaSlotLayer, this.scene.element, camera.over);
    const exit = h('button', { className: 'exit', type: 'button', onclick: () => this.port.onExit() }, 'Sair');
    const menu = (this.menu = tableMenu(
      () => {
        this.handStyle = currentHandStyle();
        void this.layout();
      },
      () => {
        this.applyDeckStyle();
        for (const scene of this.scenes) scene.refreshArt();
      },
      () => void this.layout(0),
      () => this.applyCardIndexSize(),
      () => this.port.deal,
    ));
    this.bar = h('header', { className: 'table-bar' }, this.scoreBar, this.viewButton, menu.button, exit);
    this.side = h('div', { className: 'table-side' }, this.bar, this.info, this.prompt);
    this.board = h(
      'div',
      { className: 'board' },
      this.side,
      camera.frame,
      this.held.element,
      camera.buttons,
      this.dropMark,
      this.tableStatus,
      this.sourceGhost,
      this.actionsArrow,
      h('div', { role: 'status' }, this.announcement),
      this.dialog,
      menu.dialog,
      this.plays.dialog,
    );
    menu.page.querySelector('header')!.after(linkCard('Últimas jogadas', 'O que cada um fez desde que a mesa foi aberta', () => {
      menu.dialog.close();
      this.plays.open();
    }));
    camera.attach(this.board);
    this.actionsArrow.ariaLabel = 'Mostrar ações abaixo da mão';
    this.prompt.prepend(this.tableLink);
    this.applyDeckStyle();
    this.applyCardIndexSize();
    this.otherHands.input.checked = this.showOtherHands;
    menu.extras.append(
      this.otherHands.field,
      optionsField('Posição das ações, com a tela em pé', 'actions-position', [
        { id: 'below', label: 'Abaixo da mão', about: 'Role para acessar os comandos' },
        { id: 'above', label: 'Acima da mão', about: 'Comandos junto da mesa' },
      ], this.actionsBelow ? 'below' : 'above', (position) => {
        this.actionsBelow = position === 'below';
        writeSaved(actionsKey, position);
        this.placeActions();
        void this.layout(0);
      }),
    );
    // Esc não pode fechar o resultado: sem ele não há como seguir.
    this.dialog.addEventListener('cancel', (event) => event.preventDefault());
    this.view = port.viewFor(port.seat ?? 0);
    this.showTableView();
    camera.show(this.tilted, false);
    this.scrollView.append(this.board);
    root.replaceChildren(this.scrollView);
  }

  private applyDeckStyle(): void {
    this.board.toggleAttribute('data-reduced-hand', hasReducedHand());
  }

  private applyCardIndexSize(): void {
    this.board.style.setProperty('--card-index-scale', String(currentCardIndexSize() / 100));
  }

  private createScene(): CardScene {
    const scene = new CardScene(
      (id) => id === REVEAL_HAND ? this.revealHand() : this.tap(id),
      (id, at) => this.drag(id, at),
      (dropped) => this.release(dropped),
      () => this.board.getBoundingClientRect(),
    );
    this.scenes.push(scene);
    return scene;
  }

  protected start(): void {
    this.placeActions();
    const seat = this.port.seat ?? this.waitingFor(this.view) ?? 0;
    this.join(seat);
    this.resize.observe(this.board);
    this.resize.observe(this.scrollView);
    this.promptResize.observe(this.prompt);
    void this.open();
  }

  private async open(): Promise<void> {
    this.busy = true;
    await this.intro();
    await this.pump();
  }

  // ---- O que cada jogo define ----

  /** Quem precisa agir; null entre uma mão e outra. */
  protected abstract waitingFor(view: View): Seat | null;
  protected abstract turnNotice(seat: Seat): TurnNotice | null;
  /** Animação de abertura, se a mesa abrir em um momento que tenha uma. */
  protected abstract intro(): Promise<void>;
  /** A visão mudou sem animação: descarta o que só valia para a anterior. */
  protected abstract reset(): void;
  /** Anima os eventos de uma ação; `this.view` já é a visão depois dela. */
  protected abstract play(events: Event[]): Promise<void>;
  /** Placar e linha de informação. */
  protected abstract drawScore(): void;
  /** Aviso, botões e resultado para a situação atual. */
  protected abstract drawPrompt(): void;
  protected plateText(seat: Seat): string {
    return this.name(seat);
  }
  /** Uma linha extra sob o nome de cada adversário. */
  protected plateNote(_seat: Seat): string | null {
    return null;
  }
  protected abstract tap(id: string): void;
  /** As cartas da mesa passam por `onCloth`, e as mãos por `seatHands`: a mesa pode estar inclinada. */
  protected abstract place(geometry: Geometry): Placement[];

  // ---- Vista pelo hub ----

  close(): void {
    this.closed = true;
    this.clearAnnouncement();
    this.port.close?.();
    this.unsubscribe();
    this.error.dismiss();
    this.camera.close();
    this.resize.disconnect();
    this.promptResize.disconnect();
    leaveFullscreen();
  }

  get seat(): Seat {
    return this.view.seat;
  }

  abstract get isOver(): boolean;

  sync(view: unknown): void {
    this.queue = [];
    this.enqueue({ events: [], view: view as View });
  }

  showError(message: string): void {
    this.awaiting = false;
    if (this.busy) return;
    this.error.show(message);
    // Um descarte recusado volta para a mão.
    if (this.dragging) this.returnToHand();
  }

  skipDeal(): void {
    // Quem está atrasado ainda vai chegar à animação que o anfitrião pulou.
    if (!this.dealing && this.queue.length === 0) return;
    this.skipped = true;
    if (!this.dealing) return;
    for (const scene of this.scenes) scene.finish();
    this.stopWaiting();
  }

  setPlayers(port: TablePort<Event, View, Action>, online: readonly boolean[]): void {
    this.port = port;
    this.online = online;
    this.drawPlates();
    if (!this.busy) void this.layout();
  }

  // ---- Fila de atualizações ----

  private join(seat: Seat): void {
    this.unsubscribe();
    this.unsubscribe = this.port.subscribe(seat, (update) => this.enqueue(update));
    this.jumpTo(this.port.viewFor(seat));
  }

  private jumpTo(view: View): void {
    this.view = view;
    this.selected = null;
    this.awaiting = false;
    this.dragging = null;
    this.takeSourceDrag();
    this.concealed = this.port.hideHands && this.waitingFor(view) !== null;
    this.reset();
  }

  protected send(action: Action): void {
    if (this.busy || this.awaiting) return;
    this.awaiting = true;
    try {
      this.port.send(this.view.seat, action);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      this.showError(error.message);
    }
  }

  private enqueue(update: SeatUpdate<Event, View>): void {
    this.queue.push(update);
    if (!this.busy) void this.pump();
  }

  private async pump(): Promise<void> {
    this.busy = true;
    while (this.queue.length > 0 && !this.closed) {
      const skip = this.queue.length > MAX_BACKLOG;
      const update = skip ? this.queue.at(-1)! : this.queue.shift()!;
      for (const { events } of skip ? this.queue : [update]) this.record(events);
      if (skip) this.queue = [];
      if (skip || update.events.length === 0) this.jumpTo(update.view);
      else {
        this.clearAnnouncement();
        this.view = update.view;
        this.awaiting = false;
        this.dragging = null;
        this.takeSourceDrag();
        this.selected = null;
        this.status.textContent = '';
        this.controls.replaceChildren();
        await this.play(update.events);
      }
    }
    this.endDeal();
    if (this.closed) return;
    this.busy = false;
    const next = this.waitingFor(this.view);
    // Ao passar o aparelho, a mesa gira para quem tem a vez.
    if (this.port.seat === null && next !== null && next !== this.view.seat) this.join(next);
    this.refresh();
    this.announceWaiting(next);
    this.port.ready?.(next);
  }

  private record(events: readonly Event[]): void {
    for (const event of events) this.plays.add(this.noteOf(event, (seat) => this.name(seat)));
  }

  protected refresh(): void {
    this.error.dismiss();
    this.drawTable();
    this.deck = null;
    this.drawPrompt();
    void this.layout();
  }

  private announceWaiting(seat: Seat | null): void {
    const notice = seat === null ? null : this.turnNotice(seat);
    if (seat === null || notice === null) {
      this.announcedTurn = null;
      this.clearAnnouncement();
      return;
    }
    if (this.announcedTurn?.seat === seat && this.announcedTurn.key === notice.key) return;
    this.announcedTurn = { seat, key: notice.key };
    if (notice.text) this.showAnnouncement(notice.text, 1_400);
    else this.showAnnouncement(this.port.seat === seat ? 'Sua vez' : `Vez de ${this.name(seat)}`, 1_400, this.view.direction);
  }

  protected showAnnouncement(text: string, ms: number, direction?: Direction): void {
    if (this.closed) return;
    clearTimeout(this.announcementTimer);
    this.announcement.replaceChildren();
    if (direction) {
      const clockwise = direction === 'cw';
      this.announcement.append(h('span', {
        className: clockwise ? 'turn-direction' : 'turn-direction counterclockwise',
        role: 'img', ariaLabel: clockwise ? 'Sentido horário' : 'Sentido anti-horário',
        innerHTML: DIRECTION_ARROWS,
      }));
    }
    this.announcement.append(h('span', {}, text));
    this.announcement.hidden = false;
    this.placeAnnouncement(direction !== undefined);
    this.announcementTimer = setTimeout(() => this.clearAnnouncement(), ms);
  }

  /** O aviso da vez fica na beira da mesa, junto da mão, para não cobrir as cartas; os outros, no meio. */
  private placeAnnouncement(turn: boolean): void {
    const { announcement, geometry, scrollView } = this;
    const near = turn && geometry !== null;
    announcement.classList.toggle('turn', near);
    if (!near) {
      announcement.style.top = '';
      return;
    }
    const table = geometry.height - geometry.handHeight - (this.wide ? 0 : this.promptHeight);
    // Com a mesa mais alta que a tela, vale o que está à vista.
    const seen = scrollView.scrollTop + scrollView.clientHeight;
    announcement.style.top = `${Math.min(table, seen) - 6}px`;
  }

  private clearAnnouncement(): void {
    clearTimeout(this.announcementTimer);
    this.announcement.hidden = true;
    this.announcement.replaceChildren();
  }

  protected drawTable(): void {
    this.drawScore();
    this.drawPlates();
    this.controls.replaceChildren();
  }

  protected get arena(): boolean {
    return this.tableView === 'arena';
  }

  /** Vista de cima. Em pé, o jogo pode deixar a mesa crescer com o conteúdo. */
  protected get overhead(): boolean {
    return this.tableView === 'overhead';
  }

  private get tilted(): Tilted {
    return this.tableView === 'outside' || this.tableView === 'fixed' ? this.tableView : null;
  }

  /** Mesa inclinada, com a mão de quem joga fora dela. */
  protected get outside(): boolean {
    return this.tilted !== null;
  }

  protected releaseWithGeometry(dropped: boolean): void {
    if (this.geometry) this.releaseSource(dropped, this.geometry);
  }

  private get nextTableView(): TableView {
    return TABLE_VIEWS[(TABLE_VIEWS.indexOf(this.tableView) + 1) % TABLE_VIEWS.length]!;
  }

  private cycleTableView(): void {
    this.tableView = this.nextTableView;
    writeSaved('table-view', this.tableView);
    this.dragging = null;
    this.takeSourceDrag();
    this.showTableView();
    void this.layout(this.camera.show(this.tilted));
  }

  private showTableView(): void {
    const { classList } = this.board;
    classList.toggle('arena', this.arena);
    classList.toggle('overhead', this.overhead);
    classList.toggle('outside', this.outside);
    classList.toggle('rotatable', this.tableView === 'outside');
    const current = TABLE_VIEW_LABELS[this.tableView];
    const next = TABLE_VIEW_LABELS[this.nextTableView];
    this.viewLabel.textContent = current;
    this.viewButton.ariaLabel = `Visualização da mesa: ${current}. Próxima: ${next}`;
    this.viewButton.title = `Mudar visualização para ${next}`;
  }

  /** A mesa inclinada mudou de ângulo ou de tamanho na tela. */
  protected tableAimed(): void {}

  // ---- Ações ----

  /** Abaixo da mão só com a tela em pé: deitada, as ações têm a coluna delas. */
  protected get actionsUnder(): boolean {
    return this.actionsBelow && !this.wide;
  }

  protected showActions(): void {
    this.prompt.scrollIntoView({ block: 'end' });
  }

  protected placeActions(): void {
    const under = this.actionsUnder;
    this.actionsArrow.hidden = !under;
    this.tableLink.hidden = !under;
    this.prompt.classList.toggle('below-hand', under);
    if (under) this.board.after(this.prompt);
    else this.side.append(this.prompt);
    this.tableStatus.hidden = !under;
    if (under) this.tableStatus.append(this.error.element, this.status);
    else this.controls.before(this.error.element, this.status);
  }

  /** A dupla de cada um, que dá a cor do nome; undefined se não há duplas. */
  protected seatTeam(_seat: Seat): number | undefined {
    return undefined;
  }

  protected isFino(_seat: Seat): boolean {
    return false;
  }

  protected drawArenaSlots(slots: readonly { rect: Rect; text: string; active?: boolean }[]): void {
    this.arenaSlotLayer.replaceChildren(...slots.map(({ rect, text, active }) => {
      const slot = h('div', { className: `arena-slot${active ? ' available' : ''}` }, h('span', {}, text));
      this.position(slot, rect);
      return slot;
    }));
  }

  protected position({ style }: HTMLElement, { x, y, width, height }: Rect): void {
    Object.assign(style, { translate: `${x}px ${y}px`, width: `${width}px`, height: `${height}px` });
  }

  private drawPlates(): void {
    const { seat: own, handCounts } = this.view;
    const turn = this.waitingFor(this.view);
    this.board.classList.toggle('own-turn', own === turn);
    this.plates.forEach((plate) => (plate.hidden = true));
    handCounts.forEach((count, seat) => {
      if (seat === own) return;
      const side = this.sideOf(seat);
      const plate = this.plates[side - 1]!;
      const away = this.online[seat] === false;
      const note = away ? 'desconectado' : this.plateNote(seat);
      const team = this.seatTeam(seat);
      plate.hidden = false;
      plate.className = `plate side-${side}${team === undefined ? '' : ` team-${team}`}`;
      plate.classList.toggle('away', away);
      plate.classList.toggle('active', seat === turn);
      plate.classList.toggle('fino', this.isFino(seat));
      plate.ariaCurrent = seat === turn ? 'true' : null;
      plate.title = this.name(seat);
      plate.replaceChildren(
        h('span', {}, this.plateText(seat)),
        ...(note ? [h('small', {}, note)] : []),
        h('b', { ariaLabel: `${count} ${count === 1 ? 'carta' : 'cartas'}` }, String(count)),
      );
    });
  }

  /** O nome encosta na mão do jogador, no sentido da borda da mesa. */
  private placePlates({ names }: Seats): void {
    this.plates.forEach((plate, i) => {
      const spot = names[(i + 1) as Side];
      if (!spot || plate.hidden) return;
      plate.style.maxWidth = `${spot.maxWidth}px`;
      const reach = plate.offsetWidth / 2;
      Object.assign(plate.style, {
        left: `${spot.x + spot.away.x * reach}px`,
        top: `${spot.y + spot.away.y * reach}px`,
        rotate: `${spot.rotation}deg`,
      });
    });
  }

  protected name(seat: Seat): string {
    return this.port.names[seat]!;
  }

  protected button(label: string, onclick: () => void, className = 'primary'): HTMLButtonElement {
    return h('button', { className, type: 'button', onclick }, label);
  }

  /** O que ajuda sem fazer uma jogada, como organizar a mão. Vem sempre depois das ações. */
  protected tool(label: string, onclick: () => void): HTMLButtonElement {
    return this.button(label, onclick, 'secondary tool');
  }

  protected revealButton(): HTMLButtonElement {
    return this.button('Ver minhas cartas', () => this.revealHand());
  }

  private revealHand(): void {
    if (!this.concealed || this.busy) return;
    this.concealed = false;
    this.refresh();
  }

  // ---- A mão ----

  /** Quem joga pode arrastar as cartas da mão para mudar a ordem. */
  protected get sortable(): boolean {
    return false;
  }

  /** A mão na ordem de quem joga; cartas novas entram no fim. */
  protected ownHand(): Card[] {
    const { seat, hand } = this.view;
    const known = (this.orders.get(seat) ?? []).filter((card) => hand.includes(card));
    return [...known, ...hand.filter((card) => !known.includes(card))];
  }

  protected get ownHandSize(): number {
    return this.view.hand.length;
  }

  /** O que aparece onde se pode soltar a carta: antes e depois de ela chegar lá. */
  protected readonly dropLabels: { idle: string; over: string } = { idle: 'Descartar aqui', over: 'Solte para descartar' };

  /** Onde soltar esta carta da mão para jogá-la, na tela; null quando não se pode. */
  protected dropArea(_geometry: Geometry, _card: Card): Rect | null {
    return null;
  }

  /** Uma carta da mão foi solta em `dropArea`. */
  protected drop(_card: Card): void {}
  /** Uma carta que não pode ser jogada foi solta fora da mão. */
  protected refuse(_card: Card): void {}

  protected canDragToTable(_card: Card): boolean { return false; }
  protected tableDrop(_card: Card, _at: Point): HandDrop | null { return null; }
  protected dragGroup(_card: Card): readonly Card[] { return []; }
  /** O dedo arrasta uma carta que não é da mão. Quem aceita chama `showSourceDrag`. */
  protected dragSource(_id: string, _at: Point): void {}
  /** Solta fora da mesa, na mão, a carta da pilha vale como um toque nela. */
  protected releaseSource(dropped: boolean, geometry: Geometry): void {
    const drag = this.takeSourceDrag();
    if (!dropped || !drag || this.busy || this.awaiting || this.concealed) return;
    if (!this.outsideHand(geometry, drag.at)) this.tap(drag.id);
  }

  /** Mostra sob o dedo a carta `card`, ou o verso, que saiu da mesa. */
  protected showSourceDrag(id: string, at: Point, scale: number, card?: Card): void {
    if (this.sourceDrag?.id !== id) {
      this.sourceGhost.replaceChildren(card ? createFront(card) : h('span', { className: 'side' },
        h('img', { src: backUrl(), alt: '', draggable: false })));
      const width = this.scene.element.style.getPropertyValue('--card-w');
      this.sourceGhost.style.setProperty('--card-w', width);
    }
    this.sourceDrag = { id, at };
    this.sourceGhost.hidden = false;
    this.sourceGhost.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -65%) scale(${scale})`;
  }

  /** Encerra o arraste e devolve como ele estava. */
  protected takeSourceDrag(): { id: string; at: Point } | null {
    const drag = this.sourceDrag;
    this.sourceDrag = null;
    this.sourceGhost.hidden = true;
    return drag;
  }

  /** Uma carta da mão está no ar, seguindo o dedo. */
  protected get carrying(): boolean {
    return this.dragging?.lifted ?? false;
  }

  protected outsideHand({ height, handHeight }: Geometry, at: Point): boolean {
    return at.y < height - handHeight - 4;
  }

  private activeDropArea(geometry: Geometry, card: Card): Rect | null {
    return this.busy || this.awaiting || this.concealed ? null : this.dropArea(geometry, card);
  }

  /** O centro da carta arrastada, e não o dedo, é que precisa estar sobre o lixo. */
  private overDrop({ x, y, width, height }: Rect, { cardWidth, cardHeight }: Geometry): boolean {
    if (!this.dragging?.lifted) return false;
    const { at } = this.dragging;
    const cardY = at.y - LIFT * cardHeight;
    const margin = DROP_MARGIN * cardWidth;
    return at.x >= x - margin && at.x <= x + width + margin && cardY >= y - margin && cardY <= y + height + margin;
  }

  private drawDropMark(geometry: Geometry): void {
    const target = this.dragging?.lifted ? this.tableDrop(this.dragging.card, this.dragging.at) : null;
    const area = target?.area ?? (this.dragging && this.activeDropArea(geometry, this.dragging.card));
    this.dropMark.hidden = !area;
    if (!area) return;
    const over = target !== null || this.overDrop(area, geometry);
    this.dropMark.classList.toggle('over', over);
    this.dropMark.firstElementChild!.textContent = target?.label ?? (over ? this.dropLabels.over : this.dropLabels.idle);
    Object.assign(this.dropMark.style, {
      translate: `${area.x}px ${area.y}px`,
      width: `${area.width}px`,
      height: `${area.height}px`,
    });
  }

  private returnToHand(): void {
    this.dragging = null;
    if (!this.busy) void this.layout(150);
  }

  private release(dropped: boolean): void {
    const { dragging, geometry } = this;
    if (!dragging) {
      if (geometry) this.releaseSource(dropped, geometry);
      return;
    }
    const target = dropped && dragging.lifted && this.tableDrop(dragging.card, dragging.at);
    if (target) {
      this.dropMark.hidden = true;
      target.run();
      return;
    }
    const area = geometry && this.activeDropArea(geometry, dragging.card);
    if (!dropped || !area || !this.overDrop(area, geometry)) {
      this.returnToHand();
      if (dropped && !area && geometry && !this.busy && this.outsideHand(geometry, dragging.at)) this.refuse(dragging.card);
      return;
    }
    // A carta espera onde foi solta: a resposta a leva para o lixo ou, se recusada, para a mão.
    this.dropMark.hidden = true;
    this.drop(dragging.card);
  }

  private drag(id: string, at: Point): void {
    if (!this.sortable) return;
    const hand = this.ownHand();
    const card = id as Card;
    if (this.busy || this.awaiting || this.concealed || !this.geometry) {
      if (this.dragging) this.returnToHand();
      return;
    }
    if (!hand.includes(card)) return this.dragSource(id, at);
    const lifted = this.outsideHand(this.geometry, at)
      && (this.activeDropArea(this.geometry, card) !== null || this.canDragToTable(card));
    if (lifted) {
      this.dragging = { card, at, lifted };
      void this.layout(60);
      return;
    }
    const pose = this.handPose(this.geometry, this.view.seat, hand.length);
    const distance = (index: number) => Math.hypot(pose(index).x - at.x, pose(index).y - at.y);
    let slot = 0;
    for (let i = 1; i < hand.length; i++) if (distance(i) < distance(slot)) slot = i;
    const others = hand.filter((other) => other !== card);
    others.splice(slot, 0, card);
    this.orders.set(this.view.seat, others);
    this.dragging = { card, at, lifted };
    void this.layout(90);
  }

  // ---- Monte ----

  /** Daqui até as cartas estarem nas mãos, o anfitrião pode pular a animação. */
  protected beginDeal(): void {
    this.dealing = true;
    if (this.port.deal.canSkip && !this.skipsDeal && !this.skipButton.isConnected) {
      this.controls.append(this.skipButton);
    }
  }

  private endDeal(): void {
    this.dealing = this.skipped = false;
    this.skipButton.remove();
  }

  private get skipsDeal(): boolean {
    return this.skipped || this.port.deal.always;
  }

  /** Espera a animação terminar ou ser pulada. */
  private untilSkipped(animation: Promise<void>): Promise<void> {
    return Promise.race([animation, new Promise<void>((resolve) => (this.stopWaiting = resolve))]);
  }

  protected async poseDeck(pose: DeckPose, ms: number): Promise<void> {
    if (this.closed) return;
    this.deck = pose;
    if (this.dealing && this.skipsDeal) return;
    await this.untilSkipped(this.layout(ms));
  }

  /** Junta `size` cartas no centro e embaralha. */
  protected async shuffleDeck(size: number): Promise<void> {
    this.beginDeal();
    this.deckSize = size;
    await this.poseDeck({ kind: 'stack' }, 450);
    this.deckGathered();
    for (let round = 0; round < 2; round++) {
      await this.poseDeck({ kind: 'split' }, 240);
      await this.poseDeck({ kind: 'riffle' }, 220);
    }
    await this.poseDeck({ kind: 'stack' }, 120);
  }

  /** As cartas da mão anterior já estão no monte. */
  protected deckGathered(): void {}
  /** De onde vem cada carta do monte ao ser juntado; a 0 é a de baixo. */
  protected abstract deckOrigins(): readonly (string | undefined)[];

  /** Distribui do topo do monte. A visão já tem as mãos; todas chegam viradas para baixo. */
  protected async dealCards(packets: readonly { seat: Seat; count: number }[]): Promise<void> {
    this.beginDeal();
    this.deck = null;
    if (this.skipsDeal) {
      this.concealed = this.port.hideHands;
      await this.layout(0);
      this.endDeal();
      return;
    }
    this.deal = new Map();
    this.concealed = true;
    // Com muitos pacotes, as pausas encolhem para a distribuição não se arrastar.
    const pause = Math.min(90, DEAL_PAUSES / packets.length);
    const counts = this.view.handCounts.map(() => 0);
    packets.forEach(({ seat, count }, packet) => {
      for (let i = 0; i < count; i++) {
        const index = this.deal!.size;
        this.deal!.set(handKey(seat, counts[seat]!++), { index, delay: index * 32 + packet * pause });
      }
    });
    await this.untilSkipped(this.layout(300));
    this.deal = null;
    this.concealed = this.port.hideHands;
    this.endDeal();
  }

  // ---- Posições ----

  /** Lado da mesa visto por quem joga: 0 embaixo, 1 direita, 2 em cima, 3 esquerda. */
  protected sideOf(seat: Seat): Side {
    const seats = this.view.handCounts.length;
    const turn = (seat - this.view.seat + seats) % seats;
    return ({ 2: [0, 2], 3: [0, 1, 3] }[seats]?.[turn] ?? turn) as Side;
  }

  protected async layout(ms = MOVE_MS): Promise<void> {
    // Fora da tela não há medidas.
    if (this.closed || this.board.clientWidth === 0) return;
    this.moveMs = ms;
    if (!this.outside || this.deck) void this.held.render([], 0);
    const geometry = (this.geometry = this.measure());
    this.drawDropMark(geometry);
    this.board.classList.toggle('arena-deck', this.arena && this.deck !== null);
    if (!this.deck) return this.scene.render(this.place(geometry), ms);
    const from = this.deckOrigins();
    const pile = deckPlacements(this.deck, this.deckSize, this.onTable(geometry.center), geometry.cardWidth);
    await this.scene.render(
      pile.map((placement) => ({
        ...placement,
        from: from[Number(placement.key.slice(deckKey(0).length - 1))],
      })),
      ms,
    );
  }

  protected handHeight(width: number, cardWidth: number): number {
    const count = this.concealed ? this.view.handCounts[this.view.seat]! : this.ownHandSize;
    return layoutHand(this.handStyle, count, width, cardWidth).height;
  }

  protected fitHandWidth(width: number, cardWidth: number, maxHeight: number): number {
    while (cardWidth > 12 && this.handHeight(width, cardWidth) > maxHeight) cardWidth--;
    return cardWidth;
  }

  /** A mão deste lugar na forma escolhida: em leque ou em fileiras retas. */
  protected ownPose({ width, cardWidth, cardHeight, hand: base }: Geometry, count: number): HandPose {
    const { pose } = layoutHand(this.handStyle, count, width, cardWidth);
    return (index) => {
      const { x, y, rotation } = pose(index);
      return { x: base.x + x, y: base.y + cardHeight / 2 + y, rotation, scale: 1 };
    };
  }

  /** O tamanho visível, mesmo que a mesa seja mais alta que a tela. */
  private get viewport(): { width: number; height: number } {
    return { width: this.board.clientWidth, height: this.scrollView.clientHeight };
  }

  /** Em pé, onde a mesa começa, abaixo dos botões e do aviso da vez. */
  private get tableTop(): number {
    const last = this.side.contains(this.info) ? this.info : this.bar;
    const top = last.offsetTop + last.offsetHeight;
    this.tableStatus.style.top = `${top + 2}px`;
    return top + (this.actionsUnder ? this.tableStatus.offsetHeight : 0) + 4;
  }

  /** Em pé, a altura reservada para as ações, entre a mesa e a mão. */
  private get promptHeight(): number {
    return this.actionsUnder ? 4 : Math.max(this.prompt.offsetHeight + 6, this.promptRoom);
  }

  /** O mínimo reservado, para a mesa não mudar de tamanho quando os botões aparecem e somem. */
  protected get promptRoom(): number {
    return 84;
  }

  /** Espaço livre embaixo da mão. */
  private get handInset(): number {
    return (this.viewport.height <= LOW_HEIGHT ? 6 : 12) + (this.actionsUnder ? ACTIONS_INSET : 0);
  }

  private setWide(wide: boolean): void {
    this.wide = wide;
    this.board.classList.toggle('wide', wide);
    this.placeActions();
  }

  protected frame(): Frame {
    const { width: full, height } = this.viewport;
    const wide = isWide(full, height);
    if (wide !== this.wide) this.setWide(wide);
    const actions = wide ? actionsWidth(full) : 0;
    const width = full - actions;
    this.board.style.setProperty('--side-w', `${actions}px`);
    const preferred = cardWidthAtSize(Math.min(width * 0.19, height * (wide ? 0.135 : 0.115), 96));
    // Uma mão muito grande ainda precisa deixar espaço para a mesa.
    const cardWidth = this.fitHandWidth(width, preferred, height * 0.4);
    const cardHeight = cardWidth * 1.4;
    const inset = this.handInset;
    const handHeight = this.handHeight(width, cardWidth) + inset;
    for (const scene of this.scenes) scene.setCardWidth(cardWidth);
    this.board.style.setProperty('--hand-h', `${handHeight}px`);
    const top = wide ? EDGE : this.tableTop;
    const bottom = height - handHeight - (wide ? 0 : this.promptHeight);
    return {
      width, height, cardWidth, cardHeight, handHeight,
      hand: { x: width / 2, y: height - cardHeight / 2 - inset },
      area: { x: EDGE, y: top, width: width - 2 * EDGE, height: Math.max(bottom - top, 40) },
    };
  }

  /** Junta à tela dividida a mesa e os lugares em volta dela. */
  protected withSeats(frame: Frame, surface: Rect, seats: Seats): Geometry {
    this.position(this.surface, surface);
    this.placePlates(seats);
    const { inner } = seats;
    return { ...frame, inner, seats, center: { x: inner.x + inner.width / 2, y: inner.y + inner.height / 2 } };
  }

  protected measure(): Geometry {
    const frame = this.frame();
    const stand = this.standTable(frame);
    const sides = this.view.handCounts.map((_, seat) => this.sideOf(seat));
    const seats = stand
      ? seatsOnTable(stand.plan, frame.cardWidth, sides, this.showOtherHands, this.camera.facing).seats
      : seatsAround(frame.area, frame.cardWidth, sides, this.showOtherHands);
    this.camera.aim();
    return this.withSeats(frame, stand?.plan ?? frame.area, seats);
  }

  /** Enquadra a mesa, se ela estiver inclinada. Quem mede a mesa chama `camera.aim()` depois. */
  protected standTable({ area, width, height }: Frame): Stand | null {
    return this.camera.frameTable(area, width, height, this.wide);
  }

  /** Do lugar visto na tela para o lugar na mesa, que pode estar girada. */
  protected onTable(point: Point): Point {
    return this.camera.onTable(point);
  }

  /** Cartas da mesa, arrumadas para quem olha de frente, nos lugares delas no tampo. */
  protected onCloth(placements: readonly Placement[]): Placement[] {
    return placements.map((placement) => (this.outside ? {
      ...placement,
      ...this.onTable(placement),
      rotation: (placement.rotation ?? 0) - 90 * this.camera.facing,
    } : placement));
  }

  /** Com a mesa inclinada, a mão de quem joga sai dela, mesmo quando está escondida. */
  protected seatHands(hands: Placement[]): Placement[] {
    if (!this.outside) return hands;
    const { seat, handCounts } = this.view;
    const backs = new Set(Array.from({ length: handCounts[seat]! }, (_, i) => handKey(seat, i)));
    const mine: Placement[] = [];
    const others: Placement[] = [];
    for (const placement of hands) {
      const group = placement.card !== null || backs.has(placement.key) ? mine : others;
      group.push(placement);
    }
    // As que ainda estão sendo dadas só chegam à mão no fim.
    const dealing = mine.some(({ delay }) => delay !== undefined);
    void this.held.render(dealing ? [] : mine, this.moveMs);
    return others;
  }

  /**
   * De onde entra na mesa uma carta que saiu da mão deste lugar. Com a mesa inclinada, a mão está em
   * outra camada: a carta surge na borda, em frente a quem jogou. Na mesa plana ela já está à vista.
   */
  protected fromOwnEdge(scale: number): Placement['enter'] {
    const plan = this.camera.stand?.plan;
    return plan && { x: plan.x + plan.width / 2, y: plan.y + plan.height, scale };
  }

  protected shake(card: Card): void {
    for (const scene of this.scenes) scene.shake(card);
  }

  /** A mão deste lugar embaixo, na forma escolhida; as outras, menores, em volta da mesa. */
  private handPose(geometry: Geometry, seat: Seat, count: number): HandPose {
    const side = this.sideOf(seat);
    if (side === 0) return this.ownPose(geometry, count);
    const spot = geometry.seats.hands[side]!;
    const { x, y } = this.onTable(spot);
    const rotation = SEAT_ROTATIONS[side];
    // Escondida, a mão some no lugar do nome: é de lá que as cartas saem.
    if (spot.depth === 0) return () => ({ x, y, rotation, scale: 0 });
    const style = this.handStyle === 'fan' ? 'fan' : 'line';
    const largest = spot.depth / 1.4;
    const tall = layoutHand(style, count, spot.length + 20, largest, false).height / 1.4 - largest * 0.2;
    // O leque é mais alto que uma carta: as dele encolhem para caber na borda.
    const cardWidth = largest * Math.min(1, largest / tall);
    const { height, pose } = layoutHand(style, count, spot.length + 20, cardWidth, false);
    const middle = (height - cardWidth * 0.28) / 2;
    const turn = (rotation * Math.PI) / 180;
    return (index) => {
      const card = pose(index);
      const along = card.x;
      const across = card.y + middle;
      return {
        x: x + along * Math.cos(turn) - across * Math.sin(turn),
        y: y + along * Math.sin(turn) + across * Math.cos(turn),
        rotation: rotation + card.rotation,
        scale: cardWidth / geometry.cardWidth,
      };
    };
  }

  /** As mãos de todos: a deste lugar aberta; as outras, fechadas. */
  protected hands(geometry: Geometry, { look, origin }: HandOptions): Placement[] {
    const hand = this.ownHand();
    const placements: Placement[] = [];
    const lifted: Placement[] = [];
    const group = this.dragging?.lifted ? this.dragGroup(this.dragging.card) : [];
    this.view.handCounts.forEach((total, seat) => {
      const own = seat === this.view.seat;
      const count = own && !this.concealed ? hand.length : total;
      const pose = this.handPose(geometry, seat, count);
      for (let i = 0; i < count; i++) {
        const { x, y, rotation, scale } = pose(i);
        const card = own && !this.concealed ? hand[i]! : null;
        const key = handKey(seat, i);
        const dealt = this.deal?.get(key);
        const { look: cardLook, raise = 0 } = card ? look(card) : {};
        const groupIndex = card === null ? -1 : group.indexOf(card);
        const dragged = card !== null && (card === this.dragging?.card || groupIndex !== -1) ? this.dragging : null;
        const placement: Placement = {
          key: card ?? key,
          from: dealt
            ? deckKey(this.deckSize - 1 - dealt.index)
            : (origin?.(seat, i, card) ??
              (card ? key : seat === this.shown.seat ? this.shown.cards[i] : undefined)),
          card,
          x: dragged?.at.x ?? x,
          y: y - (dragged ? 0.1 : raise) * geometry.cardHeight,
          rotation,
          scale,
          ...(card && { look: cardLook, tap: card, index: 'corner' as const }),
          ...(own && this.concealed && !this.busy && { tap: REVEAL_HAND, label: 'Ver minhas cartas' }),
          ...(dealt && { delay: dealt.delay }),
        };
        if (dragged?.lifted) {
          lifted.push({
            ...placement,
            x: dragged.at.x + (groupIndex < 0 ? 0 : groupIndex * geometry.cardWidth * 0.26),
            y: dragged.at.y - LIFT * geometry.cardHeight,
            rotation: 0,
          });
        } else placements.push(placement);
      }
      if (own && !this.concealed) this.shown = { seat, cards: [...hand] };
    });
    // Fora da mão, a carta passa por cima de todas.
    return [...placements, ...lifted];
  }

  protected pause(ms: number): Promise<void> {
    return wait(ms);
  }
}
