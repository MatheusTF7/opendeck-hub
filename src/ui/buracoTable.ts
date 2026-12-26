import { buildDeck, RANKS, rankOf, isJoker, sortCards, type Card } from '../core/cards';
import { layMeld } from '../core/laidMelds';
import { neighbor, type Seat } from '../core/table';
import {
  isCanasta,
  meldPoints,
  meldRules,
  teamOf,
  type BuracoAction,
  type BuracoEvent,
  type BuracoView,
  type Team,
  type TeamResult,
} from '../games/buraco/rules';
import { BaseTable, handKey, type Geometry, type HandPose } from './baseTable';
import { flowMelds, PILE_SCALE, zones, type Rect, type Zones } from './buracoLayout';
import { preloadArt } from './cardArt';
import { deckKey } from './deck';
import { h } from './dom';
import { cardText, type Placement, type Point } from './scene';
import type { TablePort } from './table';

const STOCK_TAP = 'stock';
const PILE_TAP = 'pile';
const meldTap = (index: number) => `meld-${index}`;
/** O monte tem dezenas de cartas, mas só estas são desenhadas. */
const STOCK_SHOWN = 14;
const stockKey = (index: number) => `stock-${index}`;
const mortoKey = (morto: number, index: number) => `morto-${morto}-${index}`;
/** Com o sinal de menos de verdade, da largura de um algarismo. */
const points = (value: number) => String(value).replace('-', '−');
const OTHER_HAND = 0.32;
const HAND_STEP = 0.29;

export class BuracoTable extends BaseTable<BuracoEvent, BuracoView, BuracoAction> {
  private picked: Card[] = [];
  private byRank = false;
  /** Quem está agindo na animação: as cartas novas da mesa saem da mão dele. */
  private source: Seat | null = null;
  /** De onde vieram as cartas que entraram por último em uma mão. */
  private incoming: { seat: Seat; keys: string[] } | null = null;
  private mortoAsStock = false;
  private lastKeys: string[] = [];
  private areas: Zones | null = null;
  private readonly tags = h('div', { className: 'tags' });

  constructor(root: HTMLElement, port: TablePort<BuracoEvent, BuracoView, BuracoAction>) {
    super(root, port);
    this.board.classList.add('buraco');
    this.board.append(this.tags);
    preloadArt(buildDeck(RANKS, 1, true));
    this.start();
  }

  get isOver(): boolean {
    return this.view.phase === 'gameOver';
  }

  protected waitingFor({ phase, turn }: BuracoView): Seat | null {
    return phase === 'draw' || phase === 'play' ? turn : null;
  }

  private get myTurn(): boolean {
    return this.waitingFor(this.view) === this.view.seat;
  }

  private get team(): Team {
    return teamOf(this.view.seat);
  }

  protected async intro(): Promise<void> {
    const { phase, round, pileCount, handCounts, melds } = this.view;
    const untouched = pileCount === 0 && melds.flat().length === 0;
    if (round === 1 && phase === 'draw' && untouched && new Set(handCounts).size === 1) {
      await this.startRound();
    }
  }

  protected reset(): void {
    this.picked = [];
    this.source = null;
    this.incoming = null;
  }

  // ---- Animações ----

