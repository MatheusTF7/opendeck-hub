import { buildDeck, suitOf, type Card } from '../core/cards';
import { RuleError, type SeatUpdate } from '../core/match';
import type { PlayedCard, Seat } from '../core/table';
import {
  defaultConfig,
  teamOf,
  type Team,
  type TresseteAction,
  type TresseteEvent,
  type TresseteView,
} from '../games/tressete/rules';
import { preloadArt } from './cardArt';
import { deckKey, deckPlacements, type DeckPose } from './deck';
import { h, wait } from './dom';
import { CardScene, MOVE_MS, SUIT_NAME, SUIT_SYMBOL, type Placement, type Point } from './scene';
import type { GameTable, TablePort } from './table';

const SEATS = 4;
const handKey = (seat: Seat, index: number) => `hand-${seat}-${index}`;
const wonKey = (team: Team, index: number) => `won-${team}-${index}`;
const THIRDS = ['', ' e ⅓', ' e ⅔'];

type Update = SeatUpdate<TresseteEvent, TresseteView>;
type Port = TablePort<TresseteEvent, TresseteView, TresseteAction>;

/** Com mais atualizações que isto na fila, a mesa pula para o estado atual em vez de animar tudo. */
const MAX_BACKLOG = 3;

/**
 * Mesa do tressete. Em rede, a visão é sempre a do lugar deste aparelho;
 * com um aparelho só, ela gira para quem tem a vez.
 */
export class TresseteTable implements GameTable {
  private readonly scene = new CardScene((card) => this.tapCard(card));
  private readonly scoreBar = h('div', { className: 'score' });
  private readonly info = h('div', { className: 'info' });
  private readonly plates = [1, 2, 3].map((side) => h('div', { className: `plate side-${side}` }));
  private readonly prompt = h('div', { className: 'prompt' });
  private readonly status = h('p', { role: 'status' });
  private readonly controls = h('div', { className: 'controls' });
  private readonly dialog = h('dialog', { className: 'result' });
  private readonly board: HTMLElement;
  private readonly resize = new ResizeObserver(() => this.layout());

  private view: TresseteView;
  private unsubscribe = () => {};
  /** Vaza na tela; pode estar atrás do estado enquanto os eventos são animados. */
  private trick: PlayedCard[] = [];
  private trickWinner: Seat | null = null;
  private gathering = false;
  /** Vazas nos montes de cada dupla, e as cartas que acabaram de ir para lá. */
  private won: [number, number] = [0, 0];
  private swept: Card[] = [];
  /** null quando o baralho já foi distribuído. */
  private deck: DeckPose | null = null;
  private deckSize = 0;
  /** Durante a distribuição: ordem em que cada carta sai do monte, e em qual rodada. */
  private deal: Map<string, { index: number; packet: number }> | null = null;
  /** Última mão mostrada aberta, para as mesmas cartas virarem ao serem escondidas. */
  private shown: { seat: Seat; cards: Card[] } = { seat: 0, cards: [] };
  private selected: Card | null = null;
  private concealed = false;
  private busy = false;
  /** Ação enviada ao host, ainda sem resposta. */
  private awaiting = false;
  private queue: Update[] = [];
  private closed = false;
  private online: readonly boolean[] = [];
  private cutPosition = 20;

  constructor(
    root: HTMLElement,
    private port: Port,
  ) {
    const exit = h('button', { className: 'exit', type: 'button', onclick: () => this.port.onExit() }, 'Sair');
    this.prompt.append(this.status, this.controls);
    this.board = h(
      'div',
      { className: 'board' },
      h('header', {}, this.scoreBar, exit),
      this.info,
      this.scene.element,
      ...this.plates,
      this.prompt,
      this.dialog,
    );
    // Esc não pode fechar o resultado: sem ele não há como seguir.
    this.dialog.addEventListener('cancel', (event) => event.preventDefault());
    this.view = port.viewFor(port.seat ?? 0);
    root.replaceChildren(this.board);
    preloadArt(buildDeck(defaultConfig.ranks));
    this.join(port.seat ?? this.view.turn);
    this.resize.observe(this.board);
    void this.open();
  }

