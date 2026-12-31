import { buildDeck, RANKS, type Card } from '../core/cards';
import { arrange } from '../core/melds';
import { dealOrder } from '../core/deal';
import type { Seat } from '../core/table';
import type {
  BatidinhaAction,
  BatidinhaEvent,
  BatidinhaView,
  RoundResult,
} from '../games/batidinha/rules';
import { readSaved, writeSaved } from '../net/storage';
import { batidinhaNote } from '../games/notes';
import { pairPiles, SLOT_LABEL, slotCenter } from './arenaLayout';
import { BaseTable, handKey, type Geometry } from './baseTable';
import { preloadArt } from './cardArt';
import { deckKey } from './deck';
import { h } from './dom';
import { cardName, cardText, type Placement, type Point } from './scene';
import type { TablePort } from './table';
import type { Rect } from './tableFrame';
import { checkField } from './tableMenu';

const STOCK_TAP = 'stock';
/** O monte tem até 104 cartas, mas só estas são desenhadas. */
const STOCK_SHOWN = 14;
/** As cartas da mesa crescem até isto em relação às da mão, quando sobra espaço. */
const LARGEST = 1.5;
/** Destaca a carta recém-comprada. Só vale neste aparelho. */
const FOCUS_KEY = 'batidinha-focus';
const stockKey = (index: number) => `stock-${index}`;

export class BatidinhaTable extends BaseTable<BatidinhaEvent, BatidinhaView, BatidinhaAction> {
  /** De onde saiu a última carta comprada, enquanto ela vai para a mão. */
  private drawn: { seat: Seat; key: string } | null = null;
  /** Quem acabou de descartar ou bater: as cartas saem da mão dele. */
  private source: Seat | null = null;
  private pileScale = 1;
  private lastKeys: string[] = [];
  /** A carta que quem joga comprou nesta vez. */
  private received: Card | null = null;
  private focusing = readSaved(FOCUS_KEY) !== 'off';

  constructor(root: HTMLElement, port: TablePort<BatidinhaEvent, BatidinhaView, BatidinhaAction>) {
    super(root, port, { id: 'batidinha', actions: 'above', note: batidinhaNote });
    const focus = checkField('Destacar a carta recém-comprada', FOCUS_KEY, (on) => {
      this.focusing = on;
      writeSaved(FOCUS_KEY, on ? 'on' : 'off');
      void this.layout();
    });
    focus.input.checked = this.focusing;
    this.menu.extras.append(focus.field);
    preloadArt(buildDeck(RANKS));
    this.start();
  }

  get isOver(): boolean {
    return this.view.phase === 'gameOver';
  }

  private get isRoundOver(): boolean {
    return this.waitingFor(this.view) === null;
  }

  protected waitingFor({ phase, turn }: BatidinhaView): Seat | null {
    return phase === 'roundOver' || phase === 'gameOver' ? null : turn;
  }

  protected turnNotice(seat: Seat) {
    const { phase, round } = this.view;
    if (phase === 'claim') return { key: `claim-${round}`, text: `${this.name(seat)} pode bater com o descarte` };
    return { key: round };
  }

  private get myTurn(): boolean {
    return !this.isRoundOver && this.view.turn === this.view.seat;
  }

  protected async intro(): Promise<void> {
    const { phase, round, discards, handCounts, handSize } = this.view;
    const untouched = handCounts.every((count) => count === handSize) && discards.length === 0;
    if (round === 1 && phase === 'draw' && untouched) await this.startRound();
  }

  protected reset(): void {
    this.drawn = null;
    this.source = null;
    this.received = null;
  }

  protected async play(events: BatidinhaEvent[]): Promise<void> {
    this.reset();
    for (const event of events) {
      if (this.closed) return;
      switch (event.type) {
        case 'roundStarted':
          this.orders.clear();
          await this.startRound();
          break;
        case 'stockRefilled':
          this.status.textContent = 'Os descartes foram embaralhados para renovar a pilha de compra';
          break;
        case 'drew':
          this.drawn = { seat: event.seat, key: event.card ?? stockKey(this.view.stockCount) };
          if (event.from === 'stock') this.drawn.key = stockKey(this.view.stockCount);
          this.received = event.seat === this.view.seat ? event.card : null;
          await this.layout(380);
          this.drawn = null;
          break;
        case 'discarded':
          this.source = event.seat;
          await this.layout(380);
          break;
        case 'ready':
          this.drawScore();
          this.status.textContent = `Falta uma carta para ${this.name(event.seat)} bater!`;
          await this.pause(1_100);
          break;
        case 'knocked':
          this.source = event.result.winner;
          this.concealed = false;
          this.drawTable();
          this.status.textContent = event.result.cutIn
            ? `${this.name(event.result.winner)} furou a fila e bateu!`
            : `${this.name(event.result.winner)} bateu!`;
          await this.layout(600);
          await this.pause(2_400);
          break;
      }
    }
  }

