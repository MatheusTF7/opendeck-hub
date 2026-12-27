import { buildDeck, suitOf, type Card } from '../core/cards';
import type { PlayedCard, Seat } from '../core/table';
import {
  defaultConfig,
  teamOf,
  type Team,
  type TresseteAction,
  type TresseteEvent,
  type TresseteView,
} from '../games/tressete/rules';
import { arenaSlots, slotCenter } from './arenaLayout';
import { BaseTable, handKey, type Geometry } from './baseTable';
import { preloadArt } from './cardArt';
import { h } from './dom';
import { SUIT_NAME, SUIT_SYMBOL, type Placement, type Point } from './scene';
import type { TablePort } from './table';

const wonKey = (team: Team, index: number) => `won-${team}-${index}`;
const THIRDS = ['', ' e ⅓', ' e ⅔'];

export class TresseteTable extends BaseTable<TresseteEvent, TresseteView, TresseteAction> {
  /** Vaza na tela; pode estar atrás do estado enquanto os eventos são animados. */
  private trick: PlayedCard[] = [];
  private trickWinner: Seat | null = null;
  private gathering = false;
  /** Vazas nos montes de cada dupla, e as cartas que acabaram de ir para lá. */
  private won: [number, number] = [0, 0];
  private swept: Card[] = [];
  private cutPosition = 20;

  constructor(root: HTMLElement, port: TablePort<TresseteEvent, TresseteView, TresseteAction>) {
    super(root, port);
    preloadArt(buildDeck(defaultConfig.ranks));
    this.start();
  }

  get isOver(): boolean {
    return this.view.phase === 'gameOver';
  }

  protected waitingFor({ phase, turn }: TresseteView): Seat | null {
    return phase === 'cut' || phase === 'play' ? turn : null;
  }

  protected turnNotice() {
    const { phase, handNumber, tricksWon: [ours, theirs] } = this.view;
    return phase === 'play' ? { key: `${handNumber}-${ours + theirs}` } : null;
  }

  protected async intro(): Promise<void> {
    if (this.view.phase === 'cut') await this.shuffle();
  }

  private get seats(): number {
    return this.view.handCounts.length;
  }

  protected reset(): void {
    this.trick = this.view.trick;
    this.won = [...this.view.tricksWon];
  }

  protected async play(events: TresseteEvent[]): Promise<void> {
    const dealt = events.filter((event) => event.type === 'cardsDealt');
    for (const event of events) {
      if (this.closed) return;
      if (event.type === 'deckShuffled') await this.shuffle();
      else if (event.type === 'deckCut') await this.joinDeck(event.position);
      else if (event === dealt[0]) {
        this.status.textContent = `${this.name(this.view.dealer)} dá as cartas`;
        await this.dealCards(dealt);
      } else if (event.type === 'cardPlayed') {
        this.trick = [...this.trick, event];
        await this.layout(380);
        await this.pause(300);
      } else if (event.type === 'trickWon') await this.collectTrick(event.seat);
    }
  }

  // ---- Sequências de animação ----

  private async shuffle(): Promise<void> {
    // Em rede, outra pessoa pode ter tocado em "Próxima mão".
    this.dialog.close();
    this.drawTable();
    this.status.textContent = `${this.name(this.view.dealer)} embaralha as cartas`;
    this.cutPosition = Math.floor(this.view.deckCount / 2);
    await this.shuffleDeck(this.view.deckCount);
  }

  /** As vazas da mão anterior voltam para o monte. */
  protected deckOrigins(): string[] {
    const first = this.won[0] * this.seats;
    return Array.from({ length: this.deckSize }, (_, i) =>
      i < first ? wonKey(0, i) : wonKey(1, i - first),
    );
  }

  protected override deckGathered(): void {
    this.won = [0, 0];
  }

  private async joinDeck(position: number): Promise<void> {
    this.beginDeal();
    await this.poseDeck({ kind: 'cut', position }, 200);
    await this.poseDeck({ kind: 'crossing', position }, 320);
    await this.poseDeck({ kind: 'joined', position }, 260);
  }