  private async open(): Promise<void> {
    if (this.view.phase === 'cut') {
      this.busy = true;
      await this.shuffle();
    }
    await this.pump();
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    this.resize.disconnect();
  }

  get seat(): Seat {
    return this.view.seat;
  }

  get isOver(): boolean {
    return this.view.phase === 'gameOver';
  }

  /** Reconexão: descarta o que faltava animar e mostra o estado atual. */
  sync(view: TresseteView): void {
    this.queue = [];
    this.enqueue({ events: [], view });
  }

  showError(message: string): void {
    this.awaiting = false;
    if (!this.busy) this.status.textContent = message;
  }

  /** Nomes e presença mudam durante a partida, quando alguém cai ou assume um lugar. */
  setPlayers(port: Port, online: readonly boolean[]): void {
    this.port = port;
    this.online = online;
    this.drawPlates();
  }

  private sitAt(seat: Seat): void {
    this.join(seat);
    this.refresh();
  }

  private join(seat: Seat): void {
    this.unsubscribe();
    this.unsubscribe = this.port.subscribe(seat, (update) => this.enqueue(update));
    this.jumpTo(this.port.viewFor(seat));
  }

  private jumpTo(view: TresseteView): void {
    this.view = view;
    this.trick = view.trick;
    this.won = [...view.tricksWon];
    this.selected = null;
    this.awaiting = false;
    this.concealed = this.port.hideHands && view.phase !== 'handOver';
  }

  private send(action: TresseteAction): void {
    if (this.busy || this.awaiting) return;
    this.awaiting = true;
    try {
      this.port.send(this.view.seat, action);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      this.showError(error.message);
    }
  }

  private enqueue(update: Update): void {
    this.queue.push(update);
    if (!this.busy) void this.pump();
  }

  private async pump(): Promise<void> {
    this.busy = true;
    while (this.queue.length > 0 && !this.closed) {
      const update = this.queue.length > MAX_BACKLOG ? this.queue.at(-1)! : this.queue.shift()!;
      if (this.queue.length > MAX_BACKLOG) {
        this.queue = [];
        this.jumpTo(update.view);
      } else if (update.events.length === 0) this.jumpTo(update.view);
      else await this.animate(update);
    }
    if (this.closed) return;
    this.busy = false;
    const { view } = this;
    const passing = this.port.seat === null && (view.phase === 'cut' || view.phase === 'play');
    if (passing && view.turn !== view.seat) this.sitAt(view.turn);
    else this.refresh();
  }

  private async animate({ events, view }: Update): Promise<void> {
    this.view = view;
    this.awaiting = false;
    this.selected = null;
    this.status.textContent = '';
    this.controls.replaceChildren();
    const dealt = events.filter((event) => event.type === 'cardsDealt');
    for (const event of events) {
      if (this.closed) return;
      if (event.type === 'deckShuffled') await this.shuffle();
      else if (event.type === 'deckCut') await this.joinDeck(event.position);
      else if (event === dealt[0]) await this.dealCards(dealt);
      else if (event.type === 'cardPlayed') {
        this.trick = [...this.trick, event];
        await this.layout(380);
        await wait(300);
      } else if (event.type === 'trickWon') await this.collectTrick(event.seat);
    }
  }

  // ---- Sequências de animação ----

  private async poseDeck(pose: DeckPose, ms: number): Promise<void> {
    if (this.closed) return;
    this.deck = pose;
    await this.layout(ms);
  }

  private async shuffle(): Promise<void> {
    // Em rede, outra pessoa pode ter tocado em "Próxima mão".
    this.dialog.close();
    this.drawTable();
    this.status.textContent = `${this.name(this.view.dealer)} embaralha as cartas`;
    this.deckSize = this.view.deckCount;
    this.cutPosition = Math.floor(this.deckSize / 2);
    // As vazas da mão anterior voltam para o monte.
    await this.poseDeck({ kind: 'stack' }, 450);
    this.won = [0, 0];
    for (let round = 0; round < 2; round++) {
      await this.poseDeck({ kind: 'split' }, 240);
      await this.poseDeck({ kind: 'riffle' }, 220);
    }
    await this.poseDeck({ kind: 'stack' }, 120);
  }