  private async startRound(): Promise<void> {
    const { view } = this;
    this.dialog.close();
    this.drawTable();
    this.status.textContent = `${this.name(view.dealer)} embaralha as cartas`;
    const total = view.handCounts.reduce((sum, count) => sum + count, 0);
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
  }

  // ---- A mão ----

  protected override get sortable(): boolean {
    return true;
  }

  protected override dropArea(geometry: Geometry, card: Card): Rect | null {
    if (!this.myTurn || this.view.phase !== 'discard' || card === this.view.taken) return null;
    return this.camera.areaOnScreen(this.piles(geometry).discard);
  }

  protected override drop(card: Card): void {
    this.send({ type: 'discard', card });
  }

  protected override refuse(card: Card): void {
    if (!this.myTurn || card !== this.view.taken) return;
    this.shake(card);
    this.status.textContent = 'Você não pode descartar nesta vez a carta que acabou de pegar';
  }

  /** A carta do monte ou a de cima do lixo também vai para a mão arrastada. */
  protected override dragSource(id: string, at: Point): void {
    if (!this.myTurn || this.view.phase !== 'draw') return;
    if (id === STOCK_TAP) this.showSourceDrag(id, at, this.pileScale);
    else if (id === this.view.discards.at(-1) && this.view.canTakeDiscard) this.showSourceDrag(id, at, this.pileScale, id);
  }

  private organize(): void {
    const { melds, loose } = arrange(this.view.hand);
    this.orders.set(this.view.seat, [...melds.flat(), ...loose]);
    void this.layout();
  }

  protected tap(id: string): void {
    if (this.busy || this.awaiting || this.concealed || !this.myTurn) return;
    const { phase, hand, discards, taken } = this.view;
    if (phase === 'draw') {
      if (id === STOCK_TAP) this.send({ type: 'draw', from: 'stock' });
      else if (id === discards.at(-1) && this.view.canTakeDiscard) this.takeDiscard();
      return;
    }
    const card = id as Card;
    if (phase !== 'discard' || !hand.includes(card)) return;
    if (card === taken) {
      this.refuse(card);
    } else if (this.selected === card) {
      this.send({ type: 'discard', card });
    } else {
      this.selected = card;
      this.refresh();
    }
  }

  private takeDiscard(): void {
    this.send({ type: 'draw', from: 'discard' });
  }

  // ---- Textos e controles ----

  protected drawScore(): void {
    const { view } = this;
    this.scoreBar.classList.add('players');
    this.scoreBar.replaceChildren(
      ...view.lives.map((lives, seat) => {
        const active = !this.isRoundOver && view.turn === seat;
        return h(
          'div',
          { className: `team${active ? ' active' : ''}` },
          h('span', {}, this.name(seat)),
          h('b', {}, view.startLives > 1 && lives > 0 ? `♥\uFE0E ${lives}` : ''),
          h('small', {}, lives === 0 ? 'fora' : ''),
        );
      }),
    );
    this.info.textContent = `Rodada ${view.round} · Carteador: ${this.name(view.dealer)} · Compra: ${view.stockCount}`;
  }

  protected override plateNote(seat: Seat): string | null {
    if (this.view.lives[seat] === 0) return 'fora';
    return this.view.ready[seat] && !this.isRoundOver ? 'na boa' : null;
  }

  protected drawPrompt(): void {
    if (this.isRoundOver) return this.showResult();
    this.dialog.close();
    const { phase, turn, discards } = this.view;
    if (this.concealed) {
      this.status.textContent =
        phase === 'claim' ? `${this.name(turn)}, você pode bater com a carta descartada!` : `Vez de ${this.name(turn)}`;
      this.controls.append(this.revealButton());
      return;
    }
    if (!this.myTurn) this.showWaiting();
    else if (phase === 'draw') this.showDraw();
    else if (phase === 'discard') this.showDiscard();
    else {
      this.status.textContent = `${cardText(discards.at(-1)!)} fecha a sua mão!`;
      this.controls.append(
        this.button('Bater', () => this.send({ type: 'knock' })),
        this.button('Deixar passar', () => this.send({ type: 'pass' }), 'secondary'),
      );
    }
  }

