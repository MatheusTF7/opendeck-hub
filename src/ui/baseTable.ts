import type { Card } from '../core/cards';
import { RuleError, type SeatUpdate, type SeatView } from '../core/match';
import type { Direction, Seat } from '../core/table';
import { readSaved, writeSaved } from '../net/storage';
import { isArenaWide } from './arenaLayout';
import type { Rect } from './buracoLayout';
import { hasReducedHand } from './cardArt';
import { cardWidthAtSize, currentCardIndexSize, currentCardSize } from './cardSize';
import { deckKey, deckPlacements, type DeckPose } from './deck';
import { h, wait } from './dom';
import { currentHandStyle, layoutHand } from './handLayout';
import { notice } from './notice';
import { CardScene, MOVE_MS, type Placement, type Point } from './scene';
import type { GameTable, TablePort } from './table';
import { checkField, leaveFullscreen, tableMenu } from './tableMenu';

export const handKey = (seat: Seat, index: number) => `hand-${seat}-${index}`;
const REVEAL_HAND = 'reveal-hand';
const DIRECTION_ARROWS =
  '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M10 29a22 22 0 0 1 36-14m-1-7 2 8-8 1M54 35a22 22 0 0 1-36 14m1 7-2-8 8-1"/></svg>';

export type TableView = 'classic' | 'outside' | 'fixed' | 'arena' | 'overhead';
const TABLE_VIEW_LABELS: Record<TableView, string> = { classic: 'Clássica', outside: '3D', fixed: '2.5D', arena: 'Arena', overhead: '2D' };
const OTHER_HANDS_KEY = 'arena-hands';
const TABLE_VIEW_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8">' +
  '<path d="M7 9h10l4 9H3z" stroke-linejoin="round"/><circle cx="12" cy="4.5" r="2"/></svg>';

/** Com mais atualizações que isto na fila, a mesa pula para o estado atual em vez de animar tudo. */
const MAX_BACKLOG = 3;

/** Quanto dura, no máximo, a soma das pausas entre um pacote de cartas e o seguinte, em ms. */
const DEAL_PAUSES = 1_500;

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

/** Medidas da mesa no tamanho atual da tela. */
export interface Geometry {
  width: number;
  height: number;
  cardWidth: number;
  cardHeight: number;
  center: Point;
  /** Centro da mão em cada lado: 0 embaixo, 1 direita, 2 em cima, 3 esquerda. */
  sides: [Point, Point, Point, Point];
  arena?: Rect;
  arenaHands?: { cardWidth: number; spread: number };
}

