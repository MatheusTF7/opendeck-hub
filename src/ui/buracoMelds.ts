import { rankOf, type Card } from '../core/cards';
import type { LaidMeld } from '../core/laidMelds';
import { meldOrder } from '../games/buraco/meldInfo';
import { isCanasta, type BuracoView, type Team } from '../games/buraco/rules';
import { meldName } from './buracoInspector';
import { fitMelds, flowMelds, FOOT, OUTSIDE_LARGEST, tailOf, type Field, type MeldStyle } from './buracoLayout';
import type { CanastaIndicator } from './buracoOptions';
import { h } from './dom';
import { cardText, trackDrag, type Placement, type Point } from './scene';
import type { Rect } from './tableFrame';

interface ArrangeOptions {
  cardWidth: number;
  style: MeldStyle;
  /** As canastras têm um texto ao lado. */
  labels: boolean;
  overhead: boolean;
  outside: boolean;
  wide: boolean;
}

/** Como as cartas de um jogo são desenhadas. */
interface MeldShape {
  columns: boolean;
  mini: Placement['mini'] | null;
  scale: number;
}

interface ArrangedMeld {
  /** A posição na lista de jogos da dupla. */
  index: number;
  rect: Rect;
  cards: Point[];
}

/** Onde ficam os jogos de uma dupla, na ordem em que aparecem na mesa. */
export function arrangeMelds(
  melds: readonly LaidMeld[], field: Field, { cardWidth, style, labels, overhead, outside, wide }: ArrangeOptions,
): MeldShape & { melds: ArrangedMeld[] } {
  const order = overhead ? melds.map((_, index) => index) : meldOrder(melds);
  const sizes = order.map((index) => melds[index]!.cards.length);
  // Só a vista de cima em pé cresce; nas outras, os jogos diminuem até caber.
  const packed = overhead && !wide
    ? flowMelds(sizes, field.melds, cardWidth, style, labels)
    : fitMelds(sizes, field.melds, cardWidth, style, labels, outside ? OUTSIDE_LARGEST : undefined);
  const { scale, columns, visible, mini, ratio } = packed;
  const w = cardWidth * scale;
  const height = w * ratio;
  // Em terceira pessoa, os jogos ficam no meio do lugar de cada um.
  const ends = packed.melds.map(({ y, step, perLine }, i) => {
    const count = sizes[i]!;
    return y - height / 2 + (columns ? height + (count - 1) * step + FOOT : height * Math.ceil(count / (perLine ?? count)));
  });
  const down = outside ? Math.max((field.melds.y + field.melds.height - Math.max(...ends)) / 2, 0) : 0;
  const reach = packed.melds.map(({ x, step, perLine }, i) => {
    const count = sizes[i]!;
    return x + w / 2 + (columns ? 0 : ((perLine ?? count) - 1) * step + tailOf(count, labels));
  });
  const aside = outside && !columns
    ? Math.max((field.melds.x + field.melds.width - Math.max(...reach)) / 2, 0)
    : 0;
  return {
    scale, columns, mini,
    melds: order.map((index, i) => {
      const count = sizes[i]!;
      const { step, perLine = count } = packed.melds[i]!;
      const x = packed.melds[i]!.x + aside;
      const y = packed.melds[i]!.y + down;
      const length = (perLine - 1) * step;
      const lines = Math.ceil(count / perLine);
      return {
        index,
        rect: {
          x: x - w / 2,
          y: y - height / 2,
          width: w + (columns ? 0 : length),
          height: height * visible + (columns ? length : (lines - 1) * height),
        },
        cards: Array.from({ length: count }, (_, at) => ({
          x: x + (columns ? 0 : (at % perLine) * step),
          y: y + (columns ? at * step : Math.floor(at / perLine) * height),
        })),
      };
    }),
  };
}

