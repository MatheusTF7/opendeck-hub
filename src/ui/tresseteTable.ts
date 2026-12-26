import { suitOf, type Card } from '../core/cards';
import { RuleError, type SeatUpdate } from '../core/match';
import type { PlayedCard, Seat } from '../core/table';
import type {
  Team,
  TresseteAction,
  TresseteEvent,
  TresseteView,
} from '../games/tressete/rules';
import { h, wait } from './dom';
import { CardScene, SUIT_NAME, SUIT_SYMBOL, type Placement, type Point } from './scene';
import { clearSession, saveSession, type Session } from './session';

const SEATS = 4;
const DECK_PILE = 10;
const THIRDS = ['', ' e ⅓', ' e ⅔'];

/** Mesa do tressete em um único aparelho: a visão gira para quem tem a vez. */
export class TresseteTable {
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
  private sweepTo: Seat | null = null;
  private selected: Card | null = null;
  private concealed = false;
  private dealing = false;
  private busy = false;
  private closed = false;
  private cutPosition = 20;

  constructor(
    root: HTMLElement,
    private readonly session: Session,
    private readonly onExit: () => void,
  ) {
    const exit = h('button', { className: 'exit', type: 'button', onclick: () => this.exit() }, 'Sair');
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
    this.view = session.match.viewFor(0);
    root.replaceChildren(this.board);
    saveSession(session);
    this.sitAt(this.view.turn);
    this.resize.observe(this.board);
  }

  private exit(): void {
    this.closed = true;
    this.unsubscribe();
    this.resize.disconnect();
    this.onExit();
  }

  private sitAt(seat: Seat): void {
    this.unsubscribe();
    this.unsubscribe = this.session.match.subscribe(seat, (update) => void this.animate(update));
    this.view = this.session.match.viewFor(seat);
    this.trick = this.view.trick;
    this.selected = null;
    this.concealed = this.session.hideHands && this.view.phase !== 'handOver';
    this.refresh();
  }

  private send(action: TresseteAction): void {
    if (this.busy) return;
    try {
      this.session.match.dispatch(this.view.seat, action);
    } catch (error) {
      if (!(error instanceof RuleError)) throw error;
      this.status.textContent = error.message;
      return;
    }
    if (this.view.phase === 'gameOver') clearSession();
    else saveSession(this.session);
  }

  private async animate({ events, view }: SeatUpdate<TresseteEvent, TresseteView>): Promise<void> {
    this.busy = true;
    this.view = view;
    this.selected = null;
    this.status.textContent = '';
    this.controls.replaceChildren();
    if (events.some((event) => event.type === 'cardsDealt')) {
      this.dealing = true;
      await this.layout();
      this.dealing = false;
    }
    for (const event of events) {
      if (this.closed) return;
      if (event.type === 'cardPlayed') {
        this.trick = [...this.trick, event];
        await this.layout();
        await wait(350);
      } else if (event.type === 'trickWon') {
        this.status.textContent = `${this.name(event.seat)} levou a vaza`;
        await wait(900);
        this.sweepTo = event.seat;
        await this.layout();
        this.sweepTo = null;
        this.trick = [];
      }
    }
    if (this.closed) return;
    this.busy = false;
    const playing = view.phase === 'cut' || view.phase === 'play';
    if (playing && (view.turn !== view.seat || view.phase === 'cut')) this.sitAt(view.turn);
    else this.refresh();
  }

  private tapCard(card: Card): void {
    if (this.busy || this.concealed || !this.view.hand.includes(card)) return;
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
    return this.session.names[seat]!;
  }

  private teamName(team: Team): string {
    return `${this.name(team)} e ${this.name(team + 2)}`;
  }

  private refresh(): void {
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
    this.plates.forEach((plate, index) => {
      plate.textContent = this.name((view.seat + index + 1) % SEATS);
    });
    this.controls.replaceChildren();

    if (view.phase === 'cut') this.showCut();
    else if (view.phase === 'play') this.showTurn();
    else this.showResult();
    void this.layout();
  }

