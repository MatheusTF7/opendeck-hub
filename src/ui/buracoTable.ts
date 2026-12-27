import { buildDeck, RANKS, rankOf, isJoker, sortCards, type Card } from '../core/cards';
import { layMeld } from '../core/laidMelds';
import { dealOrder } from '../core/deal';
import type { Seat } from '../core/table';
import { meldOrder } from '../games/buraco/meldInfo';
import {
  isCanasta,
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
import { BaseTable, handKey, type Geometry, type HandPose } from './baseTable';
import { BuracoInspector, meldName } from './buracoInspector';
import {
  chooseMeldStyle,
  currentMeldStyle,
  FOOT,
  isWide,
  layPiles,
  MELD_STYLES,
  OUTSIDE_LARGEST,
  outsideLayout,
  outsideView,
  packMelds,
  tableLayout,
  VERY_LOW,
  type Field,
  type LaidPiles,
  type MeldStyle,
  type Rect,
  type Side,
  type TableLayout,
} from './buracoLayout';
import { preloadArt } from './cardArt';
import { deckKey } from './deck';
import { h } from './dom';
import { cardText, type Placement, type Point } from './scene';
import type { TablePort } from './table';
import { checkField, optionsField } from './tableMenu';

const STOCK_TAP = 'stock';
const PILE_TAP = 'pile';
/** O monte tem dezenas de cartas, mas só estas são desenhadas. */
const STOCK_SHOWN = 14;
const stockKey = (index: number) => `stock-${index}`;
const mortoKey = (morto: number, index: number) => `morto-${morto}-${index}`;
/** Com o sinal de menos de verdade, da largura de um algarismo. */
const points = (value: number) => String(value).replace('-', '−');
/** Se escolher uma carta destaca os jogos em que ela entra. Só vale neste aparelho. */
const FOCUS_KEY = 'buraco-focus';
/** A mesa com alguém sentado na frente, vista de longe. */
const OUTSIDE_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">' +
  '<path d="M7 9h10l4 9H3z" stroke-linejoin="round"/><circle cx="12" cy="4.5" r="2"/></svg>';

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
  private incoming: { seat: Seat; keys: string[] } | null = null;
  private mortoAsStock = false;
  private lastKeys: string[] = [];
  private table: TableLayout | null = null;
  private piles: LaidPiles | null = null;
  private readonly tags = h('div', { className: 'tags' });
  private readonly rim = h('div', { className: 'rim' });
  /** A de quem joga e, da esquerda para a direita, as dos adversários. */
  private readonly zones = [createZone(), createZone(), createZone()] as const;
  /** Tudo o que se inclina na visão de fora. */
  private readonly world = h('div', { className: 'world' });
  /** Um botão por jogo da mesa, por cima das cartas dele. */
  private readonly meldButtons: HTMLButtonElement[] = [];
  private readonly meldLayer = h('div', { className: 'meld-layer' });
  private meldsShown = 0;
  private meldStyle = currentMeldStyle();
  private focusing = readSaved(FOCUS_KEY) !== 'off';
  private outside = false;
  private readonly outsideButton = h('button', { className: 'exit', type: 'button', onclick: () => this.toggleOutside() });
  private readonly inspector = new BuracoInspector(() => ({
    view: this.view,
    hand: this.concealed ? [] : this.ownHand(),
    teamName: (team) => this.teamName(team),
    notice: this.myTurn ? 'É a sua vez' : '',
  }));
  /** O que os outros baixaram desde a última vez de quem vê a mesa. */
  private readonly recent = new Set<Card>();
  /** Cartas que já estavam em jogos baixados na última vez que a mesa foi desenhada. */
  private melded = new Set<Card>();

  constructor(root: HTMLElement, port: TablePort<BuracoEvent, BuracoView, BuracoAction>) {
    super(root, port);
    this.board.classList.add('buraco');
    this.scene.element.before(this.world);
    this.world.append(this.rim, ...this.zones.map(({ element }) => element), ...this.plates, this.scene.element, this.meldLayer, this.tags, this.dropMark);
    this.outsideButton.innerHTML = OUTSIDE_ICON;
    this.outsideButton.ariaLabel = this.outsideButton.title = 'Ver a mesa de fora';
    this.menu.button.before(this.outsideButton);
    this.menu.button.classList.add('last');
    this.addOptions();
    this.board.append(this.inspector.dialog);
    preloadArt(buildDeck(RANKS, 1, true));
    this.start();
  }

  /** No menu, o que só esta mesa tem. "Sair" vai para lá: o canto fica para a visão de fora. */
  private addOptions(): void {
    const { dialog, extras } = this.menu;
    const focus = checkField('Destacar onde a carta escolhida entra', 'buraco-focus', (on) => {
      this.focusing = on;
      writeSaved(FOCUS_KEY, on ? 'on' : 'off');
      void this.layout();
    });
    focus.input.checked = this.focusing;
    extras.append(
      optionsField('Jogos na mesa', 'meld-style', MELD_STYLES, this.meldStyle, (style) => {
        chooseMeldStyle(style);
        this.meldStyle = style;
        void this.layout();
      }),
      focus.field,
    );
    dialog.querySelector('h2')!.after(this.info);
    dialog.append(
      h('button', {
        className: 'secondary',
        type: 'button',
        onclick: () => {
          dialog.close();
          this.port.onExit();
        },
      }, 'Sair da partida'),
    );
  }

  get isOver(): boolean {
    return this.view.phase === 'gameOver';
  }

  protected waitingFor({ phase, turn, asked }: BuracoView): Seat | null {
    if (phase !== 'draw' && phase !== 'play') return null;
    return asked === 'waiting' ? partnerOf(turn) : turn;
  }

  private get myTurn(): boolean {
    // Responder ao parceiro não é ter a vez.
    return this.view.turn === this.view.seat && this.waitingFor(this.view) === this.view.seat;
  }

  private get team(): Team {
    return this.teamAt(this.view.seat);
  }

  private teamAt(seat: Seat): Team {
    return teamOf(seat, this.view.handCounts.length);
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
    }
  }

  protected reset(): void {
    this.picked = [];
    this.recent.clear();
    this.source = null;
    this.incoming = null;
    this.inspector.close();
  }

  protected override refresh(): void {
    super.refresh();
    this.inspector.refresh();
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
          this.recent.clear();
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
          if (event.seat !== final.seat) event.cards.forEach((card) => this.recent.add(card));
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
          await this.announce(`${this.name(event.seat)} está de fino!`, 1_300);
          break;
        case 'discarded':
          this.source = event.seat;
          if (event.seat === final.seat) this.recent.clear();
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
    return !this.outside;
  }

  /** Encerrar uma tentativa de sair custa pontos: aí, só pelo botão, que avisa. */
  protected override dropArea(): Rect | null {
    return this.myTurn && this.view.phase === 'play' && this.attempt === null ? this.piles!.pileRect : null;
  }

  protected override drop(card: Card): void {
    this.send({ type: 'discard', card });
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
    const { cards } = this.view.melds[this.team]![meld]!;
    return this.myTurn && offered.length > 0 && layMeld([...cards, ...offered], meldRules(this.view)) !== null;
  }

  private layDown(meld?: number): void {
    const cards = this.picked;
    const type = this.view.phase === 'draw' ? 'take' : 'meld';
    this.send({ type, cards, ...(meld !== undefined && { meld }) });
  }

  protected tap(id: string): void {
    if (this.busy || this.awaiting || this.concealed || this.outside) return;
    const { hand, closedPile } = this.view;
    if (id === STOCK_TAP) return this.send({ type: 'draw' });
    if (id === PILE_TAP) {
      if (!closedPile) return this.send({ type: 'take' });
      if (layMeld(this.offered, meldRules(this.view))) return this.layDown();
      this.status.textContent = 'Escolha cartas que combinem com a de cima';
      return;
    }
    const card = id as Card;
    if (!hand.includes(card)) return;
    this.picked = this.picked.includes(card)
      ? this.picked.filter((other) => other !== card)
      : [...this.picked, card];
    this.refresh();
  }

  /** Um jogo que pode receber as cartas as recebe; qualquer outro abre para ser visto de perto. */
  private tapMeld(team: Team, meld: number): void {
    if (!this.takes(team, meld)) this.inspector.open({ team, meld });
    else if (!this.awaiting) this.layDown(meld);
  }

  /** Um toque neste jogo faz uma jogada. */
  private takes(team: Team, meld: number): boolean {
    return team === this.team && !this.busy && !this.concealed && !this.outside && this.accepts(meld);
  }

  /** Se as cartas escolhidas entram em um jogo, de qualquer um; null se não é hora de destacar. */
  private fits(team: Team, meld: number): boolean | null {
    if (!this.focusing || this.picked.length === 0 || this.concealed || this.busy) return null;
    const { cards } = this.view.melds[team]![meld]!;
    const chosen = this.myTurn && team === this.team ? this.offered : this.picked;
    return layMeld([...cards, ...chosen], meldRules(this.view)) !== null;
  }

  private toggleOutside(): void {
    this.outside = !this.outside;
    this.outsideButton.ariaPressed = String(this.outside);
    if (this.busy) void this.layout(500);
    else {
      this.drawTable();
      this.drawPrompt();
      void this.layout(500);
    }
  }

  // ---- Textos e controles ----

  private teamName(team: Team): string {
    return this.view.handCounts.length === 4 ? `${this.name(team)} e ${this.name(team + 2)}` : this.name(team);
  }

  protected override plateText(seat: Seat): string {
    // O aviso vem antes: em tela estreita, é o nome que pode ser cortado.
    return this.isFino(seat) ? `De fino: ${this.name(seat)}` : this.name(seat);
  }

  protected override drawTable(): void {
    super.drawTable();
    for (let seat = 0; seat < this.view.handCounts.length; seat++) {
      const side = this.sideOf(seat);
      if (side === 0) continue;
      const { classList } = this.plates[side - 1]!;
      this.view.melds.forEach((_, team) => classList.toggle(`team-${team}`, team === this.teamAt(seat)));
      classList.toggle('fino', this.isFino(seat));
      classList.toggle('active', seat === this.waitingFor(this.view));
    }
  }

  /** De quem é cada parte da mesa e de quem é a vez. */
  private drawZones(): void {
    const { view, table } = this;
    if (!table) return;
    const pair = view.handCounts.length === 4;
    const turn = this.waitingFor(view);
    [table.ours, ...table.rivals].forEach(({ sides }, i) => {
      const { element, title, empty } = this.zones[i]!;
      const team = this.teamOn(sides[0]!);
      element.className = `zone team-${team}`;
      element.classList.toggle('active', turn !== null && sides.includes(this.sideOf(turn)));
      element.ariaLabel = `Jogos de ${this.teamName(team)}`;
      // Deitado, a posição e o nome de quem se senta ali já dizem tudo.
      title.textContent = table.wide || (i > 0 && view.handCounts.length === 3)
        ? ''
        : i === 0 ? (pair ? 'Seu parceiro' : 'Seus jogos') : pair ? 'Adversários' : 'Adversário';
      empty.hidden = view.melds[team]!.length > 0 || this.deck !== null;
    });
  }

  private teamOn(side: Side): Team {
    return this.teamAt(this.view.handCounts.findIndex((_, seat) => this.sideOf(seat) === side));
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
    const melds = this.view.melds[this.team]!;
    return this.view.buried[this.team] && melds.length > 0 ? meldPoints(melds) : null;
  }

  protected drawScore(): void {
    const { view } = this;
    this.scoreBar.replaceChildren(
      // A própria dupla vem primeiro, do mesmo lado em que ficam os jogos dela.
      ...this.teams.map((team) =>
        h(
          'div',
          { className: `team team-${team}${view.buried[team] ? ' buried' : ''}` },
          h('span', {}, this.teamName(team)),
          h('b', {}, points(view.score[team]!)),
          h('small', {}, this.mark(team)),
        ),
      ),
    );
    this.info.textContent = `Rodada ${view.round}, até ${view.target} pontos`;
  }

  protected drawPrompt(): void {
    if (this.waitingFor(this.view) === null) return this.showResult();
    this.dialog.close();
    const { phase, turn, asked, seat, canAsk } = this.view;
    if (this.outside) {
      this.status.textContent = this.myTurn && !this.concealed ? 'Sua vez' : `Vez de ${this.name(this.waitingFor(this.view)!)}`;
      this.controls.append(this.button('Voltar ao seu lugar', () => this.toggleOutside(), this.myTurn ? 'primary' : 'secondary'));
      return;
    }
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
      this.status.textContent = `Esperando ${this.name(turn)} ${phase === 'draw' ? 'comprar' : 'jogar'}`;
    } else if (phase === 'draw') this.showDraw();
    else this.showPlay();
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
    const { buried, opening, nextOpening, asked } = this.view;
    const forms = layMeld(picked, meldRules(this.view)) !== null;
    const accepted = this.someMeldAccepts;
    if (forms) this.controls.append(this.button('Baixar jogo', () => this.layDown()));
    const [only] = picked;
    if (attempt !== null) {
      if (picked.length === 0) this.controls.append(this.button('Levantar', () => this.send({ type: 'pickUp' }), 'secondary'));
      else if (picked.length === 1) {
        this.controls.append(
          this.button('Encerrar sem sair', () => this.send({ type: 'discard', card: only! }), 'secondary'),
        );
      }
    } else if (picked.length === 1) {
      this.controls.append(this.button('Descartar', () => this.send({ type: 'discard', card: only! })));
    }
    this.status.textContent =
      picked.length === 0
        ? attempt !== null
          ? `Saída: ${attempt} de ${opening[this.team]} pontos. Baixe mais ou levante as cartas`
          : buried[this.team]
            ? `Emburricado: baixe ${opening[this.team]} pontos em jogos, ou descarte`
            : asked === 'no'
              ? 'Sem bater nesta vez: baixe jogos ou descarte'
              : 'Baixe jogos ou descarte uma carta'
        : accepted
          ? 'Toque no jogo marcado para juntar'
          : forms
            ? 'Essas cartas formam um jogo'
            : picked.length === 1
              ? attempt === null
                ? `Descartar ${cardText(only!)}?`
                : `Se descartar ${cardText(only!)} sem sair, a saída sobe para ${nextOpening}`
              : 'Ainda não formam um jogo';
  }

  private showResult(): void {
    const { last, score, winner } = this.view;
    if (!last || this.dialog.open) return;
    this.inspector.close();
    this.status.textContent = '';
    const over = winner !== null;
    const title = over
      ? `${this.teamName(winner)} ${this.view.handCounts.length === 4 ? 'venceram' : 'venceu'}!`
      : last.winner === null
        ? 'As cartas acabaram'
        : this.wentOut(last.winner, last.atOnce);
    const row = (label: string, values: readonly number[]) =>
      h('tr', {}, h('th', { scope: 'row' }, label), ...values.map((value) => h('td', {}, points(value))));
    const part = (label: string, key: keyof TeamResult) =>
      row(label, last.teams.map((team) => team[key]));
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

  protected override measure(): Geometry {
    const { clientWidth: width, clientHeight: height } = this.board;
    const lying = isWide(width, height);
    const low = height <= VERY_LOW;
    const cardWidth = Math.round(Math.min(width * 0.19, height * (lying && low ? 0.13 : 0.115), 96));
    const cardHeight = cardWidth * 1.4;
    this.scene.setCardWidth(cardWidth);
    const { view, outside } = this;
    const seats = view.handCounts.length;
    const handHeight = outside ? 8 : this.handHeight(width, cardWidth) + (lying && low ? 6 : 12);
    const prompt = lying ? (low ? 44 : 58) : 88;
    // Ao abrir a mesa, tudo já aparece no lugar; só as mudanças seguintes são animadas.
    const first = this.table === null;
    const seen = outside
      ? outsideView({ x: 8, y: lying ? 8 : 68, width: width - 16, height: height - handHeight - prompt - (lying ? 22 : 88) })
      : null;
    const sizes = (team: Team) => view.melds[team]!.map(({ cards }) => cards.length);
    // Em pé, a altura muda com o que há na mesa: com três, o adversário da esquerda vem primeiro.
    const rivals = seats === 3 ? [this.teamOn(3), this.teamOn(1)] : [this.teams[1]!];
    const table = (this.table = seen
      ? outsideLayout(seen.plan, cardWidth, seats)
      : tableLayout(
          { width, height, cardWidth, handHeight },
          { seats, ours: sizes(this.team), rivals: rivals.map(sizes), style: this.meldStyle },
        ));
    this.piles = layPiles(table.piles, cardWidth, view.pile.length, view.mortoCount > 0, view.closedPile, table.pilesGap);

    const { style, classList } = this.board;
    classList.toggle('settled', !first);
    classList.toggle('wide', lying);
    classList.toggle('outside', outside);
    style.setProperty('--hand-h', `${handHeight}px`);
    style.setProperty('--strip', `${table.strip}px`);
    style.setProperty('--teams', String(view.melds.length));
    this.world.style.transform = seen?.transform ?? 'none';
    if (seen) this.world.style.transformOrigin = seen.origin;
    this.rim.hidden = table.rim === null;
    if (table.rim) this.position(this.rim, table.rim);
    this.zones.forEach(({ element }, i) => {
      const field = [table.ours, ...table.rivals][i];
      element.hidden = field === undefined;
      if (!field) return;
      this.position(element, field.rect);
      element.style.borderRadius = table.rim ? this.corners(field.rect, table.rim) : '';
    });
    this.plates.forEach((plate, i) => {
      const pill = table.pills[(i + 1) as Side];
      if (!pill) return;
      Object.assign(plate.style, {
        left: `${pill.x}px`,
        right: 'auto',
        top: `${pill.y}px`,
        maxWidth: `${pill.maxWidth}px`,
        paddingLeft: `${pill.inset || 12}px`,
      });
    });
    const spot = (side: Side): Point => table.hands[side] ?? { x: width / 2, y: 0 };
    const { ours, piles } = table;
    return {
      width,
      height,
      cardWidth,
      cardHeight,
      center: table.wide
        ? { x: ours.rect.x + ours.rect.width / 2, y: ours.melds.y + ours.melds.height / 2 }
        : { x: width / 2, y: piles.y + piles.height / 2 },
      sides: [{ x: width / 2, y: height - cardHeight / 2 - (lying && low ? 6 : 12) }, spot(1), spot(2), spot(3)],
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

  /** A mão deste lugar na forma escolhida; as outras, e todas na visão de fora, no lugar de cada um na mesa. */
  protected override handPose(geometry: Geometry, seat: Seat, count: number): HandPose {
    const spot = this.table!.hands[this.sideOf(seat)];
    if (!spot) return this.ownPose(geometry, count);
    const { x, y, rotation, scale, spread } = spot;
    const step = Math.min(geometry.cardWidth * scale * 0.4, spread / Math.max(count - 1, 1));
    return (index) => {
      const offset = (index - (count - 1) / 2) * step;
      return { x: x + (rotation ? 0 : offset), y: y + (rotation ? offset : 0), rotation, scale };
    };
  }

  protected place(geometry: Geometry): Placement[] {
    const { view, incoming } = this;
    const { ours, rivals } = this.table!;
    this.tags.replaceChildren();
    this.meldsShown = 0;
    this.drawZones();
    const first = view.handCounts.map((count, seat) =>
      incoming?.seat === seat ? count - incoming.keys.length : count,
    );
    const placements = [
      ...[...rivals, ours].flatMap((field) => this.meldPlacements(field, geometry)),
      ...this.pilePlacements(geometry),
      ...this.hands(geometry, {
        look: (card) =>
          this.picked.includes(card)
            ? { look: 'selected', raise: this.outside ? 0 : 0.16 }
            : { look: this.outside ? undefined : 'playable' },
        origin: (seat, index, card) => {
          if (incoming?.seat !== seat) return undefined;
          // Na própria mão, a ordem na tela pode ser outra: vale a ordem em que as cartas chegaram.
          const arrived = card ? view.hand.indexOf(card) : index;
          return incoming.keys[arrived - first[seat]!];
        },
      }),
    ];
    this.meldButtons.slice(this.meldsShown).forEach((button) => button.remove());
    view.handCounts.forEach((count, seat) => {
      const side = this.sideOf(seat);
      if (side > 0) this.tag(String(count), geometry.sides[side], 'count');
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

  /** Os jogos desta parte da mesa, pela posição deles na lista da dupla. */
  private meldsOn({ sides }: Field, team: Team): number[] {
    const { rivals } = this.table!;
    const all = meldOrder(this.view.melds[team]!);
    // Dois lados da mesma dupla: cada jogo fica sempre no mesmo, para ninguém o perder de vista.
    if (this.view.handCounts.length !== 4 || rivals.length < 2 || sides[0] === 0) return all;
    return all.filter((index) => index % 2 === (sides[0] === 3 ? 0 : 1));
  }

  /** De fora, as partes da mesa são estreitas ou baixas demais para qualquer forma: a que não cabe dá lugar à outra. */
  private outsideStyle({ width, height }: Rect): MeldStyle {
    if (height > width) return 'columns';
    return this.meldStyle === 'auto' && this.view.handCounts.length === 2 ? 'rows' : this.meldStyle;
  }

  private meldPlacements(field: Field, { cardWidth }: Geometry): Placement[] {
    const team = this.teamOn(field.sides[0]!);
    const melds = this.view.melds[team]!;
    const shown = this.meldsOn(field, team);
    const packed = packMelds(
      shown.map((index) => melds[index]!.cards.length),
      field.melds,
      cardWidth,
      this.outside ? this.outsideStyle(field.melds) : this.meldStyle,
      this.outside ? OUTSIDE_LARGEST : undefined,
    );
    const { scale, columns, visible } = packed;
    const w = cardWidth * scale;
    // De fora sobra altura: os jogos ficam no meio, mais perto de quem olha.
    const ends = packed.melds.map(({ y, step }, i) =>
      y + w * 0.7 + (columns ? (melds[shown[i]!]!.cards.length - 1) * step + FOOT : 0),
    );
    const down = this.outside ? Math.max((field.melds.y + field.melds.height - Math.max(...ends)) / 2, 0) : 0;
    const known = new Set(this.lastKeys);
    let fresh = 0;
    return shown.flatMap((index, i) => {
      const { cards, wilds } = melds[index]!;
      const { x, step } = packed.melds[i]!;
      const y = packed.melds[i]!.y + down;
      const length = (cards.length - 1) * step;
      const fits = this.fits(team, index);
      this.drawMeld(team, index, fits, columns, {
        x: x - w / 2,
        y: y - w * 0.7,
        width: w + (columns ? 0 : length),
        height: w * 1.4 * visible + (columns ? length : 0),
      });
      return cards.map((card, at): Placement => ({
        key: card,
        from: known.has(card) || this.melded.has(card) ? undefined : this.fromSource(fresh++),
        card,
        x: x + (columns ? 0 : at * step),
        y: y + (columns ? at * step : 0),
        scale,
        dim: fits === false,
        ...(columns && { index: 'top' as const }),
        ...(wilds.includes(at) && { mark: 'wild' }),
        ...(this.recent.has(card) && { mark: `team-${team}` }),
      }));
    });
  }

  /** O contorno, o selo e o toque de um jogo, por cima das cartas dele. */
  private drawMeld(team: Team, index: number, fits: boolean | null, columns: boolean, rect: Rect): void {
    const meld = this.view.melds[team]![index]!;
    const { canastaSize } = this.view;
    const count = meld.cards.length;
    const takes = this.takes(team, index);
    const clean = meld.wilds.length === 0;
    const canasta = isCanasta(meld, this.view);
    const button = (this.meldButtons[this.meldsShown++] ??= h('button', { type: 'button' }, h('span')));
    const kind = takes ? 'takes' : fits ? (team === this.team ? 'fits' : 'serves') : fits === false ? 'faded' : '';
    button.className = `meld ${columns ? 'column' : 'row'} ${kind}`;
    // Cartas pequenas: o selo não pode cobrir os índices.
    const small = !columns && rect.height < 44;
    button.classList.toggle('small', small);
    button.onclick = () => this.tapMeld(team, index);
    button.ariaLabel =
      `${meldName(meld)}, ${count} cartas${canasta ? `, canastra ${clean ? 'limpa' : 'suja'}` : ''}. ` +
      `${this.teamName(team)}. ${takes ? 'Juntar as cartas escolhidas' : 'Ver de perto'}`;
    const seal = button.firstElementChild as HTMLElement;
    const { offered } = this;
    // Perto da canastra, quanto falta importa; antes disso, é só mais texto na mesa.
    const near = count >= canastaSize - 2 && count < canastaSize && meld.wilds.length <= 1;
    seal.className = takes ? 'joins' : canasta ? (clean ? 'clean' : 'dirty') : 'near';
    seal.textContent = takes
      ? `+ ${offered.length === 1 ? cardText(offered[0]!) : offered.length}`
      : canasta
        ? (clean ? 'Limpa' : 'Suja')
        : near ? `${count}${small ? '/' : ' de '}${canastaSize}` : '';
    this.position(button, rect);
    // Um botão que já está na tela não sai dela: o toque em andamento e o foco continuam.
    if (!button.isConnected) this.meldLayer.append(button);
  }

  private pilePlacements({ cardWidth }: Geometry): Placement[] {
    const { view } = this;
    const active = this.myTurn && !this.concealed && !this.outside && !this.busy && view.phase === 'draw';
    const laid = this.piles!;
    const { scale, mortoScale, stock, mortos } = laid;
    const w = cardWidth * scale;
    const placements: Placement[] = [];

    const shown = Math.min(view.stockCount, STOCK_SHOWN);
    for (let i = 0; i < shown; i++) {
      placements.push({
        key: stockKey(view.stockCount - shown + i),
        from: this.mortoAsStock ? mortoKey(0, i) : deckKey(i),
        card: null,
        x: stock.x,
        y: stock.y - i * 0.4,
        scale,
        ...(i === shown - 1 && active && { tap: STOCK_TAP, label: 'Comprar do monte' }),
      });
    }
    if (shown > 0) this.tag(String(view.stockCount), stock, 'count', 20);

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
        ...(active && view.canTakePile && { look: 'playable' as const, tap: PILE_TAP }),
      });
    });
    if (view.pile.length > 0) {
      const { x, y, width, height } = laid.pileRect;
      const all = h('button', { className: 'see-pile', type: 'button', onclick: () => this.inspector.open('pile') });
      all.append(h('span', {}, `Lixo ${view.pileCount}`));
      all.ariaLabel = `Ver o lixo inteiro, ${view.pileCount} cartas`;
      Object.assign(all.style, { left: `${x + width}px`, top: `${y + height}px` });
      this.tags.append(all);
    }
    return placements;
  }
}