  private showWaiting(): void {
    const { phase, turn, lives, seat } = this.view;
    if (lives[seat] === 0) {
      this.status.textContent = `Você está fora. Vez de ${this.name(turn)}`;
      return;
    }
    const doing = { draw: 'comprar', discard: 'descartar', claim: 'decidir se bate' }[phase as 'draw'];
    this.status.textContent = `Esperando ${this.name(turn)} ${doing}`;
    this.addHandButtons();
  }

  private showDraw(): void {
    this.status.textContent = this.view.canTakeDiscard
      ? 'Sua vez: compre ou pegue a carta descartada'
      : 'Sua vez: compre uma carta';
    this.controls.append(
      this.button('Comprar', () => this.send({ type: 'draw', from: 'stock' })),
      ...(this.view.canTakeDiscard ? [this.button('Descarte', () => this.takeDiscard())] : []),
    );
    this.addHandButtons();
  }

  private showDiscard(): void {
    const { canKnock, readyDiscards, ready, seat } = this.view;
    const card = this.selected;
    const announces = card !== null && readyDiscards.includes(card) && !ready[seat];
    this.status.textContent = canKnock
      ? 'Você pode bater!'
      : !card
        ? 'Escolha uma carta para descartar'
        : announces
          ? 'Se descartar essa carta, só falta uma para bater'
          : 'Toque de novo para descartar';
    if (canKnock) this.controls.append(this.button('Bater', () => this.send({ type: 'knock' })));
    if (card) {
      this.controls.append(
        this.button('Descartar', () => this.send({ type: 'discard', card }), canKnock ? 'secondary' : 'primary'),
      );
    }
    if (card && announces) {
      this.controls.append(
        this.button('Descartar e avisar', () => this.send({ type: 'discard', card, ready: true }), 'secondary'),
      );
    } else this.addHandButtons();
  }

  private addHandButtons(): void {
    if (this.view.canCallReady) {
      this.controls.append(
        this.tool('Estou na boa', () => this.send({ type: 'ready' })),
      );
    }
    this.controls.append(this.tool('Organizar', () => this.organize()));
  }

  private showResult(): void {
    const { last, lives, startLives, winner } = this.view;
    if (!last || this.dialog.open) return;
    this.status.textContent = '';
    const over = winner !== null;
    const next = this.button(over ? this.port.finishLabel : 'Próxima rodada', () => {
      this.dialog.close();
      if (over) this.port.onFinish();
      else this.send({ type: 'nextRound' });
    });
    this.dialog.replaceChildren(
      h('h2', {}, over ? `${this.name(last.winner)} venceu a partida!` : `${this.name(last.winner)} bateu!`),
      h('p', { className: 'melds' }, ...last.melds.map((meld) => h('span', {}, meld.map(cardText).join(' ')))),
      h('p', {}, describe(last, startLives > 1)),
      ...(startLives > 1 ? [this.livesTable(last, lives)] : []),
      next,
    );
    this.dialog.showModal();
  }