  private async joinDeck(position: number): Promise<void> {
    await this.poseDeck({ kind: 'cut', position }, 200);
    await this.poseDeck({ kind: 'crossing', position }, 320);
    await this.poseDeck({ kind: 'joined', position }, 260);
  }

  private async dealCards(
    packets: Extract<TresseteEvent, { type: 'cardsDealt' }>[],
  ): Promise<void> {
    this.status.textContent = `${this.name(this.view.dealer)} dá as cartas`;
    this.deck = null;
    this.deal = new Map();
    // Todas chegam viradas para baixo; a mão só abre depois.
    this.concealed = true;
    const counts = Array.from({ length: SEATS }, () => 0);
    packets.forEach(({ seat, count }, packet) => {
      for (let i = 0; i < count; i++) {
        this.deal!.set(handKey(seat, counts[seat]!++), { index: this.deal!.size, packet });
      }
    });
    await this.layout(300);
    this.deal = null;
    this.concealed = this.port.hideHands;
  }

  private async collectTrick(winner: Seat): Promise<void> {
    this.status.textContent = `${this.name(winner)} levou a vaza`;
    this.trickWinner = winner;
    await this.layout(180);
    await wait(750);
    if (this.closed) return;
    this.trickWinner = null;
    this.gathering = true;
    await this.layout(220);
    if (this.closed) return;
    this.gathering = false;
    this.swept = this.trick.map((play) => play.card);
    this.trick = [];
    this.won[teamOf(winner)] += 1;
    await this.layout(380);
  }

  private tapCard(card: Card): void {
    if (this.busy || this.awaiting || this.concealed || !this.view.hand.includes(card)) return;
    if (!this.view.playable.includes(card)) {
      this.scene.shake(card);
      const lead = this.trick[0];
      if (lead) this.status.textContent = `Você tem ${SUIT_NAME[suitOf(lead.card)]}: siga o naipe`;
      return;
    }
    if (this.selected === card) {
      this.send({ type: 'play', card });
      return;
    }
    this.selected = card;
    this.status.textContent = 'Toque de novo para jogar';
    void this.layout();
  }

  // ---- Textos e controles ----

  private name(seat: Seat): string {
    return this.port.names[seat]!;
  }

  private teamName(team: Team): string {
    return `${this.name(team)} e ${this.name(team + 2)}`;
  }

  private drawTable(): void {
    const { view } = this;
    this.scoreBar.replaceChildren(
      ...([0, 1] as const).map((team) =>
        h(
          'div',
          { className: 'team' },
          h('span', {}, this.teamName(team)),
          h('b', {}, String(view.score[team])),
          h('small', {}, `${view.tricksWon[team]} ${view.tricksWon[team] === 1 ? 'vaza' : 'vazas'}`),
        ),
      ),
    );
    this.info.textContent = `Mão ${view.handNumber}, até ${view.target} pontos. Carteador: ${this.name(view.dealer)}`;
    this.drawPlates();
    this.controls.replaceChildren();
  }

  private drawPlates(): void {
    this.plates.forEach((plate, index) => {
      const seat = (this.view.seat + index + 1) % SEATS;
      const away = this.online[seat] === false;
      plate.textContent = this.name(seat);
      plate.classList.toggle('away', away);
      if (away) plate.append(h('small', {}, 'desconectado'));
    });
  }

  private refresh(): void {
    const { view } = this;
    this.drawTable();
    this.deck = null;
    if (view.phase === 'cut' || view.phase === 'play') this.dialog.close();
    if (view.phase === 'cut') this.showCut();
    else if (view.phase === 'play') this.showTurn();
    else this.showResult();
    void this.layout();
  }

  private showCut(): void {
    this.status.textContent = `${this.name(this.view.seat)}, corte o baralho`;
    this.deckSize = this.view.deckCount;
    if (this.view.turn !== this.view.seat) {
      this.status.textContent = `${this.name(this.view.turn)} corta o baralho`;
      this.deck = { kind: 'stack' };
      return;
    }
    this.deck = { kind: 'cut', position: this.cutPosition };
    const slider = h('input', {
      type: 'range', min: '1', max: String(this.view.deckCount - 1), value: String(this.cutPosition),
      ariaLabel: 'Posição do corte',
    });
    slider.addEventListener('input', () => {
      this.cutPosition = slider.valueAsNumber;
      void this.poseDeck({ kind: 'cut', position: this.cutPosition }, 120);
    });
    this.controls.append(
      slider,
      this.button('Cortar', () => this.send({ type: 'cut', position: this.cutPosition })),
    );
  }

