import { isJoker, rankOf, suitOf, type Card, type Rank, type Suit } from '../core/cards';
import { artUrl, backUrl, isRedJoker } from './cardArt';
import { h, wait } from './dom';

// \uFE0E força o símbolo como texto; sem ele, alguns celulares mostram emoji.
export const SUIT_SYMBOL: Record<Suit, string> = {
  S: '♠\uFE0E',
  H: '♥\uFE0E',
  C: '♣\uFE0E',
  D: '♦\uFE0E',
};
export const SUIT_NAME: Record<Suit, string> = {
  S: 'espadas',
  H: 'copas',
  C: 'paus',
  D: 'ouros',
};
const RANK_NAME: Partial<Record<Rank, string>> = { A: 'ás', J: 'valete', Q: 'dama', K: 'rei' };

export const cardName = (card: Card) =>
  isJoker(card) ? 'coringa' : `${RANK_NAME[rankOf(card)] ?? rankOf(card)} de ${SUIT_NAME[suitOf(card)]}`;
/** Nome curto, para os avisos: "7♠". */
export const cardText = (card: Card) =>
  isJoker(card) ? 'coringa' : rankOf(card) + SUIT_SYMBOL[suitOf(card)];

export interface Point {
  x: number;
  y: number;
}

/** Onde e como uma carta deve estar. `x` e `y` são o centro dela. A ordem na lista é a ordem de empilhamento. */
export interface Placement extends Point {
  /** Identidade entre renderizações: mesma chave, mesma carta se movendo. */
  key: string;
  /**
   * Se ainda não existe carta com esta `key`, reaproveita a que tinha a chave `from`.
   * É assim que uma carta do baralho vira carta da mão, e o verso vira frente.
   */
  from?: string | undefined;
  /** Posição de partida quando a carta veio de outra camada ou ainda não estava desenhada. */
  enter?: (Point & { scale: number }) | undefined;
  /** null = virada para baixo. */
  card: Card | null;
  rotation?: number;
  scale?: number;
  delay?: number;
  /** target: as cartas escolhidas podem ir para cá. */
  look?: 'playable' | 'selected' | 'blocked' | 'target' | undefined;
  /** Ordem em que a carta foi selecionada na mão. */
  selectionOrder?: number;
  /** `top`: índice em linha; `corner`: índice no canto da carta da mão, inclusive no modo reduzido. */
  index?: 'top' | 'corner' | 'pile';
  /** Só o valor e o naipe, sem a arte: um sobre o outro ou, em uma carta baixa, lado a lado. */
  mini?: 'stack' | 'strip';
  /** Destaque que não depende de toque; vira `data-mark`, com o estilo em style.css. */
  mark?: string;
  /** O que o toque informa; sem isto e sem `look`, a carta não responde. */
  tap?: string;
  /** Nome para leitores de tela quando não é uma carta aberta. */
  label?: string;
}

/** Quanto o dedo anda, em px, até o toque virar arraste. */
const DRAG_START = 8;

/** Acompanha um gesto até soltar ou cancelar, sem confundir toque com arraste. */
export function trackDrag(
  event: PointerEvent,
  origin: () => DOMRect,
  moveAt: (at: Point) => void,
  release: (dropped: boolean) => void,
  signal?: AbortSignal,
): void {
  if (!event.isPrimary || event.button !== 0) return;
  const { clientX, clientY, pointerId } = event;
  const gesture = new AbortController();
  let dragged = false;
  const stop = () => gesture.abort();
  signal?.addEventListener('abort', stop, { once: true, signal: gesture.signal });
  const move = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    dragged ||= Math.hypot(next.clientX - clientX, next.clientY - clientY) > DRAG_START;
    if (dragged) {
      const { left, top } = origin();
      moveAt({ x: next.clientX - left, y: next.clientY - top });
    }
  };
  const end = (next: PointerEvent) => {
    if (next.pointerId !== pointerId) return;
    stop();
    if (dragged) release(next.type === 'pointerup');
  };
  const options = { signal: gesture.signal };
  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', end, options);
}

export const MOVE_MS = 320;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Mesa de cartas: recebe a posição final de cada carta e anima a diferença,
 * inclusive virar. Não conhece regras; serve para qualquer jogo do hub.
 */
export class CardScene {
  readonly element = h('div', { className: 'scene' });
  private readonly cards = new Map<string, CardElement>();