  private livesTable({ losses }: RoundResult, lives: number[]): HTMLElement {
    return h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Jogador'), h('th', {}, 'Nesta rodada'), h('th', {}, 'Vidas'))),
      h(
        'tbody',
        {},
        ...lives.map((left, seat) =>
          h(
            'tr',
            {},
            h('th', { scope: 'row' }, this.name(seat)),
            h('td', {}, losses[seat] ? `−${losses[seat]}` : '0'),
            h('td', {}, left === 0 ? 'fora' : String(left)),
          ),
        ),
      ),
    );
  }

  // ---- Posições ----

  private get showsMelds(): boolean {
    return this.isRoundOver && this.view.last !== null;
  }

  /** O monte e o descarte, lado a lado; com os jogos de quem bateu à mostra, na metade de cima. */
  private piles({ inner, cardWidth }: Geometry): { scale: number; stock: Rect; discard: Rect } {
    const area = { ...inner, height: this.showsMelds ? inner.height / 2 : inner.height };
    const { scale, first, second } = pairPiles(area, cardWidth, {
      largest: this.showsMelds ? 0.8 : LARGEST,
      label: this.arena ? SLOT_LABEL : 0,
      turn: this.camera.facing,
    });
    return { scale, stock: first, discard: second };
  }

  protected place(geometry: Geometry): Placement[] {
    const { view, drawn, showsMelds } = this;
    const active = this.myTurn && !this.concealed && !this.busy;
    const { scale: pileScale, stock: stockRect, discard: discardRect } = this.piles(geometry);
    this.pileScale = pileScale;
    const middle = (rect: Rect) => this.arena
      ? slotCenter(rect)
      : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const stock = middle(stockRect);
    const discard = middle(discardRect);
    if (this.arena) this.drawArenaSlots([
      { rect: stockRect, text: `Compra · ${view.stockCount}`, active: active && view.phase === 'draw' },
      { rect: discardRect, text: `Descarte · ${view.discards.length}`, active: active && (view.canTakeDiscard || this.selected !== null) },
    ]);
    const placements: Placement[] = [];

    const shown = Math.min(view.stockCount, STOCK_SHOWN);
    for (let i = 0; i < shown; i++) {
      const top = i === shown - 1;
      placements.push({
        key: stockKey(view.stockCount - shown + i),
        from: deckKey(i),
        card: null,
        x: stock.x,
        y: stock.y - i * 0.5,
        scale: pileScale,
        ...(top && active && view.phase === 'draw' && { tap: STOCK_TAP, label: 'Comprar uma carta' }),
      });
    }
    view.discards.forEach((card, i) => {
      const top = i === view.discards.length - 1;
      placements.push({
        key: card,
        from: this.source === null ? undefined : handKey(this.source, view.handCounts[this.source]!),
        ...(top && this.source === view.seat && { enter: this.fromOwnEdge(pileScale) }),
        card,
        ...discard,
        // Cada carta mantém a própria inclinação enquanto está na pilha.
        rotation: ((card.charCodeAt(0) * 7 + card.charCodeAt(1)) % 13) - 6,
        scale: pileScale,
        ...(top && active && view.canTakeDiscard && { look: 'playable' as const, tap: card }),
      });
    });

    const hands = this.hands(geometry, {
      look: (card) => ({
        look: this.lookOf(card),
        raise: card === this.selected ? 0.18 : 0,
      }),
      origin: (seat, index, card) => {
        if (drawn?.seat !== seat) return undefined;
        // Na própria mão a carta nova pode não ser a última; nas outras, não dá para saber.
        const isNew = card ? card === view.hand.at(-1) : index === view.handCounts[seat]! - 1;
        return isNew ? drawn.key : undefined;
      },
    });
    for (const pose of hands) {
      // Com a mesa inclinada, a mão está em outra camada: a carta comprada entra de onde estava a pilha.
      if (this.outside && drawn?.seat === view.seat && pose.from === drawn.key) {
        pose.enter = { ...this.camera.onScreen(drawn.key === pose.card ? discard : stock), scale: pileScale };
      }
      if (this.focusing && pose.card && pose.card === this.received && this.myTurn && view.phase === 'discard') {
        pose.mark = 'received';
        pose.label = `${cardName(pose.card)}, recém-comprada`;
      }
    }
    const melds = showsMelds ? this.meldPlacements(geometry, view.last!) : [];
    const all = [...this.onCloth(placements), ...this.seatHands(hands), ...this.onCloth(melds)];
    this.lastKeys = all.map((placement) => placement.key);
    return all;
  }

  /** Os jogos de quem bateu, abertos na metade de baixo da mesa. */
  private meldPlacements({ center, inner, cardWidth, cardHeight }: Geometry, last: RoundResult): Placement[] {
    const scale = Math.min(1, (inner.height / 2 - 8) / cardHeight, inner.width / (cardWidth * 5));
    const cardSpace = cardWidth * scale;
    const gap = 8;
    const groups = last.melds.length;
    const overlapped = last.melds.flat().length - groups;
    const free = inner.width - 8 - groups * cardSpace - (groups - 1) * gap;
    const step = Math.max(Math.min(cardSpace * 0.45, free / overlapped), 0);
    const total = groups * cardSpace + (groups - 1) * gap + overlapped * step;
    let x = center.x - total / 2 + cardSpace / 2;
    let index = 0;
    return last.melds.flatMap((meld) => {
      const placed = meld.map((card, i): Placement => ({
        key: card,
        from: handKey(last.winner, index++),
        ...(last.winner === this.view.seat && { enter: this.fromOwnEdge(scale) }),
        card,
        x: x + i * step,
        y: inner.y + inner.height * 0.75,
        scale,
      }));
      x += (meld.length - 1) * step + cardSpace + gap;
      return placed;
    });
  }

  private lookOf(card: Card): Placement['look'] {
    if (!this.myTurn || this.view.phase !== 'discard') return undefined;
    if (card === this.selected) return 'selected';
    return card === this.view.taken ? 'blocked' : 'playable';
  }
}

function describe({ discard, cutIn, melds }: RoundResult, hasLives: boolean): string {
  const how = discard
    ? `Fechou ${melds.flat().length} cartas e descartou ${cardText(discard)}.`
    : `Fechou todas as ${melds.flat().length} cartas, sem descartar${hasLives ? ': custa 2 vidas aos outros' : ''}.`;
  return cutIn ? `${how} Furou a fila com o descarte de outro.` : how;
}
