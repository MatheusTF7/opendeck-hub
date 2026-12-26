import { rankOf, suitOf, type Card, type Rank, type Suit } from '../core/cards';
import { artUrl, BACK_URL } from './cardArt';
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
  `${RANK_NAME[rankOf(card)] ?? rankOf(card)} de ${SUIT_NAME[suitOf(card)]}`;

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
  /** null = virada para baixo. */
  card: Card | null;
  rotation?: number;
  scale?: number;
  delay?: number;
  look?: 'playable' | 'selected' | 'blocked';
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

  constructor(onTap: (card: Card) => void) {
    this.element.addEventListener('click', (event) => {
      const target = (event.target as Element).closest<HTMLElement>('[data-card]');
      if (target) onTap(target.dataset.card as Card);
    });
  }

  setCardWidth(width: number): void {
    this.element.style.setProperty('--card-w', `${width}px`);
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
    placements.forEach((placement, index) => {
      const delay = (placement.delay ?? 0) * motion;
      longest = Math.max(longest, delay);
      let card = this.cards.get(placement.key);
      if (!card) {
        card = new CardElement();
        this.cards.set(placement.key, card);
        this.element.append(card.element);
      }
      card.place(placement, index, duration, delay);
    });
    await wait(longest + duration);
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
  private readonly flipper = h(
    'span',
    { className: 'flipper' },
    h('span', { className: 'side back' }, picture(BACK_URL)),
  );
  readonly element = h('button', { className: 'card', type: 'button' }, this.flipper);
  private card: Card | null = null;
  private front: HTMLElement | null = null;
  private clearing: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.element.ariaHidden = 'true';
  }

  place(placement: Placement, index: number, duration: number, delay: number): void {
    const { x, y, rotation = 0, scale = 1, card, look } = placement;
    const { element } = this;
    element.style.setProperty('--move', `${duration}ms`);
    element.style.setProperty('--delay', `${delay}ms`);
    element.style.zIndex = String(index);
    element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
    element.dataset.look = look ?? '';
    element.disabled = !look;
    element.ariaPressed = look ? String(look === 'selected') : null;
    if (card !== this.card) this.turn(card, duration + delay);
  }

  private turn(card: Card | null, ms: number): void {
    clearTimeout(this.clearing);
    this.card = card;
    this.flipper.classList.toggle('up', card !== null);
    if (card) {
      this.front?.remove();
      this.front = createFront(card);
      this.flipper.append(this.front);
      this.element.dataset.card = card;
      this.element.ariaLabel = cardName(card);
      this.element.ariaHidden = null;
      return;
    }
    // A identidade some já; o desenho, só quando a carta terminar de virar.
    delete this.element.dataset.card;
    this.element.ariaLabel = null;
    this.element.ariaHidden = 'true';
    this.clearing = setTimeout(() => {
      this.front?.remove();
      this.front = null;
    }, ms);
  }
}

const picture = (src: string) => h('img', { src, alt: '', draggable: false });

/** Arte original com índice grande no canto: a carta continua legível sobreposta na mão. */
function createFront(card: Card): HTMLElement {
  const suit = suitOf(card);
  const color = suit === 'H' || suit === 'D' ? 'red' : 'black';
  return h(
    'span',
    { className: `side front ${color}` },
    h('span', { className: 'index' }, h('b', {}, rankOf(card)), h('i', {}, SUIT_SYMBOL[suit])),
    h('span', { className: 'art' }, picture(artUrl(card))),
  );
}