  private showCut(): void {
    this.status.textContent = `${this.name(this.view.seat)}, corte o baralho`;
    const slider = h('input', {
      type: 'range', min: '1', max: String(this.view.deckCount - 1), value: String(this.cutPosition),
      ariaLabel: 'Posição do corte',
    });
    slider.addEventListener('input', () => {
      this.cutPosition = slider.valueAsNumber;
      void this.layout();
    });
    this.controls.append(
      slider,
      this.button('Cortar', () => this.send({ type: 'cut', position: this.cutPosition })),
    );
  }

  private showTurn(): void {
    const name = this.name(this.view.seat);
    const lead = this.trick[0];
    const suit = lead && suitOf(lead.card);
    const hint = suit ? `naipe de ${SUIT_NAME[suit]} ${SUIT_SYMBOL[suit]}` : 'comece a vaza';
    this.status.textContent = `Vez de ${name}: ${hint}`;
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
      this.button(over ? 'Voltar ao início' : 'Próxima mão', () => {
        this.dialog.close();
        if (over) this.exit();
        else this.send({ type: 'nextHand' });
      }),
    );
    this.dialog.showModal();
  }

  private button(label: string, onclick: () => void): HTMLButtonElement {
    return h('button', { className: 'primary', type: 'button', onclick }, label);
  }

  // ---- Posições ----

  private layout(): Promise<void> {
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
    const backScale = 0.5;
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
    const placements: Placement[] = [];

    if (view.phase === 'cut') {
      const lifted = Math.round((this.cutPosition / view.deckCount) * DECK_PILE);
      for (let i = 0; i < DECK_PILE; i++) {
        const isTop = i >= DECK_PILE - lifted;
        placements.push({
          key: `deck-${i}`,
          card: null,
          x: center.x + (isTop ? cardWidth * 0.6 : -cardWidth * 0.6),
          y: center.y - (isTop ? i - (DECK_PILE - lifted) : i) * 2,
        });
      }
    }

    for (let seat = 0; seat < SEATS; seat++) {
      const side = sideOf(seat);
      const base = seatPoints[side]!;
      const count = view.handCounts[seat]!;
      const own = side === 0;
      const step = own
        ? Math.min(cardWidth * 0.9, (width - cardWidth - 24) / Math.max(count - 1, 1))
        : cardWidth * 0.16;
      for (let i = 0; i < count; i++) {
        const offset = i - (count - 1) / 2;
        const card = own && !this.concealed ? view.hand[i]! : null;
        const vertical = side === 1 || side === 3;
        placements.push({
          key: card ?? `hand-${seat}-${i}`,
          card,
          x: base.x + (vertical ? 0 : offset * step),
          y:
            base.y +
            (vertical ? offset * step : 0) +
            (own ? offset * offset * 0.5 : 0) -
            (card && card === this.selected ? cardHeight * 0.18 : 0),
          rotation: vertical ? 90 : own ? offset * 1.2 : 0,
          scale: own ? 1 : backScale,
          ...(card && { look: this.lookOf(card) }),
          ...(this.dealing && {
            origin: center,
            delay: (Math.floor(i / 5) * SEATS + ((seat - view.turn + SEATS) % SEATS)) * 110 + (i % 5) * 20,
          }),
        });
      }
    }

    const spread: Point[] = [
      { x: 0, y: cardHeight * 0.42 },
      { x: cardWidth * 0.7, y: 0 },
      { x: 0, y: -cardHeight * 0.42 },
      { x: -cardWidth * 0.7, y: 0 },
    ];
    for (const { seat, card } of this.trick) {
      const side = sideOf(seat);
      const target =
        this.sweepTo === null
          ? { x: center.x + spread[side]!.x, y: center.y + spread[side]!.y }
          : seatPoints[sideOf(this.sweepTo)]!;
      placements.push({
        key: card,
        card,
        ...target,
        rotation: [2, -5, -3, 4][side]!,
        origin: seatPoints[side]!,
        ...(this.sweepTo !== null && { scale: 0.3, opacity: 0 }),
      });
    }
    return this.scene.render(placements);
  }

  private lookOf(card: Card): Placement['look'] {
    if (card === this.selected) return 'selected';
    return this.view.playable.includes(card) ? 'playable' : 'blocked';
  }
}
