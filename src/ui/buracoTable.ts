import { buildDeck, RANKS, rankOf, isJoker, sortCards, type Card } from '../core/cards';
import { layMeld } from '../core/laidMelds';
import { dealOrder } from '../core/deal';
import type { Seat } from '../core/table';
import {
  isWild,
  meldPoints,
  meldRules,
  partnerOf,
  teamOf,
  type BuracoAction,
  type BuracoEvent,
  type BuracoView,
  type Team,
} from '../games/buraco/rules';
import { buracoNote } from '../games/notes';
import { BaseTable, handKey, type Geometry, type HandDrop } from './baseTable';
import { arenaBuracoPiles, arenaBuracoSlots } from './arenaLayout';
import { BuracoInspector } from './buracoInspector';
import {
  flatLayout,
  growingLayout,
  layPiles,
  outsideLayout,
  type Field,
  type LaidPiles,
  type TableLayout,
} from './buracoLayout';
import { arrangeMelds, MeldLayer } from './buracoMelds';
import { beforeDiscard, beforeMorto, withCount } from './buracoMoments';
import { BuracoOptions } from './buracoOptions';
import { mortoKey, PILE_TAP, PileLayer, STOCK_SHOWN, STOCK_TAP, stockKey } from './buracoPiles';
import { promptFor } from './buracoPrompt';
import { points, resultTable } from './buracoResult';
import { meldFace, SeparatedMelds } from './buracoSeparated';
import { preloadArt } from './cardArt';
import { h } from './dom';
import { cardName, type Placement, type Point } from './scene';
import type { TablePort } from './table';
import type { Rect } from './tableFrame';

/** A parte da mesa onde ficam os jogos de alguém. A cor é da dupla, igual em todos os aparelhos. */
function createZone() {
  const title = h('b');
  const empty = h('p', {}, 'Nenhum jogo na mesa');
  return { element: h('section', { className: 'zone', hidden: true }, title, empty), title, empty };
}