export interface HandDrop {
  area: Rect;
  label: string;
  run(): void;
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
  private readonly arenaPlayers = h('ul', { className: 'arena-players', ariaLabel: 'Jogadores da mesa' });
  private readonly arenaSurface = h('div', { className: 'arena-surface', ariaHidden: 'true' });
  private readonly arenaSlotLayer = h('div', { className: 'arena-slots' });
  protected showOtherHands = readSaved(OTHER_HANDS_KEY) === 'on';
  private readonly otherHands = checkField('Mostrar as mãos dos outros jogadores', OTHER_HANDS_KEY, (on) => {
    this.showOtherHands = on;
    writeSaved(OTHER_HANDS_KEY, on ? 'on' : 'off');
    void this.layout();
  });
  protected tableView: TableView;
  private readonly viewLabel = h('span');
  private readonly viewButton = h('button', {
    className: 'table-view',
    type: 'button',
    onclick: () => this.cycleTableView(),
  }, h('span', { className: 'table-view-icon', ariaHidden: 'true', innerHTML: TABLE_VIEW_ICON }), this.viewLabel);
  /** Nomes dos lados 1, 2 e 3. */
  protected readonly plates = [1, 2, 3].map((side) => h('div', { className: `plate side-${side}` }));
  protected readonly board: HTMLElement;
  protected readonly menu: ReturnType<typeof tableMenu>;
  private readonly resize = new ResizeObserver(() => void this.layout());
  private readonly promptResize = new ResizeObserver(() => {
    if (this.resizeForPrompt) void this.layout();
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
    private readonly tableViews: readonly TableView[] = ['classic', 'arena'],
  ) {
    const saved = readSaved('table-view');
    this.tableView = this.tableViews.find((view) => view === saved) ?? this.tableViews[0]!;
    this.scene = this.createScene();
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
    this.board = h(
      'div',
      { className: 'board' },
      h('header', {}, this.scoreBar, this.viewButton, menu.button, exit),
      this.info,
      this.arenaPlayers,
      this.arenaSurface,
      this.arenaSlotLayer,
      this.scene.element,
      this.dropMark,
      ...this.plates,
      this.prompt,
      h('div', { role: 'status' }, this.announcement),
      this.dialog,
      menu.dialog,
    );
    this.applyDeckStyle();
    this.applyCardIndexSize();
    this.otherHands.input.checked = this.showOtherHands;
    menu.extras.append(this.otherHands.field);
    // Esc não pode fechar o resultado: sem ele não há como seguir.
    this.dialog.addEventListener('cancel', (event) => event.preventDefault());
    this.view = port.viewFor(port.seat ?? 0);
    this.showTableView();
    root.replaceChildren(this.board);
  }

  private applyDeckStyle(): void {
    this.board.toggleAttribute('data-reduced-hand', hasReducedHand());
  }

  private applyCardIndexSize(): void {
    this.board.style.setProperty('--card-index-scale', String(currentCardIndexSize() / 100));
  }

  protected createScene(): CardScene {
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
    const seat = this.port.seat ?? this.waitingFor(this.view) ?? 0;
    this.join(seat);
    this.resize.observe(this.board);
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
  protected abstract place(geometry: Geometry): Placement[];

  // ---- Vista pelo hub ----

  close(): void {
    this.closed = true;
    this.clearAnnouncement();
    this.port.close?.();
    this.unsubscribe();
    this.error.dismiss();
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
    this.scene.finish();
    this.stopWaiting();
  }

  setPlayers(port: TablePort<Event, View, Action>, online: readonly boolean[]): void {
    this.port = port;
    this.online = online;
    this.drawPlates();
    this.drawArenaPlayers();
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
      if (skip) this.queue = [];
      if (skip || update.events.length === 0) this.jumpTo(update.view);
      else {
        this.clearAnnouncement();
        this.view = update.view;
        this.awaiting = false;
        this.dragging = null;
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
    this.announcementTimer = setTimeout(() => this.clearAnnouncement(), ms);
  }

  private clearAnnouncement(): void {
    clearTimeout(this.announcementTimer);
    this.announcement.hidden = true;
    this.announcement.replaceChildren();
  }

  protected drawTable(): void {
    this.drawScore();
    this.drawPlates();
    this.drawArenaPlayers();
    this.controls.replaceChildren();
  }

  protected get arena(): boolean {
    return this.tableView === 'arena';
  }

  protected get resizeForPrompt(): boolean {
    return this.arena;
  }

  protected get arenaPromptHeight(): number {
    return Math.max(this.prompt.offsetHeight + 6, this.board.clientHeight <= 480 ? 48 : 84);
  }

  protected releaseWithGeometry(dropped: boolean): void {
    if (this.geometry) this.releaseSource(dropped, this.geometry);
  }

  protected get canShowOtherHands(): boolean {
    return this.arena;
  }

  private get nextTableView(): TableView {
    const current = this.tableViews.indexOf(this.tableView);
    return this.tableViews[(current + 1) % this.tableViews.length]!;
  }

  private cycleTableView(): void {
    const previous = this.tableView;
    this.tableView = this.nextTableView;
    writeSaved('table-view', this.tableView);
    this.dragging = null;
    this.showTableView();
    this.drawArenaPlayers();
    void this.layout(this.tableViewChanged(previous));
  }

  private showTableView(): void {
    this.board.classList.toggle('arena', this.arena);
    this.otherHands.field.hidden = !this.canShowOtherHands;
    const current = TABLE_VIEW_LABELS[this.tableView];
    const next = TABLE_VIEW_LABELS[this.nextTableView];
    this.viewLabel.textContent = current;
    this.viewButton.ariaLabel = `Visualização da mesa: ${current}. Próxima: ${next}`;
    this.viewButton.title = `Mudar visualização para ${next}`;
  }

  /** Duração do movimento de cartas ao trocar de visualização. */
  protected tableViewChanged(_previous: TableView): number {
    return 0;
  }

  protected arenaTeam(_seat: Seat): number | undefined {
    return undefined;
  }

  protected isFino(_seat: Seat): boolean {
    return false;
  }

  private drawArenaPlayers(): void {
    if (!this.arena) return;
    const { seat: own, handCounts } = this.view;
    const turn = this.waitingFor(this.view);
    this.arenaPlayers.replaceChildren(...handCounts.map((_, offset) => {
      const seat = (own + offset) % handCounts.length;
      const count = handCounts[seat]!;
      const team = this.arenaTeam(seat);
      const active = seat === turn;
      const name = seat === own && this.port.seat !== null ? `${this.name(seat)} (você)` : this.name(seat);
      const note = this.online[seat] === false ? 'Desconectado' : this.plateNote(seat);
      const player = h('li', { className: team === undefined ? '' : `team-${team}`, ariaCurrent: active ? 'true' : null },
        h('strong', { title: name }, name),
        h('small', {}, active ? 'Na vez' : '', active && note ? ' · ' : '', note ?? ''),
        h('span', { className: 'arena-count', ariaLabel: `${count} ${count === 1 ? 'carta' : 'cartas'}` }, String(count)),
      );
      player.classList.toggle('fino', this.isFino(seat));
      return player;
    }));
    this.board.classList.toggle('your-turn', own === turn);
  }

  protected drawArenaSlots(slots: readonly { rect: Rect; text: string; active?: boolean }[]): void {
    this.arenaSlotLayer.replaceChildren(...slots.map(({ rect, text, active }) => {
      const slot = h('div', { className: `arena-slot${active ? ' available' : ''}` }, h('span', {}, text));
      this.setArenaRect(slot, rect);
      return slot;
    }));
  }

  private setArenaRect(element: HTMLElement, { x, y, width, height }: Rect): void {
    Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  }

  private drawPlates(): void {
    const { seat: own, handCounts } = this.view;
    this.plates.forEach((plate) => (plate.hidden = true));
    for (let seat = 0; seat < handCounts.length; seat++) {
      if (seat === own) continue;
      const plate = this.plates[this.sideOf(seat) - 1]!;
      const away = this.online[seat] === false;
      const note = away ? 'desconectado' : this.plateNote(seat);
      plate.hidden = false;
      plate.replaceChildren(h('span', {}, this.plateText(seat)));
      plate.classList.toggle('away', away);
      if (note) plate.append(h('small', {}, note));
    }
  }

  protected name(seat: Seat): string {
    return this.port.names[seat]!;
  }

  protected button(label: string, onclick: () => void, className = 'primary'): HTMLButtonElement {
    return h('button', { className, type: 'button', onclick }, label);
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

  /** Onde soltar uma carta da mão para descartar; null quando não se pode descartar. */
  protected dropArea(_geometry: Geometry): Rect | null {
    return null;
  }

  /** Uma carta da mão foi solta sobre o lixo. */
  protected drop(_card: Card): void {}

  protected canDragToTable(_card: Card): boolean { return false; }
  protected tableDrop(_card: Card, _at: Point): HandDrop | null { return null; }
  protected dragGroup(_card: Card): readonly Card[] { return []; }
  protected dragSource(_id: string, _at: Point): void {}
  protected releaseSource(_dropped: boolean, _geometry: Geometry): void {}

  protected outsideHand({ width, height, cardWidth }: Geometry, at: Point): boolean {
    return at.y < height - this.handHeight(width, cardWidth) - 16;
  }

  private activeDropArea(geometry: Geometry): Rect | null {
    return this.busy || this.awaiting || this.concealed ? null : this.dropArea(geometry);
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
    const area = target?.area ?? (this.dragging && this.activeDropArea(geometry));
    this.dropMark.hidden = !area;
    if (!area) return;
    const over = target !== null || this.overDrop(area, geometry);
    this.dropMark.classList.toggle('over', over);
    this.dropMark.firstElementChild!.textContent = target?.label ?? (over ? 'Solte para descartar' : 'Descartar aqui');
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
    const area = geometry && this.activeDropArea(geometry);
    if (!dropped || !area || !this.overDrop(area, geometry)) return this.returnToHand();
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
      && (this.activeDropArea(this.geometry) !== null || this.canDragToTable(card));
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
  protected sideOf(seat: Seat): 0 | 1 | 2 | 3 {
    const seats = this.view.handCounts.length;
    const turn = (seat - this.view.seat + seats) % seats;
    return ({ 2: [0, 2], 3: [0, 1, 3] }[seats]?.[turn] ?? turn) as 0 | 1 | 2 | 3;
  }

  protected async layout(ms = MOVE_MS): Promise<void> {
    if (this.closed) return;
    const geometry = (this.geometry = this.measure());
    this.drawDropMark(geometry);
    this.board.classList.toggle('arena-deck', this.arena && this.deck !== null);
    if (!this.deck) return this.scene.render(this.place(geometry), ms);
    const from = this.deckOrigins();
    const pile = deckPlacements(this.deck, this.deckSize, geometry.center, geometry.cardWidth);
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
  protected ownPose({ width, cardWidth, cardHeight, sides }: Geometry, count: number, wrap = true): HandPose {
    const base = sides[0];
    const { pose } = layoutHand(this.handStyle, count, width, cardWidth, wrap);
    return (index) => {
      const { x, y, rotation } = pose(index);
      return { x: base.x + x, y: base.y + cardHeight / 2 + y, rotation, scale: 1 };
    };
  }

  protected measure(): Geometry {
    if (this.arena) return this.measureArena();
    const { clientWidth: width, clientHeight: height } = this.board;
    const cardWidth = cardWidthAtSize(Math.min(width * 0.19, height * 0.115, 96));
    const cardHeight = cardWidth * 1.4;
    this.scene.setCardWidth(cardWidth);
    const handHeight = this.handHeight(width, cardWidth);
    this.board.style.setProperty('--hand-h', `${handHeight + 16}px`);

    const top = 96;
    /** Em telas deitadas o aviso e o botão ficam em uma linha só (ver style.css). */
    const promptHeight = height <= 480 ? 50 : 90;
    const center: Point = {
      x: width / 2,
      y: (top + height - handHeight - promptHeight) / 2 + 10,
    };
    const [right, across, left] = [this.plates[0]!, this.plates[1]!, this.plates[2]!];
    right.style.top = left.style.top = `${center.y - cardWidth - 32}px`;
    // Com pouca altura, o nome de quem está em frente vai para o lado das cartas dele.
    const beside = height < 600;
    across.classList.toggle('beside', beside);
    across.style.left = `${width / 2 + (beside ? cardWidth + 8 : 0)}px`;
    across.style.top = `${beside ? top : top + cardHeight * 0.45 + 6}px`;
    return {
      width,
      height,
      cardWidth,
      cardHeight,
      center,
      sides: [
        { x: width / 2, y: height - cardHeight / 2 - 16 },
        { x: width - cardHeight * 0.2, y: center.y },
        { x: width / 2, y: top + cardHeight * 0.2 },
        { x: cardHeight * 0.2, y: center.y },
      ],
    };
  }

  private measureArena(): Geometry {
    const { clientWidth: width, clientHeight: height } = this.board;
    const margin = width < 500 ? 8 : 16;
    const wide = isArenaWide(width, height);
    const belowPlayers = this.arenaPlayers.offsetTop + this.arenaPlayers.offsetHeight;
    const playerWidth = (this.arenaPlayers.firstElementChild as HTMLElement | null)?.offsetWidth ?? 0;
    const size = currentCardSize();
    const backWidth = this.showOtherHands ? Math.min(cardWidthAtSize(Math.min(24, height * 0.045), size), playerWidth / 3) : 0;
    const backHeight = backWidth * 1.4;
    const top = belowPlayers + 8 + (backWidth > 0 ? backHeight + 6 : 0);
    const promptHeight = this.arenaPromptHeight;
    const minSurface = wide ? 92 : 128;
    const maxHand = Math.max(height - top - promptHeight - minSurface, height * 0.14);
    const preferredWidth = cardWidthAtSize(Math.min(width * 0.19, height * (wide ? 0.12 : 0.115), 100), size);
    const cardWidth = this.fitHandWidth(width, preferredWidth, maxHand - 10);
    const cardHeight = cardWidth * 1.4;
    const handHeight = this.handHeight(width, cardWidth) + 10;
    const arena = { x: margin, y: top, width: width - 2 * margin, height: Math.max(height - top - handHeight - promptHeight, 40) };
    const center = { x: width / 2, y: top + arena.height / 2 };
    const sides: Geometry['sides'] = [
      { x: width / 2, y: height - cardHeight / 2 - 10 }, center, center, center,
    ];
    this.view.handCounts.forEach((_, seat) => {
      const side = this.sideOf(seat);
      if (side === 0) return;
      const offset = (seat - this.view.seat + this.view.handCounts.length) % this.view.handCounts.length;
      const player = this.arenaPlayers.children[offset] as HTMLElement | undefined;
      if (player) sides[side] = { x: this.arenaPlayers.offsetLeft + player.offsetLeft + player.offsetWidth / 2,
        y: belowPlayers + (backWidth > 0 ? 6 + backHeight / 2 : 0) };
    });
    this.scene.setCardWidth(cardWidth);
    this.board.style.setProperty('--hand-h', `${handHeight}px`);
    this.setArenaRect(this.arenaSurface, arena);
    return {
      width, height, cardWidth, cardHeight, center, sides, arena,
      ...(backWidth > 0 && { arenaHands: { cardWidth: backWidth, spread: Math.min(backWidth * 3, playerWidth - backWidth - 8) } }),
    };
  }

  /** A mão deste lugar embaixo, na forma escolhida; as outras, menores, em volta da mesa. */
  protected handPose(geometry: Geometry, seat: Seat, count: number): HandPose {
    const { cardWidth, sides } = geometry;
    const side = this.sideOf(seat);
    const base = sides[side];
    if (side === 0) return this.ownPose(geometry, count);
    if (geometry.arena) {
      const { arenaHands } = geometry;
      if (!arenaHands) return () => ({ ...base, rotation: 0, scale: 0 });
      const scale = arenaHands.cardWidth / cardWidth;
      const step = Math.min(arenaHands.cardWidth * 0.28, arenaHands.spread / Math.max(count - 1, 1));
      return (index) => ({ x: base.x + (index - (count - 1) / 2) * step, y: base.y, rotation: 0, scale });
    }
    const vertical = side === 1 || side === 3;
    // Mãos grandes não passam da largura de uma de 10, para não cobrir o que está ao lado.
    const step = cardWidth * Math.min(0.16, 1.44 / Math.max(count - 1, 1));
    return (index) => {
      const offset = index - (count - 1) / 2;
      return {
        x: base.x + (vertical ? 0 : offset * step),
        y: base.y + (vertical ? offset * step : 0),
        rotation: vertical ? 90 : 0,
        scale: 0.5,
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