/** O que a jogada de agora faz com um jogo da mesa. */
export interface MeldState {
  view: BuracoView;
  team: Team;
  index: number;
  /** É da dupla de quem vê a mesa. */
  own: boolean;
  teamName: string;
  /** As cartas escolhidas encaixam; null quando não há o que mostrar. */
  fits: boolean | null;
  /** Um toque encaixa as escolhidas. */
  takes: boolean;
  /** Mostra que o toque encaixa. */
  markTakes: boolean;
  /** Uma carta recém-obtida encaixa. */
  preview: boolean;
  /** Pode voltar para a mão. */
  liftable: boolean;
  offered: readonly Card[];
  canastas: CanastaIndicator;
}

interface MeldMoves {
  tap(team: Team, meld: number): void;
  canLift(): boolean;
  liftLabel(meld: number): string;
  lift(meld: number): void;
  inspect(meld: number): void;
  /** O jogo segue o dedo; `scale` é o tamanho das cartas dele. */
  drag(meld: number, at: Point, scale: number, card: Card | undefined): void;
  release(dropped: boolean): void;
}

interface MeldBoard {
  board: HTMLElement;
  position(element: HTMLElement, rect: Rect): void;
  /** A parte da tela em que a mesa aparece, se ela não ocupa tudo. */
  clip(): Rect | undefined;
}

/** O contorno, o selo e o toque de cada jogo, por cima das cartas, e as ações do jogo escolhido. */
export class MeldLayer {
  readonly element = h('div', { className: 'meld-layer' });
  readonly actions: HTMLElement;
  /** O jogo da tentativa de sair que foi tocado. */
  selected: number | null = null;
  private anchor: HTMLButtonElement | null = null;
  /** Um botão por jogo da mesa. */
  private readonly buttons: HTMLButtonElement[] = [];
  private shown = 0;
  private readonly liftButton: HTMLButtonElement;
  private readonly gestures = new AbortController();

  constructor(private readonly on: MeldBoard, private readonly moves: MeldMoves) {
    const button = (label: string, className: string, run: (meld: number) => void) => h('button', {
      className, type: 'button',
      onclick: () => {
        if (this.selected !== null) run(this.selected);
      },
    }, label);
    this.liftButton = button('Levantar este jogo', 'primary', (meld) => moves.lift(meld));
    this.actions = h('div', { className: 'meld-actions', hidden: true, ariaLabel: 'Ações da batida', role: 'group' },
      this.liftButton, button('Ver de perto', 'secondary', (meld) => moves.inspect(meld)));
  }

  close(): void {
    this.gestures.abort();
  }

  clear(): void {
    this.element.replaceChildren();
  }

  deselect(): void {
    this.selected = null;
    this.actions.hidden = true;
  }

  focusActions(): void {
    if (!this.actions.hidden) this.liftButton.focus({ preventScroll: true });
  }

  /** Os jogos de quem vê a mesa, para achar em qual deles o dedo está. */
  get own(): { element: HTMLElement; index: number }[] {
    return this.buttons.slice(0, this.shown).flatMap((element) =>
      element.dataset.ownMeld === undefined ? [] : [{ element, index: Number(element.dataset.ownMeld) }]);
  }

  /** Antes de desenhar os jogos da mesa, um por um. */
  begin(): void {
    this.shown = 0;
    this.anchor = null;
  }

  finish(): void {
    this.buttons.slice(this.shown).forEach((button) => button.remove());
    this.placeActions();
  }

