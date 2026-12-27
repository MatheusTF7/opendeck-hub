import { buildDeck, RANKS, rankOf, isJoker, sortCards, type Card } from '../core/cards';
import { layMeld, type LaidMeld } from '../core/laidMelds';
import { dealOrder } from '../core/deal';
import type { Seat } from '../core/table';
import { meldOrder } from '../games/buraco/meldInfo';
import {
  isCanasta,
  isWild,
  meldPoints,
  meldRules,
  partnerOf,
  teamOf,
  type BuracoAction,
  type BuracoEvent,
  type BuracoView,
  type Team,
  type TeamResult,
} from '../games/buraco/rules';
import { readSaved, writeSaved } from '../net/storage';
import { BaseTable, handKey, type Geometry, type HandDrop, type HandPose, type TableView } from './baseTable';
import { arenaBuraco, arenaBuracoPiles, arenaBuracoSlots, isArenaWide } from './arenaLayout';
import { BuracoInspector, meldName } from './buracoInspector';
import {
  cameraOver,
  chooseMeldStyle,
  currentMeldStyle,
  FOOT,
  isWide,
  layPiles,
  flowMelds,
  MELD_STYLES,
  OUTSIDE_LARGEST,
  outsideLayout,
  overheadLayout,
  OVERHEAD_HAND_GAP,
  packMelds,
  SEALED,
  tableLayout,
  tablePlan,
  TAIL,
  TILT,
  turnPoint,
  VERY_LOW,
  type Camera,
  type Field,
  type LaidPiles,
  type Rect,
  type Side,
  type TableLayout,
} from './buracoLayout';
import { backUrl, preloadArt } from './cardArt';
import { cardWidthAtSize } from './cardSize';
import { deckKey } from './deck';
import { h } from './dom';
import { cardName, cardText, createFront, MOVE_MS, trackDrag, type Placement, type Point } from './scene';
import type { TablePort } from './table';
import { checkField, optionsField } from './tableMenu';

const STOCK_TAP = 'stock';
const PILE_TAP = 'pile';
const SEAT_ROTATIONS = [0, -90, 180, 90] as const;
/** O monte tem dezenas de cartas, mas só estas são desenhadas. */
const STOCK_SHOWN = 14;
const stockKey = (index: number) => `stock-${index}`;
const mortoKey = (morto: number, index: number) => `morto-${morto}-${index}`;
/** Com o sinal de menos de verdade, da largura de um algarismo. */
const points = (value: number) => String(value).replace('-', '−');
/** Mostra as cartas recém-obtidas e os encaixes na mesa. Só vale neste aparelho. */
const FOCUS_KEY = 'buraco-focus';
const PREVIEW_KEY = 'buraco-meld-preview';
const COUNTING_KEY = 'buraco-counting-help';
const CANASTA_KEY = 'buraco-canasta-indicator';
const CANASTA_INDICATORS = [
  { id: 'border', label: 'Borda', about: 'Dourada para limpa, azul para suja' },
  { id: 'label', label: 'Texto', about: 'Mostra Limpa ou Suja junto ao jogo' },
  { id: 'none', label: 'Sem destaque', about: 'O tipo fica disponível ao abrir o jogo' },
] as const;
const ACTIONS_INSET = 22;
const ACTIONS_KEY = 'buraco-actions-position';
const turnIcon = (mirrored: boolean) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${mirrored ? ' style="scale: -1 1"' : ''}>` +
  '<path d="M4 9c2-3 5-4.5 8.5-4.5A8 8 0 1 1 5 16M4 4v5h5"/></svg>';
const RESET_VIEW_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
const zoomIcon = (closer: boolean) =>
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
  `<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6${closer ? 'm-3-3v6' : ''}"/></svg>`;
const MAX_ZOOM = 3;
const ZOOM_STEP = 1.25;
/** Quanto a mesa gira e inclina para cada px que o dedo anda, em graus. */
const YAW_SPEED = 0.45;
const TILT_SPEED = 0.2;
/** Quanto o dedo anda até deixar de ser um toque. */
const TURN_START = 8;
/** As cartas se viram para quem olha um pouco depois do meio do caminho, para não irem e voltarem. */
const FACE_AT = 52;
/** Fatias que formam a espessura do tampo, em px abaixo dele. */
const SLABS = [18, 15, 12, 9, 6, 3];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** A parte da mesa onde ficam os jogos de alguém. A cor é da dupla, igual em todos os aparelhos. */
function createZone() {
  const title = h('b');
  const empty = h('p', {}, 'Nenhum jogo na mesa');
  return { element: h('section', { className: 'zone', hidden: true }, title, empty), title, empty };
}

export class BuracoTable extends BaseTable<BuracoEvent, BuracoView, BuracoAction> {
  private picked: Card[] = [];
  private selectedSeparated: LaidMeld | null = null;
  private selectedTableMeld: number | null = null;
  private selectedMeldAnchor: HTMLButtonElement | null = null;
  private readonly separatedBySeat = new Map<Seat, LaidMeld[]>();
  private separatedRound = 0;
  private byRank = false;
  /** Quem está agindo na animação: as cartas novas da mesa saem da mão dele. */
  private source: Seat | null = null;
  /** De onde vieram as cartas que entraram por último em uma mão. */
  private incoming: {
    seat: Seat; keys: string[]; origin?: Point & { scale: number };
    origins?: Map<Card, Point>;
  } | null = null;
  private received: Card[] = [];
  private mortoAsStock = false;
  private lastKeys: string[] = [];
  private table: TableLayout | null = null;
  private piles: LaidPiles | null = null;
  private readonly tags = h('div', { className: 'tags' });
  private readonly roundCounter = h('span', { className: 'round-counter' });
  private readonly pileGhost = h('div', { className: 'card pile-ghost', hidden: true, ariaHidden: 'true' });
  private pileDrag: { id: string; at: Point; meld?: number } | null = null;
  private readonly scrollView = h('div', { className: 'buraco-scroll' });
  private readonly tableStatus = h('div', { className: 'buraco-turn-status', hidden: true });
  private readonly scrollResize = new ResizeObserver(() => void this.layout(0));
  private readonly actionsLink = this.button('Ações ↓', () => this.prompt.scrollIntoView({ block: 'end' }), 'exit');
  private readonly actionsArrow = this.button('⌄', () => this.prompt.scrollIntoView({ block: 'nearest' }), 'actions-arrow');
  private readonly tableLink = this.button('Voltar à mesa ↑', () => this.scrollView.scrollTo({ top: 0 }), 'secondary table-link');
  private actionsBelow = readSaved(ACTIONS_KEY) !== 'above';
  private readonly rim = h('div', { className: 'rim' });
  private readonly zones = [createZone(), createZone()] as const;
  private readonly previewCards = h('div', { className: 'faces' });
  private readonly preview = h('aside', { className: 'meld-preview', hidden: true },
    h('b', {}, 'Jogo em formação'), this.previewCards);
  private readonly countingShelf = h('section', { className: 'counted-melds', ariaLabel: 'Batidas separadas', hidden: true });
  private reviewingRound = false;
  /** Tudo o que se inclina em terceira pessoa. */
  private readonly world = h('div', { className: 'world' });
  private readonly cameraFrame = h('div', { className: 'camera-frame' });
  /** O que fica sob as cartas e sobre elas; em terceira pessoa, sempre de frente para quem olha. */
  private readonly under = h('div', { className: 'facing' });
  private readonly over = h('div', { className: 'facing over' });
  private readonly slabs = SLABS.map(() => h('div', { className: 'slab' }));
  /** Em terceira pessoa, a mão de quem joga fica fora da mesa, de frente. */
  private readonly held = this.createScene();
  private moveMs = MOVE_MS;
  /** Um botão por jogo da mesa, por cima das cartas dele. */
  private readonly meldButtons: HTMLButtonElement[] = [];
  private readonly meldLayer = h('div', { className: 'meld-layer' });
  private readonly liftButton = this.button('Levantar este jogo', () => {
    if (this.selectedTableMeld !== null) this.liftMeld(this.selectedTableMeld);
  });
  private readonly meldActions = h('div', { className: 'meld-actions', hidden: true, ariaLabel: 'Ações da batida', role: 'group' },
    this.liftButton,
    this.button('Ver de perto', () => {
      if (this.selectedTableMeld !== null) this.inspector.open({ team: this.team, meld: this.selectedTableMeld });
    }, 'secondary'),
  );
  private meldsShown = 0;
  private meldStyle = currentMeldStyle();
  private canastaIndicator = CANASTA_INDICATORS.find(({ id }) => id === readSaved(CANASTA_KEY))?.id ?? 'border';
  private focusing = readSaved(FOCUS_KEY) !== 'off';
  private showPreview = readSaved(PREVIEW_KEY) !== 'off';
  private countingHelp = readSaved(COUNTING_KEY) !== 'off';
  private angle = { yaw: 0, tilt: TILT.start };
  private zoom = 1;
  private pan: Point = { x: 0, y: 0 };
  private railWidth = 0;
  /** Para que lado as cartas estão viradas, em quartos de volta da mesa. */
  private facing = 0;
  private stand: { area: Rect; clip: Rect; plan: Rect; camera: Camera } | null = null;
  /** A mesa está sendo girada com o dedo: o toque que termina o gesto não vale. */
  private turning = false;
  private spin = 0;
  private moving: ReturnType<typeof setTimeout> | undefined;
  private readonly cameraEvents = new AbortController();
  private readonly cameraPointers = new Map<number, Point>();
  private readonly turnButtons = h(
    'div',
    { className: 'turns' },
    this.cameraButton('Girar a mesa para a esquerda', turnIcon(false), () => this.turnTo(-1)),
    this.cameraButton('Afastar a mesa', zoomIcon(false), () => this.zoomAt(this.zoom / ZOOM_STEP)),
    this.cameraButton('Restaurar posição inicial da mesa', RESET_VIEW_ICON, () => this.restoreCamera()),
    this.cameraButton('Aproximar a mesa', zoomIcon(true), () => this.zoomAt(this.zoom * ZOOM_STEP)),
    this.cameraButton('Girar a mesa para a direita', turnIcon(true), () => this.turnTo(1)),
  );
  private readonly inspector = new BuracoInspector(() => ({
    view: this.view,
    hand: this.concealed ? [] : this.ownHand(),
    teamName: (team) => this.teamName(team),
    notice: this.myTurn ? 'É a sua vez' : '',
    lift: (team, meld) => {
      if (team !== this.team || !this.canLiftAttempt) return null;
      return {
        label: this.liftLabel(meld),
        run: () => this.liftMeld(meld),
      };
    },
  }));
  /** Cartas que já estavam em jogos baixados na última vez que a mesa foi desenhada. */
  private melded = new Set<Card>();