  protected async play(events: BuracoEvent[]): Promise<void> {
    this.source = null;
    this.incoming = null;
    // Quem está escolhendo cartas enquanto outro joga não perde a escolha.
    this.picked = this.picked.filter((card) => this.view.hand.includes(card));
    const final = this.view;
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
          this.incoming = { seat: event.seat, keys: [stockKey(final.stockCount)] };
          await this.layout(380);
          break;
        case 'tookPile':
          this.source = event.seat;
          this.status.textContent = `${this.name(event.seat)} pegou o lixo`;
          if (next === 'melded') {
            // Primeiro a carta de cima entra no jogo; depois o resto vai para a mão.
            const rest = event.cards.slice(0, -1);
            await this.stage(final, {
              pile: rest.slice(-2),
              pileCount: rest.length,
              handCounts: this.withCount(final, event.seat, Math.max(final.handCounts[event.seat]! - rest.length, 0)),
              hand: final.hand.filter((card) => !rest.includes(card)),
            });
            this.incoming = { seat: event.seat, keys: rest };
          } else this.incoming = { seat: event.seat, keys: event.cards };
          await this.layout(420);
          await this.pause(300);
          break;
        case 'melded':
          this.source = event.seat;
          if (emptied) await this.stage(final, this.beforeMorto(final, event.seat));
          else await this.layout(420);
          if (event.canasta) await this.announce(`${this.name(event.seat)} fechou uma canastra!`, 900);
          break;
        case 'opened':
          this.drawTable();
          await this.announce(`${this.name(event.seat)} saiu do emburricado com ${event.points} pontos!`, 1_500);
          break;
        case 'pickedUp':
          this.drawTable();
          this.status.textContent = `${this.name(event.seat)} levantou as cartas. Agora a saída pede ${event.opening} pontos`;
          // Na própria mão, cada carta volta com o próprio elemento.
          if (event.seat !== final.seat) this.incoming = { seat: event.seat, keys: event.cards };
          await this.layout(420);
          await this.pause(1_500);
          break;
        case 'fino':
          this.drawTable();
          await this.announce(`${this.name(event.seat)} está de fino!`, 1_300);
          break;
        case 'discarded':
          this.source = event.seat;
          if (emptied) await this.stage(final, this.beforeMorto(final, event.seat));
          else await this.layout(380);
          break;
        case 'tookMorto':
          this.status.textContent = `${this.name(event.seat)} pegou o morto`;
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
          this.status.textContent = 'O monte acabou: um morto entra no lugar';
          this.mortoAsStock = true;
          await this.layout(500);
          this.mortoAsStock = false;
          await this.pause(700);
          break;
        case 'roundEnded': {
          const { winner } = event.result;
          this.drawTable();
          this.status.textContent =
            winner === null ? 'As cartas acabaram' : this.wentOut(winner, event.result.atOnce);
          await this.layout();
          await this.pause(1_800);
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

  /** No começo da rodada, cada dupla emburricada é avisada para todos. */
  private async announceBuried(): Promise<void> {
    const { buried, opening, handCounts } = this.view;
    this.drawTable();
    for (const team of [0, 1] as const) {
      if (!buried[team] || this.closed) continue;
      // Com um aparelho só, a mesa é de todos: vale o nome.
      const own = this.port.seat !== null && team === this.team;
      const alone = handCounts.length === 2;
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
    this.drawTable();
    this.status.textContent = `${this.name(view.dealer)} embaralha as cartas`;
    const total = [...view.handCounts, ...view.mortos].reduce((sum, count) => sum + count, 0);
    await this.shuffleDeck(total + STOCK_SHOWN);
    if (this.closed) return;
    this.status.textContent = `${this.name(view.dealer)} dá as cartas`;
    const seats = view.handCounts.length;
    let seat = view.dealer;
    await this.dealCards(
      view.handCounts.map(() => {
        seat = neighbor(seat, seats, view.direction);
        return { seat, count: view.handCounts[seat]! };
      }),
    );
  }

  protected deckOrigins(): string[] {
    return this.lastKeys;
  }

  protected override deckGathered(): void {
    this.lastKeys = [];
    this.tags.replaceChildren();
  }

  // ---- Jogadas ----

  protected override get sortable(): boolean {
    return true;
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
    if (phase === 'play') return this.picked;
    const top = pile.at(-1);
    return phase === 'draw' && closedPile && top ? [top, ...this.picked] : [];
  }

  private accepts(meld: number): boolean {
    const { offered } = this;
    const { cards } = this.view.melds[this.team][meld]!;
    return this.myTurn && offered.length > 0 && layMeld([...cards, ...offered], meldRules(this.view)) !== null;
  }

  private layDown(meld?: number): void {
    const cards = this.picked;
    const type = this.view.phase === 'draw' ? 'take' : 'meld';
    this.send({ type, cards, ...(meld !== undefined && { meld }) });
  }

  protected tap(id: string): void {
    if (this.busy || this.awaiting || this.concealed) return;
    const { hand, melds, closedPile } = this.view;
    if (id === STOCK_TAP) return this.send({ type: 'draw' });
    if (id === PILE_TAP) {
      if (!closedPile) return this.send({ type: 'take' });
      if (layMeld(this.offered, meldRules(this.view))) return this.layDown();
      this.status.textContent = 'Escolha cartas que combinem com a de cima';
      return;
    }
    const meld = melds[this.team].findIndex((_, index) => meldTap(index) === id);
    if (meld >= 0) {
      if (this.accepts(meld)) this.layDown(meld);
      return;
    }
    const card = id as Card;
    if (!hand.includes(card)) return;
    this.picked = this.picked.includes(card)
      ? this.picked.filter((other) => other !== card)
      : [...this.picked, card];
    this.refresh();
  }

  // ---- Textos e controles ----

  private teamName(team: Team): string {
    return this.view.handCounts.length === 2
      ? this.name(team)
      : `${this.name(team)} e ${this.name(team + 2)}`;
  }

  protected override plateText(seat: Seat): string {
    const count = this.view.handCounts[seat]!;
    // O aviso vem antes: em tela estreita, é o nome que pode ser cortado.
    return this.isFino(seat) ? `De fino: ${this.name(seat)}` : `${this.name(seat)} · ${count}`;
  }

  protected override drawTable(): void {
    super.drawTable();
    for (let seat = 0; seat < this.view.handCounts.length; seat++) {
      const side = this.sideOf(seat);
      if (side > 0) this.plates[side - 1]!.classList.toggle('fino', this.isFino(seat));
    }
  }

  private isFino(seat: Seat): boolean {
    return this.view.handCounts[seat] === 1 && this.waitingFor(this.view) !== null;
  }

  private mark(team: Team): string {
    const { buried, tookMorto } = this.view;
    if (buried[team]) return 'emburricado';
    return tookMorto[team] ? 'com morto' : '';
  }

  /** Pontos na mesa na tentativa de sair do emburricado; null se não há uma em andamento. */
  private get attempt(): number | null {
    const melds = this.view.melds[this.team];
    return this.view.buried[this.team] && melds.length > 0 ? meldPoints(melds) : null;
  }

  protected drawScore(): void {
    const { view } = this;
    this.scoreBar.replaceChildren(
      ...([0, 1] as const).map((team) =>
        h(
          'div',
          { className: `team${view.buried[team] ? ' buried' : ''}` },
          h('span', {}, this.teamName(team)),
          h('b', {}, points(view.score[team])),
          h('small', {}, this.mark(team)),
        ),
      ),
    );
    this.info.textContent = `Rodada ${view.round}, até ${view.target} pontos. Monte: ${view.stockCount}`;
  }

  protected drawPrompt(): void {
    if (this.waitingFor(this.view) === null) return this.showResult();
    this.dialog.close();
    const { phase, turn } = this.view;
    if (this.concealed) {
      this.status.textContent = `Vez de ${this.name(turn)}`;
      this.controls.append(this.revealButton());
      return;
    }
    if (!this.myTurn) {
      this.status.textContent = `Esperando ${this.name(turn)} ${phase === 'draw' ? 'comprar' : 'jogar'}`;
    } else if (phase === 'draw') this.showDraw();
    else this.showPlay();
    if (this.picked.length === 0) {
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

  private get someMeldAccepts(): boolean {
    return this.view.melds[this.team].some((_, index) => this.accepts(index));
  }

  private showDraw(): void {
    const { canTakePile, closedPile, pile, seat } = this.view;
    const you = this.isFino(seat) ? 'Você está de fino' : 'Sua vez';
    this.controls.append(this.button('Monte', () => this.send({ type: 'draw' })));
    if (!canTakePile) {
      this.status.textContent = `${you}: compre do monte`;
    } else if (!closedPile) {
      this.status.textContent = `${you}: monte ou lixo?`;
      this.controls.append(this.button('Lixo', () => this.send({ type: 'take' })));
    } else {
      const top = cardText(pile.at(-1)!);
      const forms = layMeld(this.offered, meldRules(this.view)) !== null;
      if (forms) this.controls.append(this.button('Pegar o lixo', () => this.layDown()));
      this.status.textContent = forms
        ? `Baixar com ${top} e pegar o lixo?`
        : this.someMeldAccepts
          ? `Compre, ou use ${top} no jogo marcado`
          : `Compre, ou junte cartas ao ${top}`;
    }
  }

  private showPlay(): void {
    const { picked, attempt } = this;
    const { buried, opening } = this.view;
    const forms = layMeld(picked, meldRules(this.view)) !== null;
    const accepted = this.someMeldAccepts;
    if (forms) this.controls.append(this.button('Baixar jogo', () => this.layDown()));
    const [only] = picked;
    if (attempt !== null) {
      if (picked.length === 0) this.controls.append(this.button('Levantar', () => this.send({ type: 'pickUp' }), 'secondary'));
    } else if (picked.length === 1) {
      this.controls.append(this.button('Descartar', () => this.send({ type: 'discard', card: only! })));
    }
    this.status.textContent =
      picked.length === 0
        ? attempt !== null
          ? `Saída: ${attempt} de ${opening[this.team]} pontos. Baixe mais ou levante as cartas`
          : buried[this.team]
            ? `Emburricado: baixe ${opening[this.team]} pontos em jogos, ou descarte`
            : 'Baixe jogos ou descarte uma carta'
        : accepted
          ? 'Toque no jogo marcado para juntar'
          : forms
            ? 'Essas cartas formam um jogo'
            : picked.length === 1 && attempt === null
              ? `Descartar ${cardText(only!)}?`
              : 'Ainda não formam um jogo';
  }

  private showResult(): void {
    const { last, score, winner } = this.view;
    if (!last || this.dialog.open) return;
    this.status.textContent = '';
    const over = winner !== null;
    const title = over
      ? `${this.teamName(winner)} ${this.view.handCounts.length === 2 ? 'venceu' : 'venceram'}!`
      : last.winner === null
        ? 'As cartas acabaram'
        : this.wentOut(last.winner, last.atOnce);
    const row = (label: string, values: [number, number]) =>
      h('tr', {}, h('th', { scope: 'row' }, label), ...values.map((value) => h('td', {}, points(value))));
    const part = (label: string, key: keyof TeamResult) =>
      row(label, [last.teams[0][key], last.teams[1][key]]);
    this.dialog.replaceChildren(
      h('h2', {}, title),
      h(
        'table',
        {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Pontos'), h('th', {}, this.teamName(0)), h('th', {}, this.teamName(1)))),
        h(
          'tbody',
          {},
          part('Cartas na mesa', 'cards'),
          part('Canastras', 'canastas'),
          part('Batida', 'goingOut'),
          part('Cartas na mão', 'hand'),
          part('Quedas', 'falls'),
          part('Rodada', 'total'),
          row('Total', score),
        ),
      ),
      this.button(over ? this.port.finishLabel : 'Próxima rodada', () => {
        this.dialog.close();
        if (over) this.port.onFinish();
        else this.send({ type: 'nextRound' });
      }),
    );
    this.dialog.showModal();
  }

  // ---- Posições ----

  private rowLength({ width, cardWidth }: Pick<Geometry, 'width' | 'cardWidth'>): number {
    return Math.floor((width - cardWidth - 20) / (cardWidth * HAND_STEP)) + 1;
  }

  protected override measure(): Geometry {
    const { clientWidth: width, clientHeight: height } = this.board;
    const cardWidth = Math.round(Math.min(width * 0.19, height * 0.115, 96));
    const cardHeight = cardWidth * 1.4;
    this.scene.setCardWidth(cardWidth);
    const rows = Math.ceil(Math.max(this.view.hand.length, 1) / this.rowLength({ width, cardWidth }));
    const handHeight = cardHeight * (1.2 + (rows - 1) * 0.42) + 12;
    this.board.style.setProperty('--hand-h', `${handHeight}px`);
    const bottom = height - handHeight - (height <= 480 ? 54 : 92);
    const { players, piles } = (this.areas = zones(width, bottom, cardWidth));

    const spot = (third: number): Point => ({
      x: players.x + (players.width * (third + 0.5)) / 3,
      y: players.y + cardHeight * OTHER_HAND * 0.5 + 2,
    });
    const spots = { 1: spot(2), 2: spot(1), 3: spot(0) } as const;
    ([1, 2, 3] as const).forEach((side) => {
      Object.assign(this.plates[side - 1]!.style, {
        left: `${spots[side].x}px`,
        right: 'auto',
        translate: '-50% 0',
        top: `${players.y + cardHeight * OTHER_HAND + 4}px`,
        maxWidth: `${players.width / 3 - 4}px`,
      });
    });
    return {
      width,
      height,
      cardWidth,
      cardHeight,
      center: { x: width / 2, y: piles.y + piles.height / 2 },
      sides: [{ x: width / 2, y: height - cardHeight / 2 - 12 }, spots[1], spots[2], spots[3]],
    };
  }

  /** A mão deste lugar em uma ou mais fileiras; as outras, pequenas, no alto. */
  protected override handPose(geometry: Geometry, seat: Seat, count: number): HandPose {
    const { width, cardWidth, cardHeight, sides } = geometry;
    const base = sides[this.sideOf(seat)];
    if (seat !== this.view.seat) {
      const step = Math.min(cardWidth * 0.08, (width * 0.2) / Math.max(count, 1));
      return (index) => ({
        x: base.x + (index - (count - 1) / 2) * step,
        y: base.y,
        rotation: 0,
        scale: OTHER_HAND,
      });
    }
    const rows = Math.max(Math.ceil(count / this.rowLength(geometry)), 1);
    const perRow = Math.ceil(count / rows);
    return (index) => {
      const row = Math.floor(index / perRow);
      const inRow = Math.min(perRow, count - row * perRow);
      const step = Math.min(cardWidth * 0.9, (width - cardWidth - 20) / Math.max(inRow - 1, 1));
      return {
        x: base.x + ((index % perRow) - (inRow - 1) / 2) * step,
        y: base.y - (rows - 1 - row) * cardHeight * 0.42,
        rotation: 0,
        scale: 1,
      };
    };
  }

  protected place(geometry: Geometry): Placement[] {
    const { view, incoming } = this;
    const { theirs, ours, piles } = this.areas!;
    this.tags.replaceChildren();
    const other: Team = this.team === 0 ? 1 : 0;
    const first = view.handCounts.map((count, seat) =>
      incoming?.seat === seat ? count - incoming.keys.length : count,
    );
    const placements = [
      ...this.meldPlacements(other, theirs, geometry),
      ...this.meldPlacements(this.team, ours, geometry),
      ...this.pilePlacements(piles, geometry),
      ...this.hands(geometry, {
        look: (card) =>
          this.picked.includes(card) ? { look: 'selected', raise: 0.16 } : { look: 'playable' },
        origin: (seat, index, card) => {
          if (incoming?.seat !== seat) return undefined;
          // Na própria mão, a ordem na tela pode ser outra: vale a ordem em que as cartas chegaram.
          const arrived = card ? view.hand.indexOf(card) : index;
          return incoming.keys[arrived - first[seat]!];
        },
      }),
    ];
    this.lastKeys = placements.map((placement) => placement.key);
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

  private meldPlacements(team: Team, area: Rect, { cardWidth }: Geometry): Placement[] {
    const melds = this.view.melds[team];
    if (melds.length === 0) {
      this.tag(`Jogos de ${this.teamName(team)}`, { x: area.x, y: area.y + area.height / 2 - 9 }, 'owner');
      return [];
    }
    const own = team === this.team;
    const { scale, step, visible, starts } = flowMelds(melds.map((meld) => meld.cards.length), area, cardWidth);
    const known = new Set(this.lastKeys);
    let fresh = 0;
    return melds.flatMap((meld, index) => {
      const { cards, wilds } = meld;
      const start = starts[index]!;
      const target = own && !this.busy && !this.concealed && this.accepts(index);
      if (isCanasta(meld, this.view)) {
        const clean = wilds.length === 0;
        const height = cardWidth * scale * 1.4;
        // Cobre só os naipes, que na canastra se repetem; os valores ficam à vista.
        const size = Math.min(18, height * 0.32);
        this.tag(
          `${clean ? 'Limpa' : 'Suja'} ${cards.length}`,
          { x: start.x - (cardWidth * scale) / 2 + 2, y: start.y - height / 2 + height * visible - size },
          clean ? 'clean' : '',
          size,
        );
      }
      return cards.map((card, i): Placement => ({
        key: card,
        from: known.has(card) ? undefined : this.fromSource(fresh++),
        card,
        x: start.x + i * step,
        y: start.y,
        scale,
        ...(target && { look: 'target' as const, tap: meldTap(index) }),
      }));
    });
  }

  private pilePlacements(area: Rect, { cardWidth }: Geometry): Placement[] {
    const { view } = this;
    const active = this.myTurn && !this.concealed && !this.busy && view.phase === 'draw';
    const scale = Math.min(PILE_SCALE, (area.height - 6) / (cardWidth * 1.4));
    const w = cardWidth * scale;
    const y = area.y + area.height / 2;
    const placements: Placement[] = [];

    const shown = Math.min(view.stockCount, STOCK_SHOWN);
    for (let i = 0; i < shown; i++) {
      placements.push({
        key: stockKey(view.stockCount - shown + i),
        from: this.mortoAsStock ? mortoKey(0, i) : deckKey(i),
        card: null,
        x: area.x + w / 2,
        y: y - i * 0.4,
        scale,
        ...(i === shown - 1 && active && { tap: STOCK_TAP, label: 'Comprar do monte' }),
      });
    }

    const small = scale * 0.55;
    let used = shown;
    view.mortos.forEach((count, morto) => {
      for (let i = 0; i < count; i++) {
        placements.push({
          key: mortoKey(morto, i),
          from: deckKey(used++),
          card: null,
          x: area.x + w + 8 + (cardWidth * small) / 2,
          y: y + (morto === 0 ? 1 : -1) * w * 0.38 - i * 0.2,
          // Atravessados, como na mesa, para não confundir com o monte.
          rotation: 90,
          scale: small,
        });
      }
    });

    const left = area.x + w + 8 + (view.mortoCount > 0 ? cardWidth * small * 1.4 + 10 : 4);
    const room = area.x + area.width - left - w;
    const count = view.pile.length;
    const step = view.closedPile ? 0 : Math.min(w * 0.42, room / Math.max(count - 1, 1));
    view.pile.forEach((card, i) => {
      placements.push({
        key: card,
        from: this.fromSource(0),
        card,
        x: left + w / 2 + i * step,
        y,
        scale,
        ...(active && view.canTakePile && { look: 'playable' as const, tap: PILE_TAP }),
      });
    });
    if (count > 0) {
      this.tag(`Lixo ${view.pileCount}`, { x: left + 2, y: y + w * 0.7 - 16 });
    }
    return placements;
  }
}