  draw(state: MeldState, shape: MeldShape, rect: Rect): void {
    const { view, team, index, own, fits, takes, markTakes, preview, liftable, offered, canastas } = state;
    const { columns, scale } = shape;
    const mini = Boolean(shape.mini);
    const meld = view.melds[team]![index]!;
    const { canastaSize } = view;
    const count = meld.cards.length;
    const clean = meld.wilds.length === 0;
    const canasta = isCanasta(meld, view);
    const button = (this.buttons[this.shown++] ??= h('button', { type: 'button' }, h('span')));
    const hint = fits ? (own ? 'fits' : 'serves') : fits === false ? 'faded' : '';
    const kind = markTakes ? 'takes' : preview ? 'preview' : hint;
    const separate = meld.kind === 'set' && view.melds[team]!.some((other) =>
      other !== meld && other.kind === 'set' && rankOf(other.cards[0]!) === rankOf(meld.cards[0]!),
    );
    button.className = `meld team-${team} ${columns ? 'column' : 'row'} ${kind}`;
    if (own) button.dataset.ownMeld = String(index);
    else delete button.dataset.ownMeld;
    button.classList.toggle('separate', separate);
    const border = canasta && canastas === 'border';
    button.classList.toggle('canasta-clean', border && clean);
    button.classList.toggle('canasta-dirty', border && !clean);
    // Cartas pequenas: o selo não pode cobrir os índices.
    const small = !columns && !mini && rect.height < 44;
    button.classList.toggle('small', small);
    button.classList.toggle('mini', mini);
    const selected = liftable && index === this.selected;
    button.classList.toggle('lift-selected', selected);
    button.ariaPressed = liftable ? String(selected) : null;
    if (selected) this.anchor = button;
    let dragged = false;
    button.classList.toggle('movable', liftable);
    button.onpointerdown = liftable ? (event) => {
      dragged = false;
      trackDrag(event, () => this.on.board.getBoundingClientRect(), (at) => {
        dragged = true;
        if (this.moves.canLift()) this.moves.drag(index, at, scale, meld.cards[0]);
      }, (dropped) => this.moves.release(dropped), this.gestures.signal);
    } : null;
    button.onclick = () => {
      if (!dragged) this.moves.tap(team, index);
      dragged = false;
    };
    button.ariaLabel =
      `${meldName(meld)}, ${count} cartas${canasta ? `, canastra ${clean ? 'limpa' : 'suja'}` : ''}. ` +
      `${state.teamName}. ${preview ? 'Encaixa carta recém-obtida. ' : ''}${takes ? 'Juntar as cartas escolhidas' : liftable ? 'Selecionar batida' : 'Ver de perto'}`;
    const seal = button.firstElementChild as HTMLElement;
    // Perto da canastra, quanto falta importa; antes disso, é só mais texto na mesa.
    const near = count >= canastaSize - 2 && count < canastaSize && meld.wilds.length <= 1;
    seal.className = markTakes ? 'joins' : canasta ? (clean ? 'clean' : 'dirty') : 'near';
    seal.textContent = markTakes
      ? `+ ${offered.length === 1 ? cardText(offered[0]!) : offered.length}`
      : canasta
        ? canastas === 'label' ? (clean ? 'Limpa' : 'Suja') : ''
        : near ? `${count}${small || mini ? '/' : ' de '}${canastaSize}` : '';
    this.on.position(button, rect);
    // Um botão que já está na tela não sai dela: o toque em andamento e o foco continuam.
    if (!button.isConnected) this.element.append(button);
  }

  /** As ações ficam junto do jogo escolhido, na parte dele que está à vista. */
  placeActions(): void {
    const { selected, anchor, actions } = this;
    if (selected === null || !anchor || !this.moves.canLift()) {
      actions.hidden = true;
      return;
    }
    const board = this.on.board.getBoundingClientRect();
    const target = anchor.getBoundingClientRect();
    const clip = this.on.clip() ?? { x: 0, y: 0, width: board.width, height: board.height };
    const left = Math.max(target.left - board.left, clip.x);
    const right = Math.min(target.right - board.left, clip.x + clip.width);
    const top = Math.max(target.top - board.top, clip.y);
    const bottom = Math.min(target.bottom - board.top, clip.y + clip.height);
    actions.hidden = right <= left || bottom <= top;
    if (actions.hidden) return;
    this.liftButton.textContent = this.moves.liftLabel(selected);
    const { offsetWidth, offsetHeight } = actions;
    const x = (left + right - offsetWidth) / 2;
    const y = bottom + offsetHeight + 8 <= clip.y + clip.height ? bottom + 4 : top - offsetHeight - 4;
    actions.style.left = `${Math.max(4, Math.min(x, board.width - offsetWidth - 4))}px`;
    actions.style.top = `${Math.max(4, y)}px`;
  }
}