  constructor(root: HTMLElement, port: TablePort<BuracoEvent, BuracoView, BuracoAction>) {
    super(root, port, ['overhead', 'classic', 'outside', 'fixed', 'arena']);
    this.board.classList.add('buraco');
    this.scoreBar.hidden = true;
    this.actionsLink.classList.add('actions-link');
    this.actionsArrow.ariaLabel = 'Mostrar ações abaixo da mão';
    this.scoreBar.after(this.roundCounter, this.actionsLink);
    this.scrollView.append(this.board);
    root.replaceChildren(this.scrollView);
    this.scrollResize.observe(this.scrollView);
    this.prompt.prepend(this.tableLink);
    this.placeActions();
    this.scene.element.before(this.cameraFrame);
    this.under.append(...this.zones.map(({ element }) => element), ...this.plates);
    this.over.append(this.meldLayer, this.tags);
    this.cameraFrame.append(...this.slabs, this.world);
    this.world.append(this.rim, this.under, this.scene.element, this.over);
    this.held.element.classList.add('held');
    this.cameraFrame.after(this.held.element, this.turnButtons);
    this.listenTurns();
    this.menu.button.classList.add('last');
    this.addOptions();
    this.prompt.append(h('div', { className: 'hand-melds' }, this.preview, this.countingShelf));
    this.board.append(this.tableStatus, this.meldActions, this.pileGhost, this.actionsArrow, this.inspector.dialog);
    preloadArt(buildDeck(RANKS, 1, true));
    this.start();
  }

  override close(): void {
    this.scrollResize.disconnect();
    this.cameraEvents.abort();
    cancelAnimationFrame(this.spin);
    clearTimeout(this.moving);
    super.close();
  }

  /** No menu ficam as opções de Buraco e o botão de sair. */
  private addOptions(): void {
    const { dialog, page, extras, finish } = this.menu;
    const focus = checkField('Destacar encaixes de cartas obtidas ou escolhidas', 'buraco-focus', (on) => {
      this.focusing = on;
      writeSaved(FOCUS_KEY, on ? 'on' : 'off');
      if (!this.busy) this.refresh();
    });
    focus.input.checked = this.focusing;
    const preview = checkField('Mostrar prévia do jogo em formação', PREVIEW_KEY, (on) => {
      this.showPreview = on;
      writeSaved(PREVIEW_KEY, on ? 'on' : 'off');
      this.drawPreview();
    });
    preview.input.checked = this.showPreview;
    const counting = checkField('Mostrar pontos das batidas separadas quando emburricado', COUNTING_KEY, (on) => {
      this.countingHelp = on;
      writeSaved(COUNTING_KEY, on ? 'on' : 'off');
      if (!this.busy) this.refresh();
    });
    counting.input.checked = this.countingHelp;
    extras.append(
      optionsField('Posição das ações', 'actions-position', [
        { id: 'below', label: 'Abaixo da mão', about: 'Role para acessar os comandos' },
        { id: 'above', label: 'Acima da mão', about: 'Comandos junto da mesa' },
      ], this.actionsBelow ? 'below' : 'above', (position) => {
        this.actionsBelow = position === 'below';
        writeSaved(ACTIONS_KEY, position);
        this.placeActions();
        void this.layout(0);
      }),
      optionsField('Jogos na mesa', 'meld-style', MELD_STYLES, this.meldStyle, (style) => {
        chooseMeldStyle(style);
        this.meldStyle = style;
        void this.layout();
      }),
      optionsField('Indicação de canastras', 'canasta-indicator', CANASTA_INDICATORS, this.canastaIndicator, (indicator) => {
        this.canastaIndicator = indicator;
        writeSaved(CANASTA_KEY, indicator);
        void this.layout();
      }),
      focus.field,
      preview.field,
      counting.field,
    );
    page.querySelector('header')!.after(this.info);
    finish.before(
      h('button', {
        className: 'action plain',
        type: 'button',
        onclick: () => {
          dialog.close();
          this.port.onExit();
        },
      }, 'Sair da partida'),
    );
  }

  private placeActions(): void {
    this.actionsLink.hidden = !this.actionsBelow;
    this.actionsArrow.hidden = !this.actionsBelow;
    this.tableLink.hidden = !this.actionsBelow;
    this.prompt.classList.toggle('below-hand', this.actionsBelow);
    this.board.classList.toggle('actions-below', this.actionsBelow);
    if (this.actionsBelow) this.board.after(this.prompt);
    else this.board.append(this.prompt);
    this.placeTurnStatus();
  }

  private placeTurnStatus(): void {
    const inTable = this.actionsBelow && this.overhead;
    this.tableStatus.hidden = !inTable;
    if (inTable) this.tableStatus.append(this.error.element, this.status);
    else this.controls.before(this.error.element, this.status);
  }

  get isOver(): boolean {
    return this.view.phase === 'gameOver';
  }

  protected waitingFor({ phase, turn, asked }: BuracoView): Seat | null {
    if (phase === 'roundOver' || phase === 'gameOver') return null;
    return asked === 'waiting' ? partnerOf(turn) : turn;
  }

  protected turnNotice(seat: Seat) {
    const { round, asked } = this.view;
    return { key: round, ...(asked === 'waiting' && { text: `${this.name(seat)} vai responder ao parceiro` }) };
  }

  private get myTurn(): boolean {
    // Responder ao parceiro não é ter a vez.
    return this.view.turn === this.view.seat && this.waitingFor(this.view) === this.view.seat;
  }

  private get team(): Team {
    return this.teamAt(this.view.seat);
  }

  private teamAt(seat: Seat): Team {
    return teamOf(seat);
  }

  /** Todas, começando pela de quem vê a mesa. */
  private get teams(): Team[] {
    const count = this.view.melds.length;
    return this.view.melds.map((_, i) => (this.team + i) % count);
  }

  protected async intro(): Promise<void> {
    const { phase, round, pileCount, handCounts, melds } = this.view;
    const untouched = pileCount === 0 && melds.flat().length === 0;
    if (round === 1 && phase === 'draw' && untouched && new Set(handCounts).size === 1) {
      await this.startRound();
    } else {
      const turn = this.waitingFor(this.view);
      if (turn !== null && this.isFino(turn)) {
        this.drawTable();
        await this.layout(0);
        await this.announceFino(turn);
      }
    }
  }

  protected reset(): void {
    this.clearPileDrag();
    this.picked = [];
    this.selectedSeparated = null;
    this.selectedTableMeld = null;
    this.source = null;
    this.incoming = null;
    this.received = this.view.openingDraw ? [this.view.openingDraw] : [];
    this.reconcileSeparatedMelds();
    this.inspector.close();
  }

  protected override refresh(): void {
    this.drawCountingShelf();
    super.refresh();
    this.inspector.refresh();
    this.drawPreview();
  }

  // ---- Animações ----

  protected async play(events: BuracoEvent[]): Promise<void> {
    this.clearPileDrag();
    this.selectedTableMeld = null;
    this.meldActions.hidden = true;
    this.source = null;
    this.incoming = null;
    // Quem está escolhendo cartas enquanto outro joga não perde a escolha.
    this.picked = this.waitingFor(this.view) === null ? [] : this.picked.filter((card) => this.view.hand.includes(card));
    this.reconcileSeparatedMelds();
    this.drawCountingShelf();
    this.drawPreview();
    const final = this.view;
    const playing = final.turn === final.seat && (final.phase === 'play' || final.phase === 'chooseDraw');
    this.received = playing ? this.received.filter((card) => final.hand.includes(card)) : [];
    for (const [i, event] of events.entries()) {
      if (this.closed) return;
      const next = events[i + 1]?.type;
      const emptied = events.slice(i + 1).some(({ type }) => type === 'tookMorto');
      switch (event.type) {
        case 'roundStarted':
          this.orders.clear();
          await this.startRound();
          await this.announceBuried();
          break;
        case 'drew':
          if (event.replaced) {
            this.source = event.seat;
            await this.stage(final, {
              stockCount: final.stockCount + 1,
              handCounts: this.withCount(final, event.seat, final.handCounts[event.seat]! - 1),
              hand: final.hand.filter((card) => card !== event.card),
            });
            this.source = null;
          }
          if (playing && event.seat === final.seat && event.card) this.received = [event.card];
          this.incoming = {
            seat: event.seat, keys: [stockKey(final.stockCount)],
            ...(this.piles && { origin: { ...this.piles.stock, scale: this.piles.scale } }),
          };
          await this.layout(380);
          this.incoming = null;
          break;
        case 'keptDraw':
          break;
        case 'tookPile': {
          const pile = this.piles;
          const top = pile?.pile.at(-1);
          const origins = new Map<Card, Point>();
          if (pile) event.cards.slice(-pile.pile.length).forEach((card, index) => {
            const point = pile.pile[index];
            if (point) origins.set(card, point);
          });
          if (playing && event.seat === final.seat) {
            this.received = event.cards.filter((card) => final.hand.includes(card));
          }
          this.source = event.seat;
          this.status.textContent = `${this.name(event.seat)} pegou a pilha de descarte`;
          if (next === 'melded') {
            // Primeiro a carta de cima entra no jogo; depois o resto vai para a mão.
            const rest = event.cards.slice(0, -1);
            await this.stage(final, {
              pile: rest.slice(-2),
              pileCount: rest.length,
              handCounts: this.withCount(final, event.seat, Math.max(final.handCounts[event.seat]! - rest.length, 0)),
              hand: final.hand.filter((card) => !rest.includes(card)),
            });
          }
          this.incoming = {
            seat: event.seat, keys: next === 'melded' ? event.cards.slice(0, -1) : event.cards, origins,
            ...(top && pile && { origin: { ...top, scale: pile.scale } }),
          };
          await this.layout(420);
          this.incoming = null;
          await this.pause(300);
          break;
        }
        case 'melded': {
          this.source = event.seat;
          if (emptied) await this.stage(final, this.beforeMorto(final, event.seat));
          else await this.layout(420);
          const meld = final.melds[this.teamAt(event.seat)]?.[event.meld];
          if (event.canasta) await this.announceCentered(`${this.name(event.seat)} fechou uma canastra!`);
          else if (meld?.cards.length === 6) {
            await this.announceCentered(`${this.name(event.seat)} fez um jogo de seis cartas!`);
          }
          break;
        }
        case 'opened':
          this.drawTable();
          await this.announceCentered(`${this.name(event.seat)} saiu do emburricado com ${event.points} pontos!`);
          break;
        case 'pickedUp':
          this.drawTable();
          this.status.textContent = event.failed
            ? `${this.name(event.seat)} não saiu e levantou as cartas. Agora a saída pede ${event.opening} pontos`
            : `${this.name(event.seat)} levantou as cartas para reorganizar`;
          // Na própria mão, cada carta volta com o próprio elemento.
          if (event.seat !== final.seat) this.incoming = { seat: event.seat, keys: event.cards };
          if (event.failed) await this.stage(final, this.beforeDiscard(final, event.seat));
          else await this.layout(420);
          this.incoming = null;
          await this.pause(event.failed ? 1_800 : 700);
          break;
        case 'asked':
          // Sem isto, o aviso fica na tela até o parceiro responder.
          if (event.late) {
            await this.announce(`${this.name(event.seat)} perguntou depois de baixar: não pode bater`, 2_200);
          }
          break;
        case 'answered':
          await this.announce(`${this.name(event.seat)}: ${event.yes ? 'pode bater!' : 'não pode bater'}`, 1_600);
          break;
        case 'fino':
          this.drawTable();
          await this.announceFino(event.seat);
          break;
        case 'discarded':
          this.source = event.seat;
          if (emptied) await this.stage(final, this.beforeMorto(final, event.seat));
          else await this.layout(380);
          break;
        case 'tookMorto':
          this.showAnnouncement(`${this.name(event.seat)} pegou o morto!`, 1_300);
          this.incoming = {
            seat: event.seat,
            keys: Array.from({ length: final.handCounts[event.seat]! }, (_, card) =>
              mortoKey(final.mortos.length, card),
            ),
          };
          await this.pause(300);
          await this.layout(500);
          await this.pause(500);
          break;
        case 'mortoToStock':
          this.status.textContent = 'A pilha de compra acabou. Uma mão de reserva entra no lugar';
          this.mortoAsStock = true;
          await this.layout(500);
          this.mortoAsStock = false;
          await this.pause(700);
          break;
        case 'roundEnded': {
          const { winner } = event.result;
          this.drawTable();
          await this.layout();
          if (winner === null) await this.announce('As cartas acabaram', 1_800);
          else {
            this.inspector.close();
            this.menu.dialog.close();
            await this.announceCentered(this.wentOut(winner, event.result.atOnce));
          }
          break;
        }
      }
    }
    this.source = null;
    this.incoming = null;
  }

