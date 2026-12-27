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
import { arenaSlots, slotCenter } from './arenaLayout';
import { BaseTable, handKey, type Geometry } from './baseTable';
import type { Rect } from './buracoLayout';
import { preloadArt } from './cardArt';
import { deckKey } from './deck';
import { h } from './dom';
import { cardText, type Placement } from './scene';
import type { TablePort } from './table';

const STOCK_TAP = 'stock';
/** O monte tem até 104 cartas, mas só estas são desenhadas. */
const STOCK_SHOWN = 14;
const stockKey = (index: number) => `stock-${index}`;

export class BatidinhaTable extends BaseTable<BatidinhaEvent, BatidinhaView, BatidinhaAction> {
  /** De onde saiu a última carta comprada, enquanto ela vai para a mão. */
  private drawn: { seat: Seat; key: string } | null = null;
  /** Quem acabou de descartar ou bater: as cartas saem da mão dele. */
  private source: Seat | null = null;
  private lastKeys: string[] = [];

  constructor(root: HTMLElement, port: TablePort<BatidinhaEvent, BatidinhaView, BatidinhaAction>) {
    super(root, port);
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

  protected override dropArea(geometry: Geometry): Rect | null {
    if (!this.myTurn || this.view.phase !== 'discard') return null;
    const { center, cardWidth, cardHeight, arena } = geometry;
    if (arena) return this.pileSlots(arena, cardWidth, false)[1]!;
    const [width, height] = [cardWidth * 1.2, cardHeight * 1.15];
    return { x: center.x + cardWidth * 0.62 - width / 2, y: center.y - height / 2, width, height };
  }

  protected override drop(card: Card): void {
    this.send({ type: 'discard', card });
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
      this.scene.shake(card);
      this.status.textContent = 'Você não pode descartar nesta vez a carta que acabou de pegar';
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
        this.button('E avisar', () => this.send({ type: 'discard', card, ready: true }), 'secondary'),
      );
    } else this.addHandButtons();
  }

  private addHandButtons(): void {
    if (this.view.canCallReady) {
      this.controls.append(
        this.button('Estou na boa', () => this.send({ type: 'ready' }), 'secondary'),
      );
    }
    this.controls.append(this.button('Organizar', () => this.organize(), 'secondary'));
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

  private pileSlots(arena: Rect, cardWidth: number, showsMelds: boolean): Rect[] {
    const width = Math.min(arena.width - 16, cardWidth * 4.5);
    const height = Math.min(cardWidth * (showsMelds ? 1 : 1.65) + 22, arena.height - 8);
    return arenaSlots({
      x: arena.x + (arena.width - width) / 2,
      y: arena.y + (showsMelds ? 4 : (arena.height - height) / 2),
      width,
      height,
    }, 2);
  }

  protected place(geometry: Geometry): Placement[] {
    const { center, cardWidth, cardHeight, arena } = geometry;
    const { view, drawn } = this;
    const active = this.myTurn && !this.concealed && !this.busy;
    const showsMelds = this.isRoundOver && view.last !== null;
    const slots = arena ? this.pileSlots(arena, cardWidth, showsMelds) : null;
    const pileScale = Math.min(showsMelds ? 0.6 : 1, slots ? (slots[0]!.height - 25) / cardHeight : 1);
    const pileY = showsMelds ? center.y - cardHeight * 0.55 : center.y;
    const stock = slots ? slotCenter(slots[0]!) : { x: center.x - cardWidth * 0.62 * pileScale, y: pileY };
    const discard = slots ? slotCenter(slots[1]!) : { x: center.x + cardWidth * 0.62 * pileScale, y: pileY };
    if (slots) this.drawArenaSlots([
      { rect: slots[0]!, text: `Compra · ${view.stockCount}`, active: active && view.phase === 'draw' },
      { rect: slots[1]!, text: `Descarte · ${view.discards.length}`, active: active && (view.canTakeDiscard || this.selected !== null) },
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
        card,
        ...discard,
        // Cada carta mantém a própria inclinação enquanto está na pilha.
        rotation: ((card.charCodeAt(0) * 7 + card.charCodeAt(1)) % 13) - 6,
        scale: pileScale,
        ...(top && active && view.canTakeDiscard && { look: 'playable' as const, tap: card }),
      });
    });

    placements.push(
      ...this.hands(geometry, {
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
      }),
    );
    if (showsMelds) placements.push(...this.meldPlacements(geometry, view.last!));
    this.lastKeys = placements.map((placement) => placement.key);
    return placements;
  }

  /** Os jogos de quem bateu, abertos no meio da mesa. */
  private meldPlacements({ center, width, cardWidth, cardHeight }: Geometry, last: RoundResult): Placement[] {
    const scale = 0.7;
    const cardSpace = cardWidth * scale;
    const gap = 8;
    const groups = last.melds.length;
    const overlapped = last.melds.flat().length - groups;
    const free = width * 0.74 - groups * cardSpace - (groups - 1) * gap;
    const step = Math.min(cardSpace * 0.45, free / overlapped);
    const total = groups * cardSpace + (groups - 1) * gap + overlapped * step;
    let x = center.x - total / 2 + cardSpace / 2;
    let index = 0;
    return last.melds.flatMap((meld) => {
      const placed = meld.map((card, i): Placement => ({
        key: card,
        from: handKey(last.winner, index++),
        card,
        x: x + i * step,
        y: center.y + cardHeight * 0.45,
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
