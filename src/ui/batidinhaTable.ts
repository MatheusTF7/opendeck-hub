import { buildDeck, rankOf, RANKS, suitOf, type Card } from '../core/cards';
import { arrange } from '../core/melds';
import { neighbor, type Seat } from '../core/table';
import type {
  BatidinhaAction,
  BatidinhaEvent,
  BatidinhaView,
  RoundResult,
} from '../games/batidinha/rules';
import { BaseTable, handKey, type Geometry } from './baseTable';
import { preloadArt } from './cardArt';
import { deckKey } from './deck';
import { h } from './dom';
import { SUIT_SYMBOL, type Placement } from './scene';
import type { TablePort } from './table';

const STOCK_TAP = 'stock';
/** O monte tem até 104 cartas, mas só estas são desenhadas. */
const STOCK_SHOWN = 14;
const PACKET = 3;
const stockKey = (index: number) => `stock-${index}`;
const cardText = (card: Card) => rankOf(card) + SUIT_SYMBOL[suitOf(card)];

export class BatidinhaTable extends BaseTable<BatidinhaEvent, BatidinhaView, BatidinhaAction> {
  /** A ordem que cada um deu à própria mão. Só existe neste aparelho. */
  private readonly orders = new Map<Seat, Card[]>();
  private dragging: { card: Card; x: number } | null = null;
  /** De onde saiu a última carta comprada, enquanto ela vai para a mão. */
  private drawn: { seat: Seat; key: string } | null = null;
  /** Quem acabou de descartar ou bater: as cartas saem da mão dele. */
  private source: Seat | null = null;
  private geometry: Geometry | null = null;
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

  private get myTurn(): boolean {
    return !this.isRoundOver && this.view.turn === this.view.seat;
  }

  protected async intro(): Promise<void> {
    const { phase, round, discards, handCounts, handSize } = this.view;
    const untouched = handCounts.every((count) => count === handSize) && discards.length === 0;
    if (round === 1 && phase === 'draw' && untouched) await this.startRound();
  }

  protected reset(): void {
    this.dragging = null;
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
          this.status.textContent = 'O lixo voltou para o monte';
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
          this.status.textContent = `${this.name(event.seat)} está na boa!`;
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
    const seats = view.handCounts.length;
    const packets: { seat: Seat; count: number }[] = [];
    for (let dealt = 0; dealt < view.handSize; dealt += PACKET) {
      let seat = view.dealer;
      for (let i = 0; i < seats; i++) {
        seat = neighbor(seat, seats, view.direction);
        if (view.handCounts[seat]! > 0) packets.push({ seat, count: PACKET });
      }
    }
    await this.dealCards(packets);
  }

  protected deckOrigins(): string[] {
    return this.lastKeys;
  }

  protected override deckGathered(): void {
    this.lastKeys = [];
  }

  // ---- A mão ----

  /** A mão na ordem de quem joga; cartas novas entram no fim. */
  private hand(): Card[] {
    const { seat, hand } = this.view;
    const known = (this.orders.get(seat) ?? []).filter((card) => hand.includes(card));
    return [...known, ...hand.filter((card) => !known.includes(card))];
  }

  private organize(): void {
    const { melds, loose } = arrange(this.view.hand);
    this.orders.set(this.view.seat, [...melds.flat(), ...loose]);
    void this.layout();
  }

  protected override drag(id: string, x: number | null): void {
    const hand = this.hand();
    const card = id as Card;
    if (x === null || this.busy || this.concealed || !this.geometry || !hand.includes(card)) {
      if (!this.dragging) return;
      this.dragging = null;
      if (!this.busy) void this.layout(150);
      return;
    }
    const step = this.handStep(this.geometry, hand.length);
    const middle = this.geometry.sides[0].x;
    const slot = Math.round((x - middle) / step + (hand.length - 1) / 2);
    const others = hand.filter((other) => other !== card);
    others.splice(Math.min(Math.max(slot, 0), others.length), 0, card);
    this.orders.set(this.view.seat, others);
    this.dragging = { card, x };
    void this.layout(90);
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
      this.status.textContent = 'Você acabou de pegar essa carta do lixo';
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
    this.info.textContent = `Rodada ${view.round}. Carteador: ${this.name(view.dealer)}. Monte: ${view.stockCount}`;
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
        phase === 'claim' ? `${this.name(turn)}, o descarte serve para você!` : `Vez de ${this.name(turn)}`;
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
      ? 'Sua vez: compre do monte ou pegue o lixo'
      : 'Sua vez: compre do monte';
    this.controls.append(
      this.button('Monte', () => this.send({ type: 'draw', from: 'stock' })),
      ...(this.view.canTakeDiscard ? [this.button('Lixo', () => this.takeDiscard())] : []),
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
          ? 'Com esse descarte você fica na boa'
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

  protected place(geometry: Geometry): Placement[] {
    this.geometry = geometry;
    const { center, cardWidth, cardHeight } = geometry;
    const { view, drawn } = this;
    const active = this.myTurn && !this.concealed && !this.busy;
    const showsMelds = this.isRoundOver && view.last !== null;
    const pileY = showsMelds ? center.y - cardHeight * 0.55 : center.y;
    const pileScale = showsMelds ? 0.6 : 1;
    const placements: Placement[] = [];

    const shown = Math.min(view.stockCount, STOCK_SHOWN);
    for (let i = 0; i < shown; i++) {
      const top = i === shown - 1;
      placements.push({
        key: stockKey(view.stockCount - shown + i),
        from: deckKey(i),
        card: null,
        x: center.x - cardWidth * 0.62 * pileScale,
        y: pileY - i * 0.5,
        scale: pileScale,
        ...(top && active && view.phase === 'draw' && { tap: STOCK_TAP, label: 'Comprar do monte' }),
      });
    }
    view.discards.forEach((card, i) => {
      const top = i === view.discards.length - 1;
      placements.push({
        key: card,
        from: this.source === null ? undefined : handKey(this.source, view.handCounts[this.source]!),
        card,
        x: center.x + cardWidth * 0.62 * pileScale,
        y: pileY,
        // Cada carta mantém a própria inclinação enquanto está na pilha.
        rotation: ((card.charCodeAt(0) * 7 + card.charCodeAt(1)) % 13) - 6,
        scale: pileScale,
        ...(top && active && view.canTakeDiscard && { look: 'playable' as const, tap: card }),
      });
    });

    placements.push(
      ...this.hands(geometry, {
        hand: this.hand(),
        look: (card) => ({
          look: this.lookOf(card),
          raise: card === this.selected ? 0.18 : card === this.dragging?.card ? 0.1 : 0,
          ...(card === this.dragging?.card && { x: this.dragging.x }),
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