  private async collectTrick(winner: Seat): Promise<void> {
    this.status.textContent = `${this.name(winner)} levou a vaza`;
    this.trickWinner = winner;
    await this.layout(180);
    await this.pause(750);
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

  protected tap(id: string): void {
    const card = id as Card;
    if (this.busy || this.awaiting || this.concealed || !this.view.hand.includes(card)) return;
    // Fora da vez, a mão não responde.
    if (this.view.playable.length === 0) return;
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

  private teamName(team: Team): string {
    return this.seats === 2 ? this.name(team) : `${this.name(team)} e ${this.name(team + 2)}`;
  }

  protected override arenaTeam(seat: Seat): number {
    return teamOf(seat);
  }

  protected drawScore(): void {
    const { view } = this;
    this.scoreBar.replaceChildren(
      ...([0, 1] as const).map((team) =>
        h(
          'div',
          { className: `team team-${team}` },
          h('span', {}, this.teamName(team)),
          h('b', {}, String(view.score[team])),
          h('small', {}, `${view.tricksWon[team]} ${view.tricksWon[team] === 1 ? 'vaza' : 'vazas'}`),
        ),
      ),
    );
    this.info.textContent = `Mão ${view.handNumber}, até ${view.target} pontos. Carteador: ${this.name(view.dealer)}`;
  }

  protected drawPrompt(): void {
    const { phase } = this.view;
    if (phase === 'cut' || phase === 'play') this.dialog.close();
    if (phase === 'cut') this.showCut();
    else if (phase === 'play') this.showTurn();
    else this.showResult();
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
    if (this.concealed) this.controls.append(this.revealButton());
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
      h('h2', {}, over ? `${this.teamName(winner)} ${this.seats === 2 ? 'venceu' : 'venceram'}!` : 'Fim da mão'),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, this.seats === 2 ? 'Jogador' : 'Dupla'), h('th', {}, 'Nesta mão'), h('th', {}, 'Total'))),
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

  // ---- Posições ----

  protected place(geometry: Geometry): Placement[] {
    const { center, cardWidth, cardHeight, arena } = geometry;
    const placements = [
      ...this.wonPlacements(geometry),
      ...this.hands(geometry, {
        look: (card) => ({ look: this.lookOf(card), raise: card === this.selected ? 0.18 : 0 }),
      }),
    ];
    const spread: Point[] = [
      { x: 0, y: cardHeight * 0.42 },
      { x: cardWidth * 0.7, y: 0 },
      { x: 0, y: -cardHeight * 0.42 },
      { x: -cardWidth * 0.7, y: 0 },
    ];
    const width = arena ? Math.min(arena.width - 16, cardWidth * this.seats * 1.35) : 0;
    const height = arena ? Math.min(arena.height - 8, cardHeight * 1.12 + 22) : 0;
    const slots = arena ? arenaSlots({ x: center.x - width / 2, y: center.y - height / 2, width, height }, this.seats) : null;
    if (slots) this.drawArenaSlots(slots.map((rect, offset) => {
      const seat = (this.view.seat + offset) % this.seats;
      return { rect, text: this.port.seat === seat ? 'Você' : this.name(seat), active: seat === this.trickWinner };
    }));
    this.trick.forEach(({ seat, card }, i) => {
      const side = this.sideOf(seat);
      const at = this.gathering ? { x: i * 2, y: i * -2 } : spread[side]!;
      const slot = slots?.[(seat - this.view.seat + this.seats) % this.seats];
      const point = slot && !this.gathering ? slotCenter(slot) : { x: center.x + at.x, y: center.y + at.y };
      const scale = slot ? Math.min(0.95, (slot.width - 10) / cardWidth, (height - 26) / cardHeight) : 1;
      placements.push({
        key: card,
        // A carta sai da ponta da mão fechada de quem jogou.
        from: handKey(seat, this.view.handCounts[seat]!),
        card,
        ...point,
        rotation: slot ? 0 : [2, -5, -3, 4][side]!,
        scale: scale * (seat === this.trickWinner && !slot ? 1.14 : 1),
      });
    });
    return placements;
  }

  /**
   * Vazas ganhas, em dois montes: ao lado de quem está em frente e abaixo do lugar à direita.
   * O de quem joga fica junto do parceiro, que em mesa de 2 não existe: aí é o da direita.
   */
  private wonPlacements({ sides, cardWidth, cardHeight, arena }: Geometry): Placement[] {
    const piles: Point[] = [
      { x: sides[2].x - cardWidth * 1.5, y: sides[2].y + cardHeight * 0.05 },
      { x: sides[1].x - cardWidth * 0.14, y: sides[1].y + cardWidth * 1.45 },
    ];
    return ([0, 1] as const).flatMap((team) => {
      const across = (teamOf(this.view.seat) === team) === (this.seats === 4);
      const pile = arena ? { x: arena.x + arena.width * (team === 0 ? 0.25 : 0.75), y: arena.y } : piles[across ? 0 : 1]!;
      const count = this.won[team] * this.seats;
      return Array.from({ length: count }, (_, i): Placement => ({
        key: wonKey(team, i),
        // Só as da última vaza vieram da mesa agora; as chaves antigas não existem mais.
        from: this.swept[i - (count - this.seats)],
        card: null,
        x: pile.x,
        y: pile.y - i * 0.3,
        rotation: Math.floor(i / this.seats) % 2 ? 9 : -5,
        scale: arena ? 0 : 0.5,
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