  /**
   * `onDrag` recebe a posição do dedo na mesa. `onRelease` encerra o arraste; `dropped` é falso
   * quando foi o sistema que o interrompeu, e não quem joga que soltou.
   */
  constructor(
    onTap: (id: string) => void,
    onDrag: (id: string, at: Point) => void,
    onRelease: (dropped: boolean) => void,
    origin: () => DOMRect = () => this.element.getBoundingClientRect(),
  ) {
    const idOf = (event: Event) =>
      (event.target as Element).closest<HTMLElement>('[data-tap]')?.dataset.tap;
    let dragged = false;
    this.element.addEventListener('click', (event) => {
      const id = idOf(event);
      if (id && !dragged) onTap(id);
      dragged = false;
    });
    this.element.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary) return;
      const id = idOf(event);
      dragged = false;
      if (!id) return;
      trackDrag(event, origin, (at) => {
        dragged = true;
        onDrag(id, at);
      }, onRelease);
    });
  }

  setCardWidth(width: number): void {
    this.element.style.setProperty('--card-w', `${width}px`);
  }

  refreshArt(): void {
    for (const card of this.cards.values()) card.refreshArt();
  }

  /** Resolve quando as cartas chegam ao lugar. */
  async render(placements: readonly Placement[], ms = MOVE_MS): Promise<void> {
    const motion = reducedMotion.matches ? 0 : 1;
    const duration = ms * motion;
    const keys = new Set(placements.map((placement) => placement.key));

    for (const { key, from } of placements) {
      if (from === undefined || keys.has(from) || this.cards.has(key)) continue;
      const card = this.cards.get(from);
      if (!card) continue;
      this.cards.delete(from);
      this.cards.set(key, card);
    }
    for (const [key, card] of this.cards) {
      if (keys.has(key)) continue;
      card.element.remove();
      this.cards.delete(key);
    }

    let longest = 0;
    const entering: { card: CardElement; placement: Placement; index: number; delay: number }[] = [];
    placements.forEach((placement, index) => {
      const delay = (placement.delay ?? 0) * motion;
      longest = Math.max(longest, delay);
      let card = this.cards.get(placement.key);
      if (!card) {
        card = new CardElement();
        this.cards.set(placement.key, card);
        this.element.append(card.element);
        if (placement.enter && duration > 0) {
          card.place({ ...placement, ...placement.enter }, index, 0, 0);
          entering.push({ card, placement, index, delay });
          return;
        }
      }
      card.place(placement, index, duration, delay);
    });
    if (entering.length > 0) {
      entering[0]!.card.element.getBoundingClientRect();
      for (const entry of entering) entry.card.place(entry.placement, entry.index, duration, entry.delay);
    }
    await wait(longest + duration);
  }

  /** Leva já para o lugar final tudo o que está se movendo ou esperando a vez. */
  finish(): void {
    for (const animation of this.element.getAnimations({ subtree: true })) animation.finish();
  }

  shake(card: Card): void {
    if (reducedMotion.matches) return;
    this.cards.get(card)?.element.animate(
      [{ translate: '0' }, { translate: '-6px' }, { translate: '6px' }, { translate: '0' }],
      { duration: 90, iterations: 2 },
    );
  }
}

/** Uma carta física: sempre tem verso; só tem frente enquanto alguém pode vê-la. */
class CardElement {
  private readonly back = picture(backUrl());
  private readonly flipper = h(
    'span',
    { className: 'flipper' },
    h('span', { className: 'side back' }, this.back),
  );
  readonly element = h('button', { className: 'card', type: 'button' }, this.flipper);
  private card: Card | null = null;
  private front: HTMLElement | null = null;
  private clearing: ReturnType<typeof setTimeout> | undefined;

  refreshArt(): void {
    this.back.src = backUrl();
    if (this.card) this.front!.querySelector('img')!.src = artUrl(this.card);
  }

  place(placement: Placement, index: number, duration: number, delay: number): void {
    const { x, y, rotation = 0, scale = 1, card, look, index: corner, mini, mark, tap, label } = placement;
    const { element } = this;
    element.style.setProperty('--move', `${duration}ms`);
    element.style.setProperty('--delay', `${delay}ms`);
    element.style.zIndex = String(index);
    element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
    element.dataset.look = look ?? '';
    if (placement.selectionOrder !== undefined) {
      element.dataset.selectionOrder = String(placement.selectionOrder);
      element.setAttribute('aria-description', `Seleção número ${placement.selectionOrder}`);
    } else {
      delete element.dataset.selectionOrder;
      element.removeAttribute('aria-description');
    }
    element.classList.toggle('index-top', corner === 'top');
    element.classList.toggle('index-corner', corner === 'corner');
    element.classList.toggle('index-pile', corner === 'pile');
    if (mini) element.dataset.mini = mini;
    else delete element.dataset.mini;
    if (mark) element.dataset.mark = mark;
    else delete element.dataset.mark;
    element.disabled = !look && !tap;
    if (tap) element.dataset.tap = tap;
    else delete element.dataset.tap;
    element.ariaPressed = look ? String(look === 'selected') : null;
    if (card !== this.card) this.turn(card, duration + delay);
    element.ariaLabel = label ?? (card && cardName(card));
    element.ariaHidden = element.ariaLabel ? null : 'true';
  }

  private turn(card: Card | null, ms: number): void {
    clearTimeout(this.clearing);
    this.card = card;
    this.flipper.classList.toggle('up', card !== null);
    if (card) {
      this.front?.remove();
      this.front = createFront(card);
      this.flipper.append(this.front);
      return;
    }
    // O desenho só some quando a carta terminar de virar.
    this.clearing = setTimeout(() => {
      this.front?.remove();
      this.front = null;
    }, ms);
  }
}

const picture = (src: string) => h('img', { src, alt: '', draggable: false });

/** Arte original com índice grande no canto: a carta continua legível sobreposta na mão. */
export function createFront(card: Card): HTMLElement {
  if (isJoker(card)) {
    return h(
      'span',
      { className: `side front ${isRedJoker(card) ? 'red' : 'black'}` },
      h('span', { className: 'index' }, h('b', {}, '★\uFE0E')),
      h('span', { className: 'art' }, picture(artUrl(card))),
    );
  }
  const suit = suitOf(card);
  const rank = rankOf(card);
  const color = suit === 'H' || suit === 'D' ? 'red' : 'black';
  const front = h(
    'span',
    { className: `side front ${color}` },
    h('span', { className: 'index' }, h('b', {}, rank), h('i', {}, SUIT_SYMBOL[suit])),
    h('span', { className: 'art' }, picture(artUrl(card))),
  );
  front.dataset.rank = rank;
  return front;
}