  private wentOut(winner: Seat, atOnce: boolean): string {
    return `${this.name(winner)} bateu${atOnce ? ' de vez' : ''}!`;
  }

  private async announce(text: string, ms: number): Promise<void> {
    this.status.textContent = text;
    await this.pause(ms);
  }

  private announceFino(seat: Seat): Promise<void> {
    return this.announceCentered(`${this.name(seat)} está de fino!`);
  }

  private async announceCentered(text: string): Promise<void> {
    if (this.closed) return;
    this.status.textContent = '';
    this.showAnnouncement(text, 1_800);
    await this.pause(1_800);
  }

  /** No começo da rodada, cada dupla emburricada é avisada para todos. */
  private async announceBuried(): Promise<void> {
    const { buried, opening, handCounts } = this.view;
    this.drawTable();
    for (const team of this.teams) {
      if (!buried[team] || this.closed) continue;
      // Com um aparelho só, a mesa é de todos: vale o nome.
      const own = this.port.seat !== null && team === this.team;
      const alone = handCounts.length !== 4;
      const who = own ? (alone ? 'Você está emburricado' : 'Vocês estão emburricados') :
        `${this.teamName(team)} ${alone ? 'está emburricado' : 'estão emburricados'}`;
      await this.announce(`${who}: para baixar, ${opening[team]} pontos em jogos`, 2_600);
    }
  }

  /** Mostra um momento anterior ao resultado da ação e volta para ele. */
  private async stage(final: BuracoView, patch: Partial<BuracoView>): Promise<void> {
    this.view = { ...final, ...patch };
    await this.layout(420);
    this.view = final;
  }

  private withCount({ handCounts }: BuracoView, seat: Seat, count: number): number[] {
    return handCounts.map((other, i) => (i === seat ? count : other));
  }

  /** Um descarte acabou de ir para o lixo; antes dele, a carta ainda estava na mão. */
  private beforeDiscard(final: BuracoView, seat: Seat): Partial<BuracoView> {
    return {
      handCounts: this.withCount(final, seat, final.handCounts[seat]! + 1),
      pile: final.pile.slice(0, -1),
      pileCount: final.pileCount - 1,
      ...(seat === final.seat && { hand: [...final.hand, final.pile.at(-1)!] }),
    };
  }

  private beforeMorto(final: BuracoView, seat: Seat): Partial<BuracoView> {
    return {
      handCounts: this.withCount(final, seat, 0),
      mortos: [...final.mortos, final.handCounts[seat]!],
      ...(seat === final.seat && { hand: [] }),
    };
  }

  private async startRound(): Promise<void> {
    const { view } = this;
    this.dialog.close();
    this.inspector.close();
    this.drawTable();
    this.status.textContent = `${this.name(view.dealer)} embaralha as cartas`;
    const total = [...view.handCounts, ...view.mortos].reduce((sum, count) => sum + count, 0);
    await this.shuffleDeck(total + STOCK_SHOWN);
    if (this.closed) return;
    this.status.textContent = `${this.name(view.dealer)} dá as cartas`;
    await this.dealCards(dealOrder(view.handCounts, view.dealer, view.direction, view.packet));
  }

  protected deckOrigins(): string[] {
    return this.lastKeys;
  }

  protected override deckGathered(): void {
    this.lastKeys = [];
    this.tags.replaceChildren();
    this.meldLayer.replaceChildren();
    this.drawZones();
  }

  // ---- Jogadas ----

  protected override get sortable(): boolean {
    return true;
  }

  private get canSeparateMelds(): boolean {
    return !this.concealed && this.waitingFor(this.view) !== null;
  }

  private get separatedMelds(): readonly LaidMeld[] {
    return this.canSeparateMelds ? this.separatedBySeat.get(this.view.seat) ?? [] : [];
  }

  protected override ownHand(): Card[] {
    const hand = super.ownHand();
    const groups = this.separatedMelds;
    if (groups.length === 0) return hand;
    const separated = new Set(groups.flatMap(({ cards }) => cards));
    return hand.filter((card) => !separated.has(card));
  }

  protected override get ownHandSize(): number {
    return super.ownHandSize - this.separatedMelds.reduce((sum, { cards }) => sum + cards.length, 0);
  }

  private reconcileSeparatedMelds(): void {
    const { round, seat, hand } = this.view;
    if (this.separatedRound !== round || this.waitingFor(this.view) === null) {
      this.separatedRound = round;
      this.separatedBySeat.clear();
      this.selectedSeparated = null;
      return;
    }
    const groups = this.separatedBySeat.get(seat);
    if (groups) this.separatedBySeat.set(seat, groups.filter(({ cards }) => cards.every((card) => hand.includes(card))));
    if (this.selectedSeparated && !this.separatedMelds.includes(this.selectedSeparated)) this.selectedSeparated = null;
  }

  private separateMeld(meld: LaidMeld): void {
    if (this.busy || this.awaiting || !this.canSeparateMelds) return;
    this.separatedBySeat.set(this.view.seat, [...this.separatedMelds, meld]);
    this.picked = [];
    this.selectedSeparated = null;
    this.refresh();
  }

  private drawCountingShelf(): void {
    const groups = this.separatedMelds;
    this.countingShelf.hidden = groups.length === 0;
    if (this.countingShelf.hidden) {
      this.countingShelf.replaceChildren();
      return;
    }
    const seat = this.view.seat;
    const onTable = this.attempt;
    const showPoints = this.countingHelp && this.view.buried[this.team];
    const canLayDown = this.myTurn && this.view.phase === 'play';
    this.countingShelf.replaceChildren(
      ...(showPoints ? [h('span', { className: 'counted-summary' },
        `${meldPoints(groups)} pontos separados${onTable === null ? '' : ` · ${onTable} na mesa`} · ${this.view.opening[this.team]} para abrir`,
      )] : []),
      h('div', { className: 'counted-row' }, ...groups.map((meld) => {
        const points = showPoints ? meldPoints([meld]) : null;
        const name = meldName(meld);
        const lay = this.button('Baixar', () => {
          if (this.view.seat !== seat || !this.myTurn || this.view.phase !== 'play' || !this.separatedMelds.includes(meld)) return;
          // O jogo sai da faixa quando a atualização confirma que as cartas foram baixadas.
          this.send({ type: 'meld', cards: meld.cards });
        });
        lay.disabled = !canLayDown;
        lay.ariaLabel = `Baixar ${name}`;
        const restore = this.button(points === null ? 'Voltar' : `${points} pts · Voltar`, () => {
          if (this.busy || this.awaiting || this.view.seat !== seat || !this.canSeparateMelds) return;
          this.separatedBySeat.set(seat, this.separatedMelds.filter((group) => group !== meld));
          if (this.selectedSeparated === meld) this.selectedSeparated = null;
          this.refresh();
          this.countingShelf.querySelector('button')?.focus();
        }, 'secondary');
        restore.ariaLabel = `Devolver ${name} à mão${points === null ? '' : `, ${points} pontos`}`;
        const selected = this.selectedSeparated === meld;
        const select = h('button', {
          type: 'button', className: 'counted-select',
          ariaLabel: `Selecionar ${name} para encaixar`, ariaPressed: String(selected),
          onclick: () => {
            if (this.busy || this.awaiting || this.view.seat !== seat || !this.separatedMelds.includes(meld)) return;
            this.selectedSeparated = this.selectedSeparated === meld ? null : meld;
            this.selectedTableMeld = null;
            this.picked = [];
            this.refresh();
            this.countingShelf.querySelectorAll<HTMLButtonElement>('.counted-select')[groups.indexOf(meld)]?.focus();
          },
        }, h('span', { className: 'faces' }, ...meld.cards.map((card) => this.previewFace(card, 'span'))));
        return h('div', { className: 'counted-group' },
          select,
          h('div', { className: 'counted-actions' }, lay, restore),
        );
      })),
    );
  }

  protected override outsideHand(geometry: Geometry, at: Point): boolean {
    return this.railWidth > 0 ? at.x < geometry.width - this.railWidth : super.outsideHand(geometry, at);
  }