export class BuracoTable extends BaseTable<BuracoEvent, BuracoView, BuracoAction> {
  private picked: Card[] = [];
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
  private readonly roundCounter = h('span', { className: 'round-counter' });
  private readonly actionsLink = this.button('Ações ↓', () => this.showActions(), 'exit actions-link');
  private readonly zones = [createZone(), createZone()] as const;
  private readonly previewCards = h('div', { className: 'faces' });
  private readonly preview = h('aside', { className: 'meld-preview', hidden: true },
    h('b', {}, 'Jogo em formação'), this.previewCards);
  private readonly options = new BuracoOptions();
  private readonly separated = new SeparatedMelds(() => ({
    view: this.view,
    team: this.team,
    available: this.canSeparateMelds,
    idle: !this.busy && !this.awaiting,
    myTurn: this.myTurn,
    attempt: this.attempt,
    countPoints: this.options.counting,
  }), {
    layDown: ({ cards }) => this.send({ type: 'meld', cards }),
    chosen: () => {
      this.melds.selected = null;
      this.picked = [];
    },
    refresh: () => this.refresh(),
  });
  private readonly melds = new MeldLayer({
    board: this.board,
    position: (element, rect) => this.position(element, rect),
    clip: () => this.camera.stand?.clip,
  }, {
    tap: (team, meld) => this.tapMeld(team, meld),
    canLift: () => this.canLiftAttempt,
    liftLabel: (meld) => this.liftLabel(meld),
    lift: (meld) => this.liftMeld(meld),
    inspect: (meld) => this.inspector.open({ team: this.team, meld }),
    drag: (meld, at, scale, card) => {
      this.draggedMeld = meld;
      this.showSourceDrag(`meld-${meld}`, at, scale, card);
    },
    release: (dropped) => this.releaseWithGeometry(dropped),
  });
  private readonly pileLayer = new PileLayer({
    position: (element, rect) => this.position(element, rect),
    drawSlots: (slots) => this.drawArenaSlots(slots),
    discard: () => this.tap(PILE_TAP),
    inspect: () => this.inspector.open('pile'),
  });
  private reviewingRound = false;
  /** O jogo que está sendo arrastado de volta para a mão. */
  private draggedMeld: number | null = null;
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
    super(root, port, { id: 'buraco', actions: 'below', note: buracoNote });
    this.board.classList.add('buraco');
    this.scoreBar.hidden = true;
    this.scoreBar.after(this.roundCounter, this.actionsLink);
    this.bar.classList.add('compact');
    this.camera.under.prepend(...this.zones.map(({ element }) => element));
    this.camera.over.append(this.melds.element, this.pileLayer.element);
    this.menu.button.classList.add('last');
    this.addOptions();
    this.prompt.append(h('div', { className: 'hand-melds' }, this.preview, this.separated.element));
    this.board.append(this.melds.actions, this.inspector.dialog);
    preloadArt(buildDeck(RANKS, 1, true));
    this.start();
  }

  override close(): void {
    this.melds.close();
    super.close();
  }

  /** No menu ficam as opções de Buraco e o botão de sair. */
  private addOptions(): void {
    const { dialog, page, extras, finish } = this.menu;
    extras.append(...this.options.fields({
      layout: () => void this.layout(),
      refresh: () => {
        if (!this.busy) this.refresh();
      },
      preview: () => this.drawPreview(),
    }));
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

  protected override placeActions(): void {
    super.placeActions();
    this.actionsLink.hidden = !this.actionsUnder;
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
    this.picked = [];
    this.separated.selected = null;
    this.melds.selected = null;
    this.source = null;
    this.incoming = null;
    this.received = this.view.openingDraw ? [this.view.openingDraw] : [];
    this.separated.reconcile(this.waitingFor(this.view) === null);
    this.inspector.close();
  }

  protected override refresh(): void {
    this.separated.draw();
    super.refresh();
    this.inspector.refresh();
    this.drawPreview();
  }

  // ---- Animações ----

  protected async play(events: BuracoEvent[]): Promise<void> {
    this.melds.deselect();
    this.source = null;
    this.incoming = null;
    // Quem está escolhendo cartas enquanto outro joga não perde a escolha.
    this.picked = this.waitingFor(this.view) === null ? [] : this.picked.filter((card) => this.view.hand.includes(card));
    this.separated.reconcile(this.waitingFor(this.view) === null);
    this.separated.draw();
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
              handCounts: withCount(final, event.seat, final.handCounts[event.seat]! - 1),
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
              handCounts: withCount(final, event.seat, Math.max(final.handCounts[event.seat]! - rest.length, 0)),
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
          if (emptied) await this.stage(final, beforeMorto(final, event.seat));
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
          if (event.failed) await this.stage(final, beforeDiscard(final, event.seat));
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
          if (emptied) await this.stage(final, beforeMorto(final, event.seat));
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
    this.pileLayer.clear();
    this.melds.clear();
    this.drawZones();
  }

  // ---- Jogadas ----

  protected override get sortable(): boolean {
    return true;
  }

  private get canSeparateMelds(): boolean {
    return !this.concealed && this.waitingFor(this.view) !== null;
  }

  protected override ownHand(): Card[] {
    const hand = super.ownHand();
    const groups = this.separated.melds;
    if (groups.length === 0) return hand;
    const separated = new Set(groups.flatMap(({ cards }) => cards));
    return hand.filter((card) => !separated.has(card));
  }

  protected override get ownHandSize(): number {
    return super.ownHandSize - this.separated.melds.reduce((sum, { cards }) => sum + cards.length, 0);
  }

  /** Encerrar uma tentativa de sair exige um clique explícito na ação com aviso. */
  protected override dropArea(): Rect | null {
    if (!this.myTurn || this.view.phase !== 'play' || this.attempt !== null || this.picked.length > 1) return null;
    return this.camera.areaOnScreen(this.piles!.pileRect);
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
    const clip = this.camera.stand?.clip;
    if (clip && (at.x < clip.x || at.x > clip.x + clip.width || at.y < clip.y || at.y > clip.y + clip.height)) return null;
    return { x: bounds.left - left, y: bounds.top - top, width: bounds.width, height: bounds.height };
  }

  private meldDrop(at: Point): { area: Rect; index: number } | null {
    for (const { element, index } of this.melds.own) {
      const area = this.atElement(element, at);
      if (area) return { area, index };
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

  protected override releaseSource(dropped: boolean, geometry: Geometry): void {
    const { draggedMeld } = this;
    this.draggedMeld = null;
    const drag = this.takeSourceDrag();
    if (!dropped || !drag || this.busy || this.awaiting || this.concealed || !this.myTurn) return;
    if (draggedMeld !== null) {
      if (!this.outsideHand(geometry, drag.at)) this.liftMeld(draggedMeld);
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
    if (phase === 'play') return this.separated.selected?.cards ?? this.picked;
    const top = pile.at(-1);
    return phase === 'draw' && closedPile && top ? [top, ...this.picked] : [];
  }

  private drawPreview(): void {
    const visible = this.options.preview && !this.busy && !this.concealed && this.waitingFor(this.view) !== null
      && this.view.phase !== 'chooseDraw' && this.picked.length > 1;
    this.preview.hidden = !visible;
    if (!visible) return;
    const { phase, closedPile, canTakePile } = this.view;
    const cards = this.myTurn && phase === 'draw' && closedPile && canTakePile ? this.offered : this.picked;
    const meld = layMeld(cards, meldRules(this.view));
    this.previewCards.replaceChildren(...(meld?.cards ?? cards).map((card) => meldFace(card)));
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
    this.separated.selected = null;
    this.melds.selected = null;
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
      this.melds.selected = this.melds.selected === meld ? null : meld;
      void this.layout(0);
      this.melds.focusActions();
    } else {
      this.melds.deselect();
      this.inspector.open({ team, meld });
    }
  }

  /** Um toque neste jogo faz uma jogada. */
  private takes(team: Team, meld: number): boolean {
    return team === this.team && !this.busy && !this.concealed && this.accepts(meld);
  }

  /** Mostra os encaixes das escolhidas ou, antes da seleção, das recém-obtidas. */
  private fits(team: Team, meld: number): boolean | null {
    const { selected } = this.separated;
    if (selected) {
      return team === this.team && !this.busy && !this.concealed
        ? layMeld([...this.view.melds[team]![meld]!.cards, ...selected.cards], meldRules(this.view)) !== null
        : null;
    }
    if (!this.options.focus || this.concealed || this.busy || this.waitingFor(this.view) === null || this.view.phase === 'chooseDraw') return null;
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

  // ---- Textos e controles ----

  private teamName(team: Team): string {
    return this.view.handCounts.length === 4 ? `${this.name(team)} e ${this.name(team + 2)}` : this.name(team);
  }

  protected override plateText(seat: Seat): string {
    // O aviso vem antes: em tela estreita, é o nome que pode ser cortado.
    return this.isFino(seat) ? `Fino · ${this.name(seat)}` : this.name(seat);
  }

  protected override seatTeam(seat: Seat): number {
    return this.teamAt(seat);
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

  protected override tableAimed(): void {
    this.melds.placeActions();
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
    this.showMoves();
    if (this.myTurn && phase === 'chooseDraw') return;
    if (this.canSeparateMelds && this.picked.length >= 3) {
      const meld = layMeld(this.picked, meldRules(this.view));
      if (meld) this.controls.append(this.tool('Separar batida', () => {
        if (this.busy || this.awaiting || !this.canSeparateMelds) return;
        this.separated.add(meld);
        this.picked = [];
        this.refresh();
      }));
    }
    if (this.picked.length === 0) {
      if (canAsk && turn === seat) this.controls.append(this.askButton());
      this.controls.append(this.tool('Organizar', () => this.organize()));
    } else if (this.picked.length > 1) {
      this.controls.append(
        this.tool('Limpar', () => {
          this.picked = [];
          this.refresh();
        }),
      );
    }
  }

  private askButton(): HTMLButtonElement {
    const button = this.tool('', () => this.send({ type: 'ask' }));
    button.ariaLabel = 'Perguntar ao parceiro: posso bater?';
    // Em telas apertadas, só a forma curta cabe ao lado dos outros botões (ver style.css).
    button.append(h('span', { className: 'long' }, 'Posso bater?'), h('span', { className: 'short' }, 'Bater?'));
    return button;
  }

  /** O que fazer agora e os botões de jogada. */
  private showMoves(): void {
    const own = this.view.melds[this.team]!;
    const { text, buttons } = promptFor({
      view: this.view,
      picked: this.picked,
      separated: this.separated.selected !== null,
      forms: layMeld(this.view.phase === 'play' ? this.picked : this.offered, meldRules(this.view)) !== null,
      accepted: own.some((_, index) => this.accepts(index)),
      suggested: this.picked.length === 0 && own.some((_, index) => this.fits(this.team, index)),
      marked: this.options.focus,
      attempt: this.attempt,
      canLift: this.canLiftAttempt,
      fino: this.isFino(this.view.seat),
      name: (seat) => this.name(seat),
    });
    this.status.textContent = text;
    this.controls.append(...buttons.map(({ label, action, secondary }) => this.button(
      label,
      () => (action === 'layDown' ? this.layDown() : this.send(action)),
      secondary ? 'secondary' : 'primary',
    )));
  }

  private showResult(): void {
    const { last, winner } = this.view;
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
    this.dialog.replaceChildren(
      h('h2', {}, title),
      resultTable(this.view, last.teams, (team) => this.teamName(team)),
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

  protected override measure(): Geometry {
    const { view, outside, overhead } = this;
    this.board.style.removeProperty('height');
    const frame = this.frame();
    const { width, height, cardWidth } = frame;
    // Ao abrir a mesa, tudo já aparece no lugar; só as mudanças seguintes são animadas.
    this.board.classList.toggle('settled', this.table !== null);
    const stand = this.standTable(frame);
    const area = stand?.area ?? frame.area;
    const sizes = (team: Team) => view.melds[team]!.map(({ cards }) => cards.length);
    const content = {
      seats: view.handCounts.length, ours: sizes(this.team), opponents: sizes(1 - this.team), style: this.options.meldStyle,
    };
    const hands = this.showOtherHands;
    const table = (this.table = stand
      ? outsideLayout(stand.plan, cardWidth, content, hands, this.camera.facing)
      : overhead && !this.wide
        ? growingLayout(area, cardWidth, content, hands, this.options.canastas === 'label')
        : flatLayout(area, cardWidth, content, hands, this.wide && !overhead));
    this.piles = this.arena
      ? arenaBuracoPiles(table.piles, cardWidth, view.pile.length, view.closedPile, view.mortos.some((count) => count > 0))
      : layPiles(table.piles, cardWidth, view.pile.length, view.mortoCount > 0, view.closedPile);
    this.camera.aim();
    this.zones.forEach(({ element }, i) => {
      element.hidden = false;
      this.position(element, (i === 0 ? table.ours : table.opponents).rect);
    });
    const grown = outside ? 0 : Math.max(table.surface.height - area.height, 0);
    if (grown > 0) this.board.style.height = `${height + grown}px`;
    return this.withSeats({
      ...frame, height: height + grown, hand: { x: width / 2, y: frame.hand.y + grown },
    }, table.surface, table.seats);
  }

  protected place(geometry: Geometry): Placement[] {
    const { view, incoming } = this;
    const { ours, opponents } = this.table!;
    this.pileLayer.clear();
    this.melds.begin();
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
    const received = this.options.focus ? this.received : [];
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
        const start = incoming.seat === view.seat ? this.camera.onScreen(point) : onTable;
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
    const placements = [...this.onCloth(table), ...this.seatHands(hands)];
    this.melds.finish();
    this.lastKeys = placements.map((placement) => placement.key);
    this.melded = new Set(view.melds.flat().flatMap(({ cards }) => cards));
    return placements;
  }

  /** De onde sai uma carta que acabou de ir da mão de `source` para a mesa. */
  private fromSource(index: number): string | undefined {
    if (this.source === null) return undefined;
    return handKey(this.source, this.view.handCounts[this.source]! + index);
  }

  private meldPlacements(field: Field, team: Team, { cardWidth }: Geometry): Placement[] {
    const melds = this.view.melds[team]!;
    if (melds.length === 0) return [];
    const { overhead, outside, wide, options } = this;
    const arranged = arrangeMelds(melds, field, {
      cardWidth, style: options.meldStyle, labels: options.canastas === 'label', overhead, outside, wide,
    });
    const { columns, mini, scale } = arranged;
    const known = new Set(this.lastKeys);
    let fresh = 0;
    return arranged.melds.flatMap(({ index, rect, cards }) => {
      this.drawMeld(team, index, arranged, rect);
      return melds[index]!.cards.map((card, at): Placement => ({
        key: card,
        from: known.has(card) || this.melded.has(card) ? undefined : this.fromSource(fresh++),
        card,
        ...cards[at]!,
        scale,
        ...(mini ? { mini } : columns && { index: 'top' as const }),
        ...(isWild(card) && { mark: 'wild' }),
      }));
    });
  }

  private drawMeld(team: Team, index: number, shape: Parameters<MeldLayer['draw']>[1], rect: Rect): void {
    const own = team === this.team;
    const fits = this.fits(team, index);
    const takes = this.takes(team, index);
    const separated = this.separated.selected !== null;
    this.melds.draw({
      view: this.view, team, index, own, fits, takes,
      teamName: this.teamName(team),
      markTakes: takes && (this.options.focus || separated),
      preview: fits === true && this.picked.length === 0 && !separated && !takes,
      liftable: own && this.canLiftAttempt && !takes,
      offered: this.offered,
      canastas: this.options.canastas,
    }, shape, rect);
  }

  private pilePlacements({ cardWidth }: Geometry): Placement[] {
    const { view } = this;
    const active = this.myTurn && !this.concealed && !this.busy && !this.awaiting && view.phase === 'draw';
    return this.pileLayer.place({
      view, cardWidth,
      laid: this.piles!,
      slots: this.arena ? arenaBuracoSlots(this.table!.piles, view.mortos.some((count) => count > 0)) : null,
      canDraw: active && view.stockCount > 0,
      canTake: active && view.canTakePile,
      discard: !this.concealed && !this.busy ? this.pileDiscard : null,
      ending: this.attempt !== null,
      mortoAsStock: this.mortoAsStock,
      discardedFrom: this.fromSource(0),
    });
  }
}
