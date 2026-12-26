import { buildDeck, RANKS, rankOf, isJoker, sortCards, type Card } from '../core/cards';
import { layMeld } from '../core/laidMelds';
import { dealOrder } from '../core/deal';
import type { Seat } from '../core/table';
import {
  canastaBonus,
  defaultConfig,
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
import { flowMelds, layPiles, meldArea, zones, type Hidden, type Rect, type Zones } from './buracoLayout';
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
const OTHER_HAND = 0.36;
/** Quanto a mão fechada de outro jogador abre, em px. */
const FAN = 18;
/** Áreas mais estreitas que isto, em px, têm o cabeçalho resumido. */
const NARROW = 300;
const TEAMS = [0, 1] as const;
/** Quais áreas ficam recolhidas neste aparelho. */
const HIDDEN_KEY = 'buraco-hidden';

function savedHidden(): Hidden {
  const saved = readSaved(HIDDEN_KEY)?.split(' ') ?? [];
  return { theirs: saved.includes('theirs'), ours: saved.includes('ours') };
}

/** A área de uma dupla na mesa. A cor é da dupla, igual em todos os aparelhos. */
function createZone(team: Team) {
  const title = h('b');
  const total = h('small');
  const empty = h('p', {}, 'Nenhum jogo na mesa');
  const element = h('section', { className: `zone team-${team}` }, h('header', {}, title, total), empty);
  // Cobre o cabeçalho inteiro, por cima das cartas: a área em si fica sob a cena.
  const toggle = h('button', { className: `fold-zone team-${team}`, type: 'button' });
  return { element, title, total, empty, toggle };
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
  private areas: Zones | null = null;
  private readonly tags = h('div', { className: 'tags' });
  private readonly zones = [createZone(0), createZone(1)] as const;
  /** O que os outros baixaram desde a última vez de quem vê a mesa. */
  private readonly recent = new Set<Card>();
  /** Cartas que já estavam em jogos baixados na última vez que a mesa foi desenhada. */
  private melded = new Set<Card>();
  private readonly hidden = savedHidden();

  constructor(root: HTMLElement, port: TablePort<BuracoEvent, BuracoView, BuracoAction>) {
    super(root, port);
    this.board.classList.add('buraco');
    this.scene.element.before(...this.zones.map(({ element }) => element));
    this.board.append(this.tags);
    for (const team of TEAMS) {
      const { toggle } = this.zones[team];
      toggle.onclick = () => this.toggleZone(team);
      this.board.append(toggle);
    }
    preloadArt(buildDeck(RANKS, 1, true));
    this.start();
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
    this.recent.clear();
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
    for (const team of TEAMS) {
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
    this.drawZones();
  }

  // ---- Jogadas ----

  protected override get sortable(): boolean {
    return true;
  }

  /** Encerrar uma tentativa de sair custa pontos: aí, só pelo botão, que avisa. */
  protected override dropArea(): Rect | null {
    return this.myTurn && this.view.phase === 'play' && this.attempt === null ? this.areas!.piles : null;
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
    // O aviso vem antes: em tela estreita, é o nome que pode ser cortado.
    return this.isFino(seat) ? `De fino: ${this.name(seat)}` : this.name(seat);
  }

  protected override drawTable(): void {
    super.drawTable();
    for (let seat = 0; seat < this.view.handCounts.length; seat++) {
      const side = this.sideOf(seat);
      if (side === 0) continue;
      const { classList } = this.plates[side - 1]!;
      classList.toggle('fino', this.isFino(seat));
      classList.toggle('active', seat === this.waitingFor(this.view));
    }
  }

  private get narrow(): boolean {
    return this.areas !== null && this.areas.ours.width < NARROW;
  }

  /** Quanto a mão fechada dos outros abre no cabeçalho. */
  private get fan(): number {
    return this.narrow ? 8 : FAN;
  }

  private isHidden(team: Team): boolean {
    return team === this.team ? this.hidden.ours : this.hidden.theirs;
  }

  /** Recolhe ou abre os jogos de uma dupla, só neste aparelho. */
  private toggleZone(team: Team): void {
    const side = team === this.team ? 'ours' : 'theirs';
    this.hidden[side] = !this.hidden[side];
    writeSaved(HIDDEN_KEY, (['theirs', 'ours'] as const).filter((key) => this.hidden[key]).join(' '));
    // O aviso muda: um jogo recolhido não pode receber cartas.
    if (this.busy) void this.layout();
    else this.refresh();
  }

  /** De quem é cada área, quanto vale o que está nela e de que dupla é a vez. */
  private drawZones(): void {
    const { view } = this;
    const pair = view.handCounts.length === 4;
    const turn = this.waitingFor(view);
    const { canastaSize } = view;
    for (const team of TEAMS) {
      const { element, title, total, empty, toggle } = this.zones[team];
      const hidden = this.isHidden(team);
      const own = team === this.team;
      const melds = view.melds[team];
      const value = melds.reduce(
        (sum, meld) => sum + canastaBonus(meld, { canastaSize, bonus: defaultConfig.bonus }),
        meldPoints(melds),
      );
      title.textContent = own ? (pair ? (this.narrow ? 'Nós' : 'Sua dupla') : 'Você') : pair ? (this.narrow ? 'Eles' : 'Adversários') : 'Adversário';
      total.textContent = this.narrow ? `${value} pts` : `${value} na mesa`;
      empty.hidden = hidden || melds.length > 0;
      toggle.ariaExpanded = String(!hidden);
      toggle.ariaLabel = `${hidden ? 'Mostrar' : 'Ocultar'} jogos de ${this.teamName(team)}`;
      toggle.title = toggle.ariaLabel;
      element.ariaLabel = `Jogos de ${this.teamName(team)}`;
      element.classList.toggle('active', turn !== null && teamOf(turn) === team);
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
      // A própria dupla vem primeiro, do mesmo lado em que ficam os jogos dela.
      ...[...TEAMS].sort((a) => (a === this.team ? -1 : 1)).map((team) =>
        h(
          'div',
          { className: `team team-${team}${view.buried[team] ? ' buried' : ''}` },
          h('span', {}, this.teamName(team)),
          h('b', {}, points(view.score[team])),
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
          ? this.hidden.ours
            ? `Compre, ou abra os seus jogos para usar ${top}`
            : `Compre, ou use ${top} no jogo marcado`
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
          ? this.hidden.ours
            ? 'Abra os seus jogos para juntar'
            : 'Toque no jogo marcado para juntar'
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

  protected override measure(): Geometry {
    const { clientWidth: width, clientHeight: height } = this.board;
    const cardWidth = Math.round(Math.min(width * 0.19, height * 0.115, 96));
    const cardHeight = cardWidth * 1.4;
    this.scene.setCardWidth(cardWidth);
    const handHeight = this.handHeight(width, cardWidth) + 12;
    const { melds, pile, closedPile } = this.view;
    const other: Team = this.team === 0 ? 1 : 0;
    const sizes = (team: Team) => melds[team].map(({ cards }) => cards.length);
    // Ao abrir a mesa, as áreas já aparecem no lugar; só as mudanças seguintes são animadas.
    const transition = this.areas ? '' : 'none';
    const areas = (this.areas = zones(
      { width, height, cardWidth, handHeight },
      { theirs: sizes(other), ours: sizes(this.team), pile: closedPile ? 1 : pile.length, hidden: this.hidden },
    ));
    const { theirs, ours, piles, strip } = areas;

    const { style, classList } = this.board;
    classList.toggle('wide', areas.wide);
    classList.toggle('narrow', this.narrow);
    style.setProperty('--hand-h', `${handHeight}px`);
    style.setProperty('--strip', `${strip}px`);
    style.setProperty('--mid-x', `${piles.x}px`);
    style.setProperty('--mid-w', `${piles.width}px`);
    for (const [team, { x, y, width, height }] of [[other, theirs], [this.team, ours]] as const) {
      const { element, toggle } = this.zones[team];
      const at = { transition, translate: `${x}px ${y}px`, width: `${width}px` };
      Object.assign(element.style, at, { height: `${height}px` });
      Object.assign(toggle.style, at);
    }

    // Cada um fica no cabeçalho da própria dupla; os adversários, do lado em que se sentam.
    const handScale = Math.min(OTHER_HAND, (strip - 6) / cardHeight);
    const seat = (zone: Rect, fromRight: number): Point => {
      const title = this.narrow ? 66 : 108;
      const slot = Math.min((zone.width - title) / 2, 170);
      return { x: zone.x + zone.width - slot * (fromRight + 1), y: zone.y + strip / 2 + 1 };
    };
    const pair = this.view.handCounts.length === 4;
    const slots = [seat(theirs, 0), seat(pair ? ours : theirs, 0), seat(theirs, 1)] as const;
    const fan = cardWidth * handScale + this.fan;
    slots.forEach(({ x, y }, i) => {
      const zone = pair && i === 1 ? ours : theirs;
      const slot = zone.x + zone.width - x;
      Object.assign(this.plates[i]!.style, {
        left: `${x + fan + 5}px`,
        right: 'auto',
        top: `${y}px`,
        maxWidth: `${(i === 2 ? slot / 2 : slot) - fan - 7}px`,
      });
    });
    const spot = ({ x, y }: Point): Point => ({ x: x + fan / 2, y });
    return {
      width,
      height,
      cardWidth,
      cardHeight,
      center: { x: width / 2, y: piles.y + piles.height / 2 },
      sides: [{ x: width / 2, y: height - cardHeight / 2 - 12 }, spot(slots[0]), spot(slots[1]), spot(slots[2])],
    };
  }

  /** A mão deste lugar na forma escolhida; as outras, pequenas, no cabeçalho da dupla. */
  protected override handPose(geometry: Geometry, seat: Seat, count: number): HandPose {
    const { cardHeight, sides } = geometry;
    const base = sides[this.sideOf(seat)];
    if (seat !== this.view.seat) {
      const step = Math.min(2.5, this.fan / Math.max(count - 1, 1));
      const scale = Math.min(OTHER_HAND, (this.areas!.strip - 6) / cardHeight);
      return (index) => ({
        x: base.x + (index - (count - 1) / 2) * step,
        y: base.y,
        rotation: 0,
        scale,
      });
    }
    return this.ownPose(geometry, count);
  }

  protected place(geometry: Geometry): Placement[] {
    const { view, incoming } = this;
    const { theirs, ours, piles, strip } = this.areas!;
    this.tags.replaceChildren();
    this.drawZones();
    const other: Team = this.team === 0 ? 1 : 0;
    const first = view.handCounts.map((count, seat) =>
      incoming?.seat === seat ? count - incoming.keys.length : count,
    );
    const placements = [
      ...this.meldPlacements(other, meldArea(theirs, strip), geometry),
      ...this.meldPlacements(this.team, meldArea(ours, strip), geometry),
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

  private meldPlacements(team: Team, area: Rect, { cardWidth }: Geometry): Placement[] {
    const melds = this.view.melds[team];
    const own = team === this.team;
    if (this.isHidden(team)) return this.foldedPlacements(team, area, cardWidth);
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
        // No canto da última carta, sobre a figura: os índices ficam à vista.
        const size = Math.min(18, height * 0.32);
        this.tag(
          // Em carta muito pequena, o número faria o selo cobrir os índices.
          (clean ? 'Limpa' : 'Suja') + (cardWidth * scale < 40 ? '' : ` ${cards.length}`),
          {
            x: start.x + (cards.length - 1) * step + (cardWidth * scale) / 2 - 2,
            y: start.y - height / 2 + height * visible - size - 2,
          },
          `canasta${clean ? ' clean' : ''}`,
          size,
        );
      }
      return cards.map((card, i): Placement => ({
        key: card,
        from: known.has(card) || this.melded.has(card) ? undefined : this.fromSource(fresh++),
        card,
        x: start.x + i * step,
        y: start.y,
        scale,
        ...(this.recent.has(card) && { mark: `team-${team}` }),
        ...(target && { look: 'target' as const, tap: meldTap(index) }),
      }));
    });
  }

  /** Em uma área recolhida, só as cartas que acabam de ser baixadas aparecem: elas somem no cabeçalho. */
  private foldedPlacements(team: Team, area: Rect, cardWidth: number): Placement[] {
    if (this.source === null) return [];
    const known = new Set(this.lastKeys);
    let fresh = 0;
    return this.view.melds[team]
      .flatMap(({ cards }) => cards)
      .filter((card) => !this.melded.has(card))
      .map((card) => ({
        key: card,
        from: known.has(card) ? undefined : this.fromSource(fresh++),
        card,
        x: area.x + cardWidth * 0.5,
        y: area.y - this.areas!.strip / 2,
        scale: 0.15,
      }));
  }

  private pilePlacements(area: Rect, { cardWidth }: Geometry): Placement[] {
    const { view } = this;
    const active = this.myTurn && !this.concealed && !this.busy && view.phase === 'draw';
    const laid = layPiles(area, cardWidth, view.pile.length, view.mortoCount > 0, view.closedPile);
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
    if (shown > 0) this.tag(`Monte ${view.stockCount}`, { x: stock.x, y: stock.y + w * 0.7 - 9 }, 'pile', 16);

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
      const { x, y } = laid.pileCorner;
      this.tag(`Lixo ${view.pileCount}`, { x: x + w / 2, y: y - 9 }, 'pile', 16);
    }
    return placements;
  }
}