  /** Encerrar uma tentativa de sair exige um clique explícito na ação com aviso. */
  protected override dropArea(): Rect | null {
    if (!this.myTurn || this.view.phase !== 'play' || this.attempt !== null || this.picked.length > 1) return null;
    const { x, y, width, height } = this.piles!.pileRect;
    if (!this.stand) return { x, y, width, height };
    // Na mesa inclinada, o retângulo da tela que contém o lixo.
    const { camera, clip } = this.stand;
    const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]] as const;
    const seen = corners.map(([left, top]) => camera.project(this.onTable({ x: left, y: top })));
    const [xs, ys] = [seen.map((point) => point.x), seen.map((point) => point.y)];
    const left = Math.max(Math.min(...xs), clip.x);
    const top = Math.max(Math.min(...ys), clip.y);
    const right = Math.min(Math.max(...xs), clip.x + clip.width);
    const bottom = Math.min(Math.max(...ys), clip.y + clip.height);
    return left < right && top < bottom ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  }

  protected override drop(card: Card): void {
    this.send({ type: 'discard', card });
  }

  protected override dragGroup(card: Card): readonly Card[] {
    return this.picked.includes(card) ? [card, ...this.picked.filter((other) => other !== card)] : [];
  }

  protected override canDragToTable(card: Card): boolean {
    if (!this.myTurn || this.view.phase !== 'play') return false;
    const cards = this.dragOffer(card);
    const rules = meldRules(this.view);
    return layMeld(cards, rules) !== null ||
      this.view.melds[this.team]!.some((meld) => layMeld([...meld.cards, ...cards], rules) !== null);
  }

  private dragOffer(card: Card): Card[] {
    return this.picked.includes(card) ? this.picked : [card];
  }

  private atElement(element: HTMLElement, at: Point): Rect | null {
    const { left, top } = this.board.getBoundingClientRect();
    const bounds = element.getBoundingClientRect();
    const point = { x: at.x + left, y: at.y + top };
    if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) return null;
    const clip = this.stand?.clip;
    if (clip && (at.x < clip.x || at.x > clip.x + clip.width || at.y < clip.y || at.y > clip.y + clip.height)) return null;
    return { x: bounds.left - left, y: bounds.top - top, width: bounds.width, height: bounds.height };
  }

  private meldDrop(at: Point): { area: Rect; index: number } | null {
    for (const button of this.meldButtons.slice(0, this.meldsShown)) {
      const area = this.atElement(button, at);
      if (area && button.dataset.ownMeld !== undefined) return { area, index: Number(button.dataset.ownMeld) };
    }
    return null;
  }

  protected override tableDrop(card: Card, at: Point): HandDrop | null {
    if (!this.myTurn || this.view.phase !== 'play' || this.busy || this.concealed || this.awaiting) return null;
    const cards = this.dragOffer(card);
    const rules = meldRules(this.view);
    const target = this.meldDrop(at);
    if (target) return layMeld([...this.view.melds[this.team]![target.index]!.cards, ...cards], rules)
      ? { area: target.area, label: 'Solte para encaixar', run: () => this.send({ type: 'meld', cards, meld: target.index }) }
      : null;
    const area = this.atElement(this.zones[0].element, at);
    return area && layMeld(cards, rules)
      ? { area, label: 'Solte para baixar', run: () => this.send({ type: 'meld', cards }) }
      : null;
  }

  protected override dragSource(id: string, at: Point): void {
    if (!this.myTurn || this.view.phase !== 'draw' || !this.piles) return;
    const card = id === PILE_TAP && this.view.canTakePile ? this.view.pile.at(-1) : undefined;
    if (!card && (id !== STOCK_TAP || this.view.stockCount === 0)) return;
    this.showSourceDrag(id, at, this.piles.scale, card);
  }

  private showSourceDrag(id: string, at: Point, scale: number, card?: Card, meld?: number): void {
    if (this.pileDrag?.id !== id) {
      this.pileGhost.replaceChildren(card ? createFront(card) : h('span', { className: 'side' },
        h('img', { src: backUrl(), alt: '', draggable: false })));
      const width = this.scene.element.style.getPropertyValue('--card-w');
      this.pileGhost.style.setProperty('--card-w', width);
    }
    this.pileDrag = { id, at, ...(meld !== undefined && { meld }) };
    this.pileGhost.hidden = false;
    this.pileGhost.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -65%) scale(${scale})`;
  }

  private clearPileDrag(): void {
    this.pileDrag = null;
    this.pileGhost.hidden = true;
  }

  protected override releaseSource(dropped: boolean, geometry: Geometry): void {
    const drag = this.pileDrag;
    this.clearPileDrag();
    if (!dropped || !drag || this.busy || this.awaiting || this.concealed || !this.myTurn) return;
    if (drag.meld !== undefined) {
      if (!this.outsideHand(geometry, drag.at)) this.liftMeld(drag.meld);
      return;
    }
    if (this.view.phase !== 'draw') return;
    if (drag.id === PILE_TAP && this.view.closedPile) {
      const target = this.meldDrop(drag.at);
      if (target && this.accepts(target.index)) return this.layDown(target.index);
      if (this.atElement(this.zones[0].element, drag.at) && layMeld(this.offered, meldRules(this.view))) {
        return this.layDown();
      }
    }
    if (!this.outsideHand(geometry, drag.at)) this.tap(drag.id);
  }

  /** Alterna entre agrupar por naipe e por valor. */
  private organize(): void {
    const { hand, seat } = this.view;
    const suited = sortCards(hand, RANKS);
    const value = (card: Card) => (isJoker(card) ? -1 : RANKS.indexOf(rankOf(card)));
    this.orders.set(seat, this.byRank ? suited.sort((a, b) => value(a) - value(b)) : suited);
    this.byRank = !this.byRank;
    void this.layout();
  }

  /** As cartas da jogada: as escolhidas e, para pegar o lixo fechado, a de cima dele. */
  private get offered(): Card[] {
    const { phase, closedPile, pile } = this.view;
    if (phase === 'play') return this.selectedSeparated?.cards ?? this.picked;
    const top = pile.at(-1);
    return phase === 'draw' && closedPile && top ? [top, ...this.picked] : [];
  }

  private drawPreview(): void {
    const visible = this.showPreview && !this.busy && !this.concealed && this.waitingFor(this.view) !== null
      && this.view.phase !== 'chooseDraw' && this.picked.length > 1;
    this.preview.hidden = !visible;
    if (!visible) return;
    const { phase, closedPile, canTakePile } = this.view;
    const cards = this.myTurn && phase === 'draw' && closedPile && canTakePile ? this.offered : this.picked;
    const meld = layMeld(cards, meldRules(this.view));
    this.previewCards.replaceChildren(...(meld?.cards ?? cards).map((card) =>
      this.previewFace(card),
    ));
  }

  private previewFace(card: Card, tag: 'figure' | 'span' = 'figure'): HTMLElement {
    return h(tag, { className: isWild(card) ? 'wild' : '' },
      h('span', { className: 'face', role: 'img', ariaLabel: cardName(card) }, createFront(card)),
    );
  }

  private accepts(meld: number): boolean {
    const { offered } = this;
    if (!this.myTurn || offered.length === 0) return false;
    if (this.view.phase === 'draw' && !this.view.canTakePile) return false;
    const { cards } = this.view.melds[this.team]![meld]!;
    return layMeld([...cards, ...offered], meldRules(this.view)) !== null;
  }

  private layDown(meld?: number): void {
    const cards = this.view.phase === 'play' ? this.offered : this.picked;
    const type = this.view.phase === 'draw' ? 'take' : 'meld';
    this.send({ type, cards, ...(meld !== undefined && { meld }) });
  }

  protected tap(id: string): void {
    if (this.busy || this.awaiting || this.concealed || this.waitingFor(this.view) === null) return;
    if (this.view.phase === 'chooseDraw' && this.myTurn) return;
    const { closedPile } = this.view;
    if (id === STOCK_TAP) return this.send({ type: 'draw' });
    if (id === PILE_TAP) {
      const discard = this.pileDiscard;
      if (discard) return this.drop(discard);
      if (!this.myTurn || this.view.phase !== 'draw' || !this.view.canTakePile) return;
      if (!closedPile) return this.send({ type: 'take' });
      if (layMeld(this.offered, meldRules(this.view))) return this.layDown();
      this.status.textContent = 'Escolha cartas que combinem com a de cima';
      return;
    }
    const card = id as Card;
    if (!this.ownHand().includes(card)) return;
    this.selectedSeparated = null;
    this.selectedTableMeld = null;
    this.picked = this.picked.includes(card)
      ? this.picked.filter((other) => other !== card)
      : [...this.picked, card];
    this.refresh();
  }

  private get pileDiscard(): Card | null {
    return this.myTurn && this.view.phase === 'play' && this.picked.length === 1
      ? this.picked[0]!
      : null;
  }

  /** O toque encaixa as cartas escolhidas, seleciona um jogo da tentativa ou abre o inspetor. */
  private tapMeld(team: Team, meld: number): void {
    if (this.takes(team, meld)) {
      if (!this.awaiting) this.layDown(meld);
    } else if (team === this.team && this.canLiftAttempt) {
      this.selectedTableMeld = this.selectedTableMeld === meld ? null : meld;
      void this.layout(0);
      if (!this.meldActions.hidden) this.liftButton.focus({ preventScroll: true });
    } else {
      this.selectedTableMeld = null;
      this.meldActions.hidden = true;
      this.inspector.open({ team, meld });
    }
  }

  /** Um toque neste jogo faz uma jogada. */
  private takes(team: Team, meld: number): boolean {
    return team === this.team && !this.busy && !this.concealed && this.accepts(meld);
  }

  /** Mostra os encaixes das escolhidas ou, antes da seleção, das recém-obtidas. */
  private fits(team: Team, meld: number): boolean | null {
    if (this.selectedSeparated) {
      return team === this.team && !this.busy && !this.concealed
        ? layMeld([...this.view.melds[team]![meld]!.cards, ...this.selectedSeparated.cards], meldRules(this.view)) !== null
        : null;
    }
    if (!this.focusing || this.concealed || this.busy || this.waitingFor(this.view) === null || this.view.phase === 'chooseDraw') return null;
    const { cards } = this.view.melds[team]![meld]!;
    const rules = meldRules(this.view);
    if (this.picked.length === 0) {
      if (team !== this.team || !this.myTurn) return null;
      return this.received.some((card) => layMeld([...cards, card], rules)) ? true : null;
    }
    const offered = this.myTurn && team === this.team ? this.offered : [];
    const chosen = offered.length > 0 ? offered : this.picked;
    return layMeld([...cards, ...chosen], rules) !== null;
  }

  private get outside(): boolean {
    return this.rotatable || this.tableView === 'fixed';
  }

  private get overhead(): boolean {
    return this.tableView === 'overhead';
  }

  protected override get arenaPromptHeight(): number {
    return this.actionsBelow ? 8 + ACTIONS_INSET : super.arenaPromptHeight;
  }

  private get rotatable(): boolean {
    return this.tableView === 'outside';
  }

  protected override get resizeForPrompt(): boolean {
    return true;
  }

  protected override get canShowOtherHands(): boolean {
    return true;
  }

  protected override tableViewChanged(previous: TableView): number {
    this.clearPileDrag();
    this.placeTurnStatus();
    if (!this.outside && previous !== 'outside' && previous !== 'fixed') return 0;
    cancelAnimationFrame(this.spin);
    clearTimeout(this.moving);
    this.cameraPointers.clear();
    this.turning = false;
    this.board.classList.remove('moving', 'turning');
    this.angle = { yaw: 0, tilt: TILT.start };
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.facing = 0;
    if (!this.outside || reducedMotion.matches) return 0;
    this.board.classList.add('moving');
    this.moving = setTimeout(() => this.board.classList.remove('moving'), 550);
    return 500;
  }

  // ---- Terceira pessoa ----

  private cameraButton(label: string, icon: string, onclick: () => void): HTMLButtonElement {
    return h('button', { className: 'exit', type: 'button', ariaLabel: label, title: label, innerHTML: icon, onclick });
  }

  private boardPoint(event: MouseEvent): Point {
    const { left, top } = this.board.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  /** Um dedo gira e inclina; dois aproximam e deslocam. A mão tem o próprio arraste. */
  private listenTurns(): void {
    const { signal } = this.cameraEvents;
    const pointers = this.cameraPointers;
    let start: (Point & typeof this.angle) | null = null;
    let pinching = false;
    this.board.addEventListener('pointerdown', (event) => {
      const target = event.target as Element;
      if (!this.rotatable || event.button !== 0 || pointers.size >= 2) return;
      if (!(target === this.board || this.cameraFrame.contains(target))) return;
      if (target.closest('[data-tap], .meld, .see-pile, .pile-discard')) return;
      const point = this.boardPoint(event);
      if (pointers.size === 0) {
        cancelAnimationFrame(this.spin);
        this.turning = false;
        pinching = false;
        start = { ...point, ...this.angle };
      }
      pointers.set(event.pointerId, point);
      if (pointers.size === 2) {
        pinching = true;
        this.turning = true;
        this.board.classList.add('turning');
        this.board.classList.remove('moving');
      }
    }, { signal });
    window.addEventListener('pointermove', (event) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const point = this.boardPoint(event);
      pointers.set(event.pointerId, point);
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== event.pointerId)![1];
        const distance = Math.hypot(before.x - other.x, before.y - other.y);
        const nextDistance = Math.hypot(point.x - other.x, point.y - other.y);
        this.zoomAt(
          this.zoom * (nextDistance / Math.max(distance, 1)),
          { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 },
          { x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 },
        );
      } else if (start && !pinching) {
        const [dx, dy] = [point.x - start.x, point.y - start.y];
        this.turning ||= Math.hypot(dx, dy) > TURN_START;
        if (this.turning) this.look(start.yaw - dx * YAW_SPEED, start.tilt - dy * TILT_SPEED);
      }
    }, { signal });
    const end = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
      // O clique deste gesto ainda vem depois.
      setTimeout(() => {
        if (pointers.size > 0) return;
        this.turning = false;
        this.board.classList.remove('turning');
      });
    };
    window.addEventListener('pointerup', end, { signal });
    window.addEventListener('pointercancel', end, { signal });
    this.cameraFrame.addEventListener('wheel', (event) => {
      if (!this.rotatable || event.deltaY === 0 || (this.actionsBelow && !event.ctrlKey)) return;
      event.preventDefault();
      cancelAnimationFrame(this.spin);
      this.board.classList.remove('turning', 'moving');
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      this.zoomAt(this.zoom * Math.exp(-Math.max(-80, Math.min(delta, 80)) * 0.008), this.boardPoint(event));
    }, { passive: false, signal });
    this.board.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (this.turning && (target === this.board || this.cameraFrame.contains(target))) event.stopPropagation();
    }, { capture: true, signal });
  }

  private zoomAt(value: number, from?: Point, to = from): void {
    if (!this.rotatable || !this.stand) return;
    const zoom = Math.min(Math.max(1, value), MAX_ZOOM);
    const { x, y, width, height } = this.stand.area;
    const center = { x: x + width / 2, y: y + height / 2 };
    const anchor = from ?? center;
    const next = to ?? anchor;
    const ratio = zoom / this.zoom;
    this.pan = {
      x: next.x - center.x - (anchor.x - center.x - this.pan.x) * ratio,
      y: next.y - center.y - (anchor.y - center.y - this.pan.y) * ratio,
    };
    this.zoom = zoom;
    this.aim();
  }

  /** Gira até o próximo lado da mesa. */
  private turnTo(quarters: number): void {
    const { yaw, tilt } = this.angle;
    this.moveCamera((Math.round(yaw / 90) + quarters) * 90, tilt);
  }

  private restoreCamera(): void {
    this.zoomAt(1);
    // Remove as voltas completas para o retorno seguir pelo caminho mais curto.
    const turns = Math.round(this.angle.yaw / 360);
    this.angle = { ...this.angle, yaw: this.angle.yaw - turns * 360 };
    this.facing -= turns * 4;
    this.moveCamera(0, TILT.start);
  }

  private moveCamera(yaw: number, tilt: number): void {
    cancelAnimationFrame(this.spin);
    const from = this.angle;
    if (reducedMotion.matches || (from.yaw === yaw && from.tilt === tilt)) {
      this.look(yaw, tilt);
      this.board.classList.remove('turning');
      return;
    }
    const began = performance.now();
    const step = (now: number) => {
      if (this.closed || !this.rotatable) return;
      const part = Math.min(Math.max((now - began) / 500, 0), 1);
      const ease = 1 - (1 - part) ** 3;
      this.look(from.yaw + (yaw - from.yaw) * ease, from.tilt + (tilt - from.tilt) * ease);
      if (part < 1) this.spin = requestAnimationFrame(step);
      else this.board.classList.remove('turning');
    };
    this.spin = requestAnimationFrame(step);
  }

  private look(yaw: number, tilt: number): void {
    if (!this.stand || !this.rotatable) return;
    this.angle = { yaw, tilt: Math.min(Math.max(tilt, TILT.min), TILT.max) };
    this.board.classList.add('turning');
    this.board.classList.remove('moving');
    if (Math.abs(yaw - this.facing * 90) > FACE_AT) {
      this.facing = Math.round(yaw / 90);
      void this.layout(300);
    } else this.aim();
  }

  /** Põe a mesa no ângulo atual. */
  private aim(): void {
    const { stand } = this;
    const { style } = this.world;
    if (stand) {
      stand.camera = cameraOver(stand.area, stand.plan, this.angle, this.zoom, this.pan);
      this.pan = stand.camera.pan;
      style.transformOrigin = stand.camera.origin;
      this.slabs.forEach((slab, i) => {
        // A origem conta a partir do canto da própria fatia.
        slab.style.transformOrigin = '50% 50%';
        slab.style.transform = stand.camera.transform(SLABS[i]!);
      });
    }
    style.transform = stand ? stand.camera.transform() : 'none';
    for (const layer of [this.under, this.over]) {
      layer.style.transform = stand ? `rotate(${-90 * this.facing}deg)` : 'none';
      if (stand) layer.style.transformOrigin = stand.camera.origin;
    }
    this.positionMeldActions();
  }

  /** De uma posição vista de frente para o lugar dela no tampo. */
  private onTable(point: Point): Point {
    return this.stand ? turnPoint(point, this.stand.plan, -this.facing) : point;
  }

  // ---- Textos e controles ----

  private teamName(team: Team): string {
    return this.view.handCounts.length === 4 ? `${this.name(team)} e ${this.name(team + 2)}` : this.name(team);
  }

  protected override plateText(seat: Seat): string {
    // O aviso vem antes: em tela estreita, é o nome que pode ser cortado.
    return this.isFino(seat) ? `Fino · ${this.name(seat)}` : this.name(seat);
  }

  protected override plateNote(seat: Seat): string | null {
    return this.arena && this.isFino(seat) ? 'De fino' : null;
  }

  protected override arenaTeam(seat: Seat): number {
    return this.teamAt(seat);
  }

  protected override drawTable(): void {
    super.drawTable();
    const turn = this.waitingFor(this.view);
    this.board.classList.toggle('own-turn', turn === this.view.seat);
    for (let seat = 0; seat < this.view.handCounts.length; seat++) {
      const side = this.sideOf(seat);
      if (side === 0) continue;
      const plate = this.plates[side - 1]!;
      const { classList } = plate;
      this.view.melds.forEach((_, team) => classList.toggle(`team-${team}`, team === this.teamAt(seat)));
      classList.toggle('fino', this.isFino(seat));
      classList.toggle('active', seat === turn);
      plate.ariaCurrent = seat === turn ? 'true' : null;
    }
  }

  /** De quem é cada parte da mesa e de quem é a vez. */
  private drawZones(): void {
    const { table } = this;
    if (!table) return;
    const pair = this.view.handCounts.length === 4;
    const turn = this.waitingFor(this.view);
    [table.ours, table.opponents].forEach(({ sides }, i) => {
      const { element, title, empty } = this.zones[i]!;
      const team = i === 0 ? this.team : 1 - this.team;
      const label = i === 0 ? (pair ? 'Sua dupla' : 'Você') : pair ? 'Adversários' : 'Adversário';
      const state = this.mark(team);
      element.className = `zone team-${team}`;
      element.classList.toggle('active', turn !== null && sides.includes(this.sideOf(turn)));
      const score = `${label} · ${points(this.view.score[team]!)} pts`;
      element.ariaLabel = state ? `${score} · ${state}` : score;
      title.textContent = element.ariaLabel;
      title.title = element.ariaLabel;
      empty.hidden = this.view.melds[team]!.length > 0 || this.deck !== null || this.outside;
    });
  }

  protected override isFino(seat: Seat): boolean {
    return this.view.handCounts[seat] === 1 && this.waitingFor(this.view) !== null;
  }

  private mark(team: Team): string {
    const { buried, tookMorto } = this.view;
    if (buried[team]) return 'emburricado';
    return tookMorto[team] ? 'com morto' : '';
  }

  /** Pontos na mesa na tentativa de sair do emburricado; null se não há uma em andamento. */
  private get attempt(): number | null {
    const melds = this.view.melds[this.team]!;
    return this.view.buried[this.team] && melds.length > 0 ? meldPoints(melds) : null;
  }

  private get canLiftAttempt(): boolean {
    return this.myTurn && this.view.phase === 'play' && !this.concealed && !this.busy && !this.awaiting && this.attempt !== null;
  }

  private liftLabel(meld: number): string {
    return this.view.liftRestoresPile === meld ? 'Levantar tudo e devolver o descarte' : 'Levantar este jogo';
  }

  private liftMeld(meld: number): void {
    if (!this.canLiftAttempt || !this.view.melds[this.team]?.[meld]) return;
    this.inspector.close();
    this.send({ type: 'pickUp', meld });
  }

  private positionMeldActions(): void {
    const { selectedTableMeld, selectedMeldAnchor: anchor, meldActions } = this;
    if (selectedTableMeld === null || !anchor || !this.canLiftAttempt) {
      meldActions.hidden = true;
      return;
    }
    const board = this.board.getBoundingClientRect();
    const target = anchor.getBoundingClientRect();
    const clip = this.stand?.clip ?? { x: 0, y: 0, width: board.width, height: board.height };
    const left = Math.max(target.left - board.left, clip.x);
    const right = Math.min(target.right - board.left, clip.x + clip.width);
    const top = Math.max(target.top - board.top, clip.y);
    const bottom = Math.min(target.bottom - board.top, clip.y + clip.height);
    meldActions.hidden = right <= left || bottom <= top;
    if (meldActions.hidden) return;
    this.liftButton.textContent = this.liftLabel(selectedTableMeld);
    const { offsetWidth, offsetHeight } = meldActions;
    const x = (left + right - offsetWidth) / 2;
    const y = bottom + offsetHeight + 8 <= clip.y + clip.height ? bottom + 4 : top - offsetHeight - 4;
    meldActions.style.left = `${Math.max(4, Math.min(x, board.width - offsetWidth - 4))}px`;
    meldActions.style.top = `${Math.max(4, y)}px`;
  }

  protected drawScore(): void {
    const { view } = this;
    this.roundCounter.textContent = `Rodada ${view.round}`;
    this.info.textContent = `Rodada ${view.round}, até ${view.target} pontos`;
  }

  protected drawPrompt(): void {
    if (this.waitingFor(this.view) === null) return this.showResult();
    this.reviewingRound = false;
    this.dialog.close();
    const { phase, turn, asked, seat, canAsk } = this.view;
    if (this.concealed) {
      this.status.textContent =
        asked === 'waiting'
          ? `${this.name(partnerOf(turn))}, ${this.name(turn)} pergunta: posso bater?`
          : `Vez de ${this.name(turn)}`;
      this.controls.append(this.revealButton());
      return;
    }
    if (asked === 'waiting') this.showQuestion();
    else if (!this.myTurn) {
      const doing = phase === 'draw' ? 'comprar' : phase === 'chooseDraw' ? 'decidir se fica com a carta' : 'jogar';
      this.status.textContent = `Esperando ${this.name(turn)} ${doing}`;
    } else if (phase === 'chooseDraw') {
      this.showOpeningDraw();
      return;
    } else if (phase === 'draw') this.showDraw();
    else this.showPlay();
    if (this.canSeparateMelds && this.picked.length >= 3) {
      const meld = layMeld(this.picked, meldRules(this.view));
      if (meld) this.controls.append(this.button('Separar batida', () => this.separateMeld(meld), 'secondary count-meld'));
    }
    if (this.picked.length === 0) {
      if (canAsk && turn === seat) this.controls.append(this.askButton());
      this.controls.append(this.button('Organizar', () => this.organize(), 'secondary'));
    } else if (this.picked.length > 1) {
      this.controls.append(
        this.button('Limpar', () => {
          this.picked = [];
          this.refresh();
        }, 'secondary'),
      );
    }
  }

  private askButton(): HTMLButtonElement {
    const button = this.button('', () => this.send({ type: 'ask' }), 'secondary');
    button.ariaLabel = 'Perguntar ao parceiro: posso bater?';
    // Em telas apertadas, só a forma curta cabe ao lado dos outros botões (ver style.css).
    button.append(h('span', { className: 'long' }, 'Posso bater?'), h('span', { className: 'short' }, 'Bater?'));
    return button;
  }

  private showQuestion(): void {
    const { turn, seat } = this.view;
    const partner = partnerOf(turn);
    if (seat === partner) {
      this.status.textContent = `${this.name(turn)} pergunta: posso bater?`;
      this.controls.append(
        this.button('Sim', () => this.send({ type: 'answer', yes: true })),
        this.button('Não', () => this.send({ type: 'answer', yes: false }), 'secondary'),
      );
    } else {
      this.status.textContent =
        seat === turn
          ? `Esperando ${this.name(partner)} responder se você pode bater`
          : `${this.name(turn)} perguntou a ${this.name(partner)} se pode bater`;
    }
  }

  private get someMeldAccepts(): boolean {
    return this.view.melds[this.team]!.some((_, index) => this.accepts(index));
  }

  private showOpeningDraw(): void {
    const { openingDraw } = this.view;
    this.status.textContent = openingDraw ? `Ficar com ${cardText(openingDraw)}?` : 'Ficar com a primeira carta?';
    this.controls.append(
      this.button('Ficar', () => this.send({ type: 'keepDraw' })),
      this.button('Puxar outra', () => this.send({ type: 'redraw' }), 'secondary'),
    );
  }

  private showDraw(): void {
    const { canTakePile, closedPile, pile, seat } = this.view;
    const you = this.isFino(seat) ? 'Você tem uma carta' : 'Sua vez';
    this.controls.append(this.button('Comprar', () => this.send({ type: 'draw' })));
    if (!canTakePile) {
      this.status.textContent = `${you}: compre uma carta`;
    } else if (!closedPile) {
      this.status.textContent = `${you}: compre ou pegue os descartes`;
      this.controls.append(this.button('Descarte', () => this.send({ type: 'take' })));
    } else {
      const top = cardText(pile.at(-1)!);
      const forms = layMeld(this.offered, meldRules(this.view)) !== null;
      if (forms) this.controls.append(this.button('Pegar descartes', () => this.layDown()));
      this.status.textContent = forms
        ? `Baixar um jogo com ${top} e pegar os descartes?`
        : this.someMeldAccepts
          ? `Compre ou use ${top} em ${this.focusing ? 'um jogo marcado' : 'um jogo compatível'} para pegar os descartes`
          : `Compre ou selecione cartas para usar com ${top}`;
    }
  }

  private showPlay(): void {
    const { picked, attempt } = this;
    const { buried, opening, nextOpening, asked } = this.view;
    const forms = layMeld(picked, meldRules(this.view)) !== null;
    const accepted = this.someMeldAccepts;
    const suggested = picked.length === 0 && this.view.melds[this.team]!.some((_, index) => this.fits(this.team, index));
    if (forms) this.controls.append(this.button('Baixar jogo', () => this.layDown()));
    const [only] = picked;
    if (this.canLiftAttempt) this.controls.append(this.button('Levantar tudo', () => this.send({ type: 'pickUp' }), 'secondary'));
    if (attempt !== null) {
      if (picked.length === 1) {
        this.controls.append(
          this.button('Encerrar sem sair', () => this.send({ type: 'discard', card: only! }), 'secondary'),
        );
      }
    } else if (picked.length === 1) {
      this.controls.append(this.button('Descartar', () => this.send({ type: 'discard', card: only! })));
    }
    this.status.textContent =
      this.selectedSeparated
        ? accepted ? 'Toque no jogo marcado para encaixar a batida' : 'A batida selecionada não encaixa nos seus jogos'
      : picked.length === 0
        ? attempt !== null
          ? `Saída: ${attempt} de ${opening[this.team]} pontos. Baixe mais ou levante as cartas`
          : buried[this.team]
            ? `Emburricado: baixe ${opening[this.team]} pontos em jogos, ou descarte`
            : asked === 'no'
              ? 'Sem bater nesta vez: baixe jogos ou descarte'
              : suggested
                ? 'Selecione uma carta pontilhada para ver seu encaixe'
                : 'Selecione cartas para baixar ou arraste uma para descartar'
        : accepted
          ? 'Arraste as cartas para um jogo compatível ou toque nele'
          : forms
            ? 'Arraste as cartas para a sua área ou use Baixar jogo'
            : picked.length === 1
              ? attempt === null
                ? `Descartar ${cardText(only!)}?`
                : `Se descartar ${cardText(only!)} sem sair, a saída sobe para ${nextOpening}`
              : 'Ainda não formam um jogo';
  }

  private showResult(): void {
    const { last, score, winner } = this.view;
    if (!last || this.dialog.open) return;
    const over = winner !== null;
    const title = over
      ? `${this.teamName(winner)} ${this.view.handCounts.length === 4 ? 'venceram' : 'venceu'}!`
      : last.winner === null
        ? 'As cartas acabaram'
        : this.wentOut(last.winner, last.atOnce);
    if (this.reviewingRound) {
      this.status.textContent = title;
      this.controls.append(this.button('Ver resultado', () => {
        this.reviewingRound = false;
        this.refresh();
      }));
      return;
    }
    this.inspector.close();
    this.status.textContent = '';
    const row = (label: string, values: readonly number[]) =>
      h('tr', {}, h('th', { scope: 'row' }, label), ...values.map((value) => h('td', {}, points(value))));
    const part = (label: string, key: keyof TeamResult) =>
      row(label, last.teams.map((team) => team[key]));
    const rounding = last.teams.map(({ total, cards, canastas, goingOut, hand, falls }) =>
      total - (cards + canastas + goingOut + hand + falls),
    );
    this.dialog.replaceChildren(
      h('h2', {}, title),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Pontos'), ...score.map((_, team) => h('th', {}, this.teamName(team))))),
        h(
          'tbody',
          {},
          part('Cartas na mesa', 'cards'),
          part('Canastras', 'canastas'),
          part('Batida', 'goingOut'),
          part('Cartas na mão', 'hand'),
          part('Quedas', 'falls'),
          ...(rounding.some((value) => value !== 0) ? [row('Arredondamento', rounding)] : []),
          part(`Rodada ${this.view.round}`, 'total'),
          row('Total', score),
        ),
      ),
      this.button(over ? this.port.finishLabel : 'Próxima rodada', () => {
        this.dialog.close();
        if (over) this.port.onFinish();
        else this.send({ type: 'nextRound' });
      }),
      this.button('Analisar mesa', () => {
        this.reviewingRound = true;
        this.dialog.close();
        this.refresh();
        this.controls.querySelector('button')?.focus();
      }, 'secondary'),
    );
    this.dialog.showModal();
  }

  // ---- Posições ----

  protected override layout(ms = MOVE_MS): Promise<void> {
    this.moveMs = ms;
    // Fora da tela não há medidas.
    if (this.board.clientWidth === 0) return Promise.resolve();
    if (!this.outside || this.deck) void this.held.render([], 0);
    return super.layout(ms);
  }

  protected override measure(): Geometry {
    const width = this.board.clientWidth;
    const viewportHeight = this.scrollView.clientHeight;
    const { view, outside } = this;
    const overhead = this.overhead;
    const lying = !overhead && (outside ? width >= 480 && width > viewportHeight : this.arena ? isArenaWide(width, viewportHeight) : isWide(width, viewportHeight));
    let height = viewportHeight;
    const low = height <= VERY_LOW;
    this.board.classList.toggle('overhead', overhead);
    if (!overhead) this.board.style.removeProperty('height');
    const arenaGeometry = this.arena ? super.measure() : null;
    const railWidth = (this.railWidth = outside && lying && height <= 600
      ? Math.round(Math.min(Math.max(width * 0.3, 188), 330))
      : 0);
    const { style, classList } = this.board;
    classList.toggle('outside', outside);
    classList.toggle('rotatable', this.rotatable);
    classList.toggle('outside-wide', railWidth > 0);
    classList.toggle('wide', lying);
    style.setProperty('--outside-rail', `${railWidth}px`);
    const handWidth = railWidth || width;
    const cardHeightRatio = railWidth ? 0.14 : lying && low ? 0.13 : 0.115;
    const preferredWidth = Math.min(handWidth * (railWidth ? 0.21 : 0.19), height * cardHeightRatio, 96);
    // Uma compra grande do lixo ainda precisa deixar espaço para os jogos e as pilhas.
    const handRoom = railWidth ? Math.min(height * 0.52, Math.max(height - this.prompt.offsetHeight - 102, 42)) : height * 0.4;
    const cardWidth = arenaGeometry?.cardWidth ?? this.fitHandWidth(handWidth, cardWidthAtSize(preferredWidth), handRoom);
    const cardHeight = cardWidth * 1.4;
    this.scene.setCardWidth(cardWidth);
    this.held.setCardWidth(cardWidth);
    const seats = view.handCounts.length;
    const actionsInset = this.actionsBelow ? ACTIONS_INSET : 0;
    const handBottom = (lying && low ? 6 : 12) + actionsInset;
    const handHeight = this.handHeight(handWidth, cardWidth) + handBottom;
    const prompt = this.actionsBelow
      ? (overhead ? 0 : 8)
      : Math.max(this.prompt.offsetHeight + 6, lying ? (low ? 44 : 58) : 88);
    // Ao abrir a mesa, tudo já aparece no lugar; só as mudanças seguintes são animadas.
    const first = this.table === null;
    const area = railWidth
      ? { x: 8, y: 54, width: width - railWidth - 16, height: Math.max(height - 68, 40) }
      : { x: 6, y: lying ? 6 : 68, width: width - 12, height: Math.max(height - handHeight - prompt - (lying ? 24 : 86), 40) };
    const clip = railWidth
      ? { x: 0, y: 50, width: width - railWidth, height: Math.max(height - 50, 0) }
      : { x: 0, y: lying ? 0 : 60, width, height: area.y + area.height + 12 - (lying ? 0 : 60) };
    const plan = tablePlan(area, this.tableView === 'fixed');
    this.stand = outside ? { area, clip, plan, camera: cameraOver(area, plan, this.angle) } : null;
    this.cameraFrame.style.clipPath = outside
      ? `inset(${clip.y}px ${width - clip.width}px ${Math.max(height - clip.y - clip.height, 0)}px 0)`
      : '';
    const sizes = (team: Team) => view.melds[team]!.map(({ cards }) => cards.length);
    const size = { width, height, cardWidth, handHeight, promptHeight: prompt };
    const content = { seats, ours: sizes(this.team), opponents: sizes(1 - this.team), style: this.meldStyle };
    const table = (this.table = arenaGeometry?.arena
      ? { ...arenaBuraco(arenaGeometry.arena, cardWidth, seats, lying), wide: lying, strip: 22, rim: null, pills: {}, hands: {}, pilesGap: 0 }
      : outside
      ? outsideLayout(plan, cardWidth, seats, this.facing)
      : overhead ? overheadLayout(size, content, this.canastaIndicator === 'label') : tableLayout(size, content));
    if (overhead) {
      const rim = table.rim!;
      height = Math.max(height, rim.y + rim.height + handHeight + prompt + OVERHEAD_HAND_GAP);
      this.board.style.height = `${height}px`;
    }
    this.piles = arenaGeometry
      ? arenaBuracoPiles(table.piles, cardWidth, view.pile.length, view.closedPile, view.mortos.some((count) => count > 0))
      : layPiles(table.piles, cardWidth, view.pile.length, view.mortoCount > 0, view.closedPile, table.pilesGap);

    classList.toggle('settled', !first);
    if (!arenaGeometry) style.setProperty('--hand-h', `${handHeight}px`);
    style.setProperty('--strip', `${table.strip}px`);
    this.aim();
    this.turnButtons.hidden = !this.rotatable;
    this.turnButtons.style.top = `${railWidth ? 4 : lying ? 58 : 68}px`;
    this.rim.hidden = table.rim === null;
    if (table.rim) this.position(this.rim, table.rim);
    if (outside) {
      for (const { style } of this.slabs) {
        Object.assign(style, { left: `${plan.x}px`, top: `${plan.y}px`, width: `${plan.width}px`, height: `${plan.height}px` });
      }
    }
    this.zones.forEach(({ element }, i) => {
      const field = i === 0 ? table.ours : table.opponents;
      element.hidden = false;
      this.position(element, field.rect);
      element.style.borderRadius = table.rim && !outside && !overhead ? this.corners(field.rect, table.rim) : '';
      element.style.setProperty('--zone-label-y', `${field.melds.y - field.rect.y - 19}px`);
    });
    this.plates.forEach((plate, i) => {
      const pill = table.pills[(i + 1) as Side];
      if (!pill) return;
      const player = this.view.handCounts.findIndex((_, seat) => this.sideOf(seat) === i + 1);
      if (player !== -1) plate.title = this.name(player);
      Object.assign(plate.style, {
        left: `${pill.x}px`,
        right: 'auto',
        top: `${pill.y}px`,
        maxWidth: `${pill.maxWidth}px`,
        paddingLeft: `${overhead ? 6 : this.showOtherHands ? 12 : pill.inset || 12}px`,
      });
    });
    const spot = (side: Side): Point => table.hands[side] ?? { x: width / 2, y: 0 };
    const { ours, piles } = table;
    if (arenaGeometry) arenaGeometry.sides[0].y -= actionsInset;
    return arenaGeometry ?? {
      width,
      height,
      cardWidth,
      cardHeight,
      center: outside
        ? { x: plan.x + plan.width / 2, y: plan.y + plan.height / 2 }
        : table.wide
        ? { x: ours.rect.x + ours.rect.width / 2, y: ours.melds.y + ours.melds.height / 2 }
        : { x: width / 2, y: piles.y + piles.height / 2 },
      sides: [{ x: railWidth ? width - railWidth / 2 : width / 2, y: height - cardHeight / 2 - handBottom }, spot(1), spot(2), spot(3)],
    };
  }

  /** As partes da mesa se encostam: só os cantos junto à borda são redondos. */
  private corners({ x, y, width, height }: Rect, rim: Rect): string {
    const near = (distance: number) => distance < 12;
    const left = near(x - rim.x);
    const right = near(rim.x + rim.width - x - width);
    const top = near(y - rim.y);
    const bottom = near(rim.y + rim.height - y - height);
    return [top && left, top && right, bottom && right, bottom && left].map((round) => (round ? '38px' : '0')).join(' ');
  }

  private position({ style }: HTMLElement, { x, y, width, height }: Rect): void {
    Object.assign(style, { translate: `${x}px ${y}px`, width: `${width}px`, height: `${height}px` });
  }

  /** A mão deste lugar na forma escolhida; as outras, no lugar de cada um na mesa. */
  protected override handPose(geometry: Geometry, seat: Seat, count: number): HandPose {
    const side = this.sideOf(seat);
    if (side === 0) return this.ownPose(this.railWidth ? { ...geometry, width: this.railWidth } : geometry, count);
    if (this.showOtherHands && !this.overhead) return this.orientedHand(geometry, side, count);
    return geometry.arena ? super.handPose(geometry, seat, count) : this.closedPose(geometry, side, count);
  }

  private playingSurface(arena?: Rect): Rect {
    const { rim, opponents, ours } = this.table!;
    return arena ?? rim ?? {
      x: ours.rect.x, y: opponents.rect.y, width: ours.rect.width,
      height: ours.rect.y + ours.rect.height - opponents.rect.y,
    };
  }

  private otherHandSpot(geometry: Geometry, side: Side): Point {
    if (this.outside || this.overhead) return this.table!.hands[side]!;
    const { x, y, width, height } = this.playingSurface(geometry.arena);
    const edge = geometry.cardWidth * 0.24;
    if (side === 2) return { x: x + width / 2, y: y + edge };
    return { x: side === 1 ? x + width - edge : x + edge, y: y + height / 2 };
  }

  private orientedHand(geometry: Geometry, side: Side, count: number): HandPose {
    const compact = geometry.width < 600 || geometry.height <= VERY_LOW;
    const cardWidth = Math.min(geometry.cardWidth * 0.65, compact ? 22 : 44);
    const scale = cardWidth / geometry.cardWidth;
    const { width, height } = this.playingSurface(geometry.arena);
    const edgeLength = side === 2 ? width : height;
    const origin = { x: 0, y: 0 };
    const pose = this.ownPose({
      ...geometry,
      width: Math.max(cardWidth + 20, Math.min(edgeLength * 0.7, cardWidth * 7)),
      cardWidth, cardHeight: cardWidth * 1.4, sides: [origin, origin, origin, origin],
    }, count, false);
    const rotation = SEAT_ROTATIONS[side];
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const spot = this.onTable(this.otherHandSpot(geometry, side));
    return (index) => {
      const card = pose(index);
      return {
        x: spot.x + card.x * cos - card.y * sin,
        y: spot.y + card.x * sin + card.y * cos,
        rotation: rotation + card.rotation,
        scale,
      };
    };
  }

  private closedPose({ cardWidth }: Geometry, side: Side, count: number): HandPose {
    const spot = this.table!.hands[side]!;
    const { scale, spread } = spot;
    const { x, y } = this.onTable(spot);
    // Em volta da mesa, cada mão fica virada para o dono, de onde quer que se olhe.
    const rotation = this.outside ? SEAT_ROTATIONS[side] : spot.rotation;
    const turn = (rotation * Math.PI) / 180;
    const step = Math.min(cardWidth * scale * 0.4, spread / Math.max(count - 1, 1));
    return (index) => {
      const offset = (index - (count - 1) / 2) * step;
      return { x: x + offset * Math.cos(turn), y: y + offset * Math.sin(turn), rotation, scale };
    };
  }

  /** A mão de quem joga fica só na área exclusiva, mesmo quando está escondida. */
  private holdOwn(hands: readonly Placement[]): Placement[] {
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

  protected place(geometry: Geometry): Placement[] {
    const { view, incoming } = this;
    const { ours, opponents } = this.table!;
    this.tags.replaceChildren();
    this.meldsShown = 0;
    this.selectedMeldAnchor = null;
    this.drawZones();
    const first = view.handCounts.map((count, seat) =>
      incoming?.seat === seat ? count - incoming.keys.length : count,
    );
    const table = [
      ...this.meldPlacements(opponents, 1 - this.team, geometry),
      ...this.meldPlacements(ours, this.team, geometry),
      ...this.pilePlacements(geometry),
    ];
    const choosingDraw = view.phase === 'chooseDraw' && this.myTurn;
    const roundOver = this.waitingFor(view) === null;
    const received = this.focusing ? this.received : [];
    const hands = this.hands(geometry, {
      look: (card) => {
        if (roundOver) return {};
        if (choosingDraw) return { raise: card === view.openingDraw ? 0.16 : 0 };
        return this.picked.includes(card)
          ? { look: 'selected', raise: 0.16 }
          : { look: 'playable', raise: received.includes(card) ? 0.08 : 0 };
      },
      origin: (seat, index, card) => {
        if (incoming?.seat !== seat) return undefined;
        // Na própria mão, a ordem na tela pode ser outra: vale a ordem em que as cartas chegaram.
        const arrived = card ? view.hand.indexOf(card) : index;
        return incoming.keys[arrived - first[seat]!];
      },
    }).map((pose) => {
      const { card } = pose;
      if (incoming?.origin && pose.from && incoming.keys.includes(pose.from)) {
        const from = incoming.origin;
        const point = incoming.origins?.get(pose.from as Card) ?? from;
        const onTable = this.onTable(point);
        const start = this.stand && incoming.seat === view.seat ? this.stand.camera.project(onTable) : onTable;
        pose.enter = { ...start, scale: from.scale };
        if (!this.outside) pose.delay = Math.min(incoming.keys.indexOf(pose.from), 10) * 18;
      }
      if (this.isFino(view.seat) && (card || pose.key === handKey(view.seat, 0))) {
        pose.mark = 'fino';
        pose.label = card ? `${cardName(card)}, de fino` : pose.label ?? 'De fino, uma carta';
      }
      if (!card) return pose;
      if (pose.look === 'selected') pose.selectionOrder = this.picked.indexOf(card) + 1;
      if (choosingDraw || roundOver) delete pose.tap;
      if (!roundOver && pose.mark !== 'fino' && (choosingDraw ? card === view.openingDraw : received.includes(card))) {
        pose.mark = 'received';
        pose.label = `${cardName(card)}, ${choosingDraw ? 'primeira compra' : 'recém-obtida'}`;
      }
      return pose;
    });
    const placements = this.outside
      ? [
          ...table.map((placement) => ({
            ...placement,
            ...this.onTable(placement),
            rotation: (placement.rotation ?? 0) - 90 * this.facing,
          })),
          ...this.holdOwn(hands),
        ]
      : [...table, ...hands];
    this.meldButtons.slice(this.meldsShown).forEach((button) => button.remove());
    this.positionMeldActions();
    view.handCounts.forEach((count, seat) => {
      const side = this.sideOf(seat);
      if (side > 0 && !geometry.arena) {
        const spot = this.showOtherHands ? this.otherHandSpot(geometry, side) : geometry.sides[side];
        const highlight = seat === this.waitingFor(view) ? ' turn' : this.isFino(seat) ? ' fino' : '';
        this.tag(String(count), spot, `count${highlight}`);
      }
    });
    this.lastKeys = placements.map((placement) => placement.key);
    this.melded = new Set(view.melds.flat().flatMap(({ cards }) => cards));
    return placements;
  }

  private tag(text: string, at: Point, className = '', size = 18): void {
    const element = h('span', { className }, text);
    element.style.lineHeight = `${size}px`;
    element.style.fontSize = `${size * 0.67}px`;
    element.style.left = `${at.x}px`;
    element.style.top = `${at.y}px`;
    this.tags.append(element);
  }

  /** De onde sai uma carta que acabou de ir da mão de `source` para a mesa. */
  private fromSource(index: number): string | undefined {
    if (this.source === null) return undefined;
    return handKey(this.source, this.view.handCounts[this.source]! + index);
  }

  private meldPlacements(field: Field, team: Team, { cardWidth }: Geometry): Placement[] {
    const melds = this.view.melds[team]!;
    const shown = (this.overhead ? melds.map((_, index) => index) : meldOrder(melds))
      .map((index) => ({ index, meld: melds[index]! }));
    if (shown.length === 0) return [];
    const sizes = shown.map(({ meld }) => meld.cards.length);
    const labels = this.canastaIndicator === 'label';
    const flow = this.overhead || this.outside ? flowMelds(sizes, field.melds, cardWidth, this.meldStyle, labels) : null;
    const fitted = this.overhead ? null
      : packMelds(sizes, field.melds, cardWidth, this.meldStyle, this.outside ? OUTSIDE_LARGEST : undefined);
    const packed = flow && (fitted === null || (flow.height <= field.melds.height &&
      (flow.scale >= fitted.scale || flow.melds.some(({ perLine }, i) => perLine !== undefined && perLine < sizes[i]!))))
      ? flow
      : fitted!;
    const { scale, columns, visible, mini, ratio } = packed;
    const w = cardWidth * scale;
    const height = w * ratio;
    // Em terceira pessoa, os jogos ficam no meio do lugar de cada um.
    const ends = packed.melds.map(({ y, step, perLine }, i) => {
      const count = sizes[i]!;
      return y - height / 2 + (columns ? height + (count - 1) * step + FOOT : height * Math.ceil(count / (perLine ?? count)));
    });
    const down = this.outside ? Math.max((field.melds.y + field.melds.height - Math.max(...ends)) / 2, 0) : 0;
    const reach = packed.melds.map(({ x, step, perLine }, i) => {
      const count = sizes[i]!;
      return x + w / 2 + (columns ? 0 : ((perLine ?? count) - 1) * step + (count >= SEALED && labels ? TAIL : 0));
    });
    const aside = this.outside && !columns
      ? Math.max((field.melds.x + field.melds.width - Math.max(...reach)) / 2, 0)
      : 0;
    const known = new Set(this.lastKeys);
    let fresh = 0;
    return shown.flatMap(({ index, meld: { cards } }, i) => {
      const { step, perLine = cards.length } = packed.melds[i]!;
      const x = packed.melds[i]!.x + aside;
      const y = packed.melds[i]!.y + down;
      const length = (perLine - 1) * step;
      const lines = Math.ceil(cards.length / perLine);
      const fits = this.fits(team, index);
      this.drawMeld(team, index, fits, columns, mini !== null, scale, {
        x: x - w / 2,
        y: y - height / 2,
        width: w + (columns ? 0 : length),
        height: height * visible + (columns ? length : (lines - 1) * height),
      });
      return cards.map((card, at): Placement => ({
        key: card,
        from: known.has(card) || this.melded.has(card) ? undefined : this.fromSource(fresh++),
        card,
        x: x + (columns ? 0 : (at % perLine) * step),
        y: y + (columns ? at * step : Math.floor(at / perLine) * height),
        scale,
        ...(mini ? { mini } : columns && { index: 'top' as const }),
        ...(isWild(card) && { mark: 'wild' }),
      }));
    });
  }

  /** O contorno, o selo e o toque de um jogo, por cima das cartas dele. */
  private drawMeld(team: Team, index: number, fits: boolean | null, columns: boolean, mini: boolean, scale: number, rect: Rect): void {
    const meld = this.view.melds[team]![index]!;
    const { canastaSize } = this.view;
    const count = meld.cards.length;
    const takes = this.takes(team, index);
    const markTakes = takes && (this.focusing || this.selectedSeparated !== null);
    const preview = fits === true && this.picked.length === 0 && !this.selectedSeparated && !takes;
    const clean = meld.wilds.length === 0;
    const canasta = isCanasta(meld, this.view);
    const button = (this.meldButtons[this.meldsShown++] ??= h('button', { type: 'button' }, h('span')));
    const hint = fits ? (team === this.team ? 'fits' : 'serves') : fits === false ? 'faded' : '';
    const kind = markTakes ? 'takes' : preview ? 'preview' : hint;
    const separate = meld.kind === 'set' && this.view.melds[team]!.some((other) =>
      other !== meld && other.kind === 'set' && rankOf(other.cards[0]!) === rankOf(meld.cards[0]!),
    );
    button.className = `meld team-${team} ${columns ? 'column' : 'row'} ${kind}`;
    if (team === this.team) button.dataset.ownMeld = String(index);
    else delete button.dataset.ownMeld;
    button.classList.toggle('separate', separate);
    const border = canasta && this.canastaIndicator === 'border';
    button.classList.toggle('canasta-clean', border && clean);
    button.classList.toggle('canasta-dirty', border && !clean);
    // Cartas pequenas: o selo não pode cobrir os índices.
    const small = !columns && !mini && rect.height < 44;
    button.classList.toggle('small', small);
    button.classList.toggle('mini', mini);
    const canSelect = team === this.team && this.canLiftAttempt && !takes;
    const selected = canSelect && index === this.selectedTableMeld;
    button.classList.toggle('lift-selected', selected);
    button.ariaPressed = canSelect ? String(selected) : null;
    if (selected) this.selectedMeldAnchor = button;
    let dragged = false;
    button.classList.toggle('movable', canSelect);
    button.onpointerdown = canSelect ? (event) => {
      dragged = false;
      trackDrag(event, () => this.board.getBoundingClientRect(), (at) => {
        dragged = true;
        if (this.canLiftAttempt) this.showSourceDrag(`meld-${index}`, at, scale, meld.cards[0], index);
      }, (dropped) => this.releaseWithGeometry(dropped), this.cameraEvents.signal);
    } : null;
    button.onclick = () => {
      if (!dragged) this.tapMeld(team, index);
      dragged = false;
    };
    button.ariaLabel =
      `${meldName(meld)}, ${count} cartas${canasta ? `, canastra ${clean ? 'limpa' : 'suja'}` : ''}. ` +
      `${this.teamName(team)}. ${preview ? 'Encaixa carta recém-obtida. ' : ''}${takes ? 'Juntar as cartas escolhidas' : canSelect ? 'Selecionar batida' : 'Ver de perto'}`;
    const seal = button.firstElementChild as HTMLElement;
    const { offered } = this;
    // Perto da canastra, quanto falta importa; antes disso, é só mais texto na mesa.
    const near = count >= canastaSize - 2 && count < canastaSize && meld.wilds.length <= 1;
    seal.className = markTakes ? 'joins' : canasta ? (clean ? 'clean' : 'dirty') : 'near';
    seal.textContent = markTakes
      ? `+ ${offered.length === 1 ? cardText(offered[0]!) : offered.length}`
      : canasta
        ? this.canastaIndicator === 'label' ? (clean ? 'Limpa' : 'Suja') : ''
        : near ? `${count}${small || mini ? '/' : ' de '}${canastaSize}` : '';
    this.position(button, rect);
    // Um botão que já está na tela não sai dela: o toque em andamento e o foco continuam.
    if (!button.isConnected) this.meldLayer.append(button);
  }

  private pilePlacements({ cardWidth, arena }: Geometry): Placement[] {
    const { view } = this;
    const active = this.myTurn && !this.concealed && !this.busy && !this.awaiting && view.phase === 'draw';
    const canDraw = active && view.stockCount > 0;
    const canTake = active && view.canTakePile;
    const discard = !this.concealed && !this.busy ? this.pileDiscard : null;
    const laid = this.piles!;
    const { scale, mortoScale, stock, mortos } = laid;
    const reserveCount = view.mortos.filter((count) => count > 0).length;
    const slots = arena ? arenaBuracoSlots(this.table!.piles, reserveCount > 0) : null;
    if (slots) this.drawArenaSlots([
      { rect: slots.stock, text: `Compra · ${view.stockCount}`, active: canDraw },
      ...(slots.mortos ? [{ rect: slots.mortos, text: `Mortos · ${reserveCount}` }] : []),
      { rect: slots.discard, text: view.pile.length > 0 || discard ? '' : 'Descarte · 0', active: Boolean(discard) || canTake },
    ]);
    const w = cardWidth * scale;
    const placements: Placement[] = [];

    const shown = Math.min(view.stockCount, STOCK_SHOWN);
    if (canDraw) {
      const rise = (shown - 1) * 0.4;
      this.highlightDraw({ x: stock.x - w / 2, y: stock.y - w * 0.7 - rise, width: w, height: w * 1.4 + rise });
    }
    if (canTake) this.highlightDraw(laid.pileRect);
    for (let i = 0; i < shown; i++) {
      placements.push({
        key: stockKey(view.stockCount - shown + i),
        from: this.mortoAsStock ? mortoKey(0, i) : deckKey(i),
        card: null,
        x: stock.x,
        y: stock.y - i * 0.4,
        scale,
        ...(i === shown - 1 && canDraw && { tap: STOCK_TAP, label: 'Comprar uma carta' }),
      });
    }
    if (shown > 0 && !arena) {
      const at = this.overhead ? { ...stock, y: stock.y + w * 0.7 + 3 } : stock;
      this.tag(this.overhead ? `Monte · ${view.stockCount}` : String(view.stockCount), at, canDraw ? 'count draw-ready' : 'count', 18);
    }

    let used = shown;
    view.mortos.forEach((count, morto) => {
      for (let i = 0; i < count; i++) {
        placements.push({
          key: mortoKey(morto, i),
          from: deckKey(used++),
          card: null,
          x: mortos.x,
          y: mortos.y + (morto === 0 ? 1 : -1) * w * 0.38 - i * 0.2,
          // Atravessados, como na mesa, para não confundir com o monte.
          rotation: 90,
          scale: mortoScale,
        });
      }
    });

    view.pile.forEach((card, i) => {
      placements.push({
        key: card,
        from: this.fromSource(0),
        card,
        ...laid.pile[i]!,
        scale,
        index: 'pile',
        ...(isWild(card) && { mark: 'wild' }),
        ...(canTake && { look: 'playable' as const, tap: PILE_TAP }),
      });
    });
    if (discard) {
      const ending = this.attempt !== null;
      const target = h('button', {
        className: 'pile-discard',
        type: 'button',
        ariaLabel: ending ? `Encerrar sem sair e descartar ${cardName(discard)}` : `Descartar ${cardName(discard)} na pilha`,
        onclick: () => this.tap(PILE_TAP),
      }, h('span', {}, ending ? 'Encerrar sem sair' : `Descarte · ${view.pileCount}`));
      this.position(target, slots?.discard ?? laid.pileRect);
      this.tags.append(target);
    } else if (view.pile.length > 0) {
      const { x, y, width, height } = laid.pileRect;
      const all = h('button', {
        className: canTake ? 'see-pile draw-ready' : 'see-pile',
        type: 'button', onclick: () => this.inspector.open('pile'),
      });
      all.append(h('span', {}, `Descarte · ${view.pileCount}`));
      all.ariaLabel = `Ver a pilha de descarte (${view.pileCount} ${view.pileCount === 1 ? 'carta' : 'cartas'})`;
      Object.assign(all.style, slots
        ? { left: `${x + width / 2}px`, top: `${slots.discard.y + slots.discard.height}px` }
        : { left: `${x + width}px`, top: `${y + height}px` });
      this.tags.append(all);
    }
    return placements;
  }

  private highlightDraw(area: Rect): void {
    const outline = h('div', { className: 'draw-outline', ariaHidden: 'true' });
    this.position(outline, area);
    this.tags.append(outline);
  }
}