  private showTurn(): void {
    const { seat, turn } = this.view;
    const whose = this.port.seat === null || turn !== seat ? `Vez de ${this.name(turn)}` : 'Sua vez';
    const lead = this.trick[0];
    const suit = lead && suitOf(lead.card);
    const hint = suit ? `naipe de ${SUIT_NAME[suit]} ${SUIT_SYMBOL[suit]}` : 'comece a vaza';
    this.status.textContent = `${whose}: ${hint}`;
    if (this.concealed) {
      this.controls.append(
        this.button('Ver minhas cartas', () => {
          this.concealed = false;
          this.refresh();
        }),
      );
    }
  }

  private showResult(): void {
    const { lastHand, winner, score } = this.view;
    if (!lastHand || this.dialog.open) return;
    this.status.textContent = '';
    const row = (team: Team) =>
      h(
        'tr',
        {},
        h('th', { scope: 'row' }, this.teamName(team)),
        h('td', {}, `${lastHand.points[team]}${THIRDS[lastHand.leftover[team]]}`),
        h('td', {}, String(score[team])),
      );
    const over = winner !== null;
    this.dialog.replaceChildren(
      h('h2', {}, over ? `${this.teamName(winner)} venceram!` : 'Fim da mão'),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Dupla'), h('th', {}, 'Nesta mão'), h('th', {}, 'Total'))),
        h('tbody', {}, row(0), row(1)),
      ),
      h('p', {}, `Última vaza (1 ponto): ${this.teamName(lastHand.lastTrickTeam)}. Terços que sobram não contam.`),
      this.button(over ? this.port.finishLabel : 'Próxima mão', () => {
        this.dialog.close();
        if (over) this.port.onFinish();
        else this.send({ type: 'nextHand' });
      }),
    );
    this.dialog.showModal();
  }

  private button(label: string, onclick: () => void): HTMLButtonElement {
    return h('button', { className: 'primary', type: 'button', onclick }, label);
  }

  // ---- Posições ----

  private layout(ms = MOVE_MS): Promise<void> {
    const { clientWidth: width, clientHeight: height } = this.board;
    const cardWidth = Math.round(Math.min(width * 0.19, height * 0.115, 96));
    const cardHeight = cardWidth * 1.4;
    this.scene.setCardWidth(cardWidth);
    this.board.style.setProperty('--hand-h', `${cardHeight * 1.2 + 16}px`);

    const { view } = this;
    const top = 96;
    /** Em telas deitadas o aviso e o botão ficam em uma linha só (ver style.css). */
    const promptHeight = height <= 480 ? 50 : 90;
    const center: Point = {
      x: width / 2,
      y: (top + height - cardHeight * 1.2 - promptHeight) / 2 + 10,
    };
    /** Lado da mesa visto por quem joga: 0 embaixo, 1 direita, 2 em cima, 3 esquerda. */
    const sideOf = (seat: Seat) => (seat - view.seat + SEATS) % SEATS;
    const seatPoints: Point[] = [
      { x: width / 2, y: height - cardHeight / 2 - 16 },
      { x: width - cardHeight * 0.2, y: center.y },
      { x: width / 2, y: top + cardHeight * 0.2 },
      { x: cardHeight * 0.2, y: center.y },
    ];
    const [right, across, left] = [this.plates[0]!, this.plates[1]!, this.plates[2]!];
    right.style.top = left.style.top = `${center.y - cardWidth - 32}px`;
    // Com pouca altura, o nome de quem está em frente vai para o lado das cartas dele.
    const beside = height < 600;
    across.classList.toggle('beside', beside);
    across.style.left = `${width / 2 + (beside ? cardWidth + 8 : 0)}px`;
    across.style.top = `${beside ? top : top + cardHeight * 0.45 + 6}px`;

    if (this.deck) {
      const firstPile = this.won[0] * SEATS;
      const pile = deckPlacements(this.deck, this.deckSize, center, cardWidth);
      return this.scene.render(
        pile.map((placement, i) => ({
          ...placement,
          from: i < firstPile ? wonKey(0, i) : wonKey(1, i - firstPile),
        })),
        ms,
      );
    }

    const placements = this.wonPlacements(seatPoints, cardWidth, cardHeight);
    for (let seat = 0; seat < SEATS; seat++) {
      const side = sideOf(seat);
      const base = seatPoints[side]!;
      const count = view.handCounts[seat]!;
      const own = side === 0;
      const vertical = side === 1 || side === 3;
      const step = own
        ? Math.min(cardWidth * 0.9, (width - cardWidth - 24) / Math.max(count - 1, 1))
        : cardWidth * 0.16;
      for (let i = 0; i < count; i++) {
        const offset = i - (count - 1) / 2;
        const card = own && !this.concealed ? view.hand[i]! : null;
        const key = handKey(seat, i);
        const dealt = this.deal?.get(key);
        placements.push({
          key: card ?? key,
          from: dealt
            ? deckKey(this.deckSize - 1 - dealt.index)
            : card
              ? key
              : seat === this.shown.seat
                ? this.shown.cards[i]
                : undefined,
          card,
          x: base.x + (vertical ? 0 : offset * step),
          y:
            base.y +
            (vertical ? offset * step : 0) +
            (own ? offset * offset * 0.5 : 0) -
            (card && card === this.selected ? cardHeight * 0.18 : 0),
          rotation: vertical ? 90 : own ? offset * 1.2 : 0,
          scale: own ? 1 : 0.5,
          ...(card && { look: this.lookOf(card) }),
          ...(dealt && { delay: dealt.index * 32 + dealt.packet * 90 }),
        });
      }
      if (own && !this.concealed) this.shown = { seat, cards: [...view.hand] };
    }

    const spread: Point[] = [
      { x: 0, y: cardHeight * 0.42 },
      { x: cardWidth * 0.7, y: 0 },
      { x: 0, y: -cardHeight * 0.42 },
      { x: -cardWidth * 0.7, y: 0 },
    ];
    this.trick.forEach(({ seat, card }, i) => {
      const side = sideOf(seat);
      const at = this.gathering ? { x: i * 2, y: i * -2 } : spread[side]!;
      placements.push({
        key: card,
        // A carta sai da ponta da mão fechada de quem jogou.
        from: handKey(seat, view.handCounts[seat]!),
        card,
        x: center.x + at.x,
        y: center.y + at.y,
        rotation: [2, -5, -3, 4][side]!,
        scale: seat === this.trickWinner ? 1.14 : 1,
      });
    });
    return this.scene.render(placements, ms);
  }

  /** Vazas ganhas: a dupla de quem joga junta ao lado do parceiro; a outra, abaixo do lugar à direita. */
  private wonPlacements(seats: Point[], cardWidth: number, cardHeight: number): Placement[] {
    const piles: Point[] = [
      { x: seats[2]!.x - cardWidth * 1.5, y: seats[2]!.y + cardHeight * 0.05 },
      { x: seats[1]!.x - cardWidth * 0.14, y: seats[1]!.y + cardWidth * 1.45 },
    ];
    return ([0, 1] as const).flatMap((team) => {
      const pile = piles[teamOf(this.view.seat) === team ? 0 : 1]!;
      const count = this.won[team] * SEATS;
      return Array.from({ length: count }, (_, i): Placement => ({
        key: wonKey(team, i),
        // Só as quatro últimas vieram da mesa agora; as chaves antigas não existem mais.
        from: this.swept[i - (count - SEATS)],
        card: null,
        x: pile.x,
        y: pile.y - i * 0.3,
        rotation: Math.floor(i / SEATS) % 2 ? 9 : -5,
        scale: 0.5,
      }));
    });
  }

  private lookOf(card: Card): Placement['look'] {
    // Fora da vez nada está bloqueado: a mão só não responde ao toque.
    if (this.view.playable.length === 0) return undefined;
    if (card === this.selected) return 'selected';
    return this.view.playable.includes(card) ? 'playable' : 'blocked';
  }
}
