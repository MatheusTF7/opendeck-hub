import { rankOf, suitOf, type Card, type Rank, type Suit } from '../core/cards';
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

/** Onde e como uma carta deve estar. `x` e `y` são o centro dela. */
export interface Placement extends Point {
  /** Identidade entre renderizações: mesma chave, mesma carta se movendo. */
  key: string;
  /** null = verso. */
  card: Card | null;
  rotation?: number;
  scale?: number;
  opacity?: number;
  /** De onde a carta sai quando aparece pela primeira vez. */
  origin?: Point;
  delay?: number;
  look?: 'playable' | 'selected' | 'blocked';
}

const MOVE_MS = 320;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/**
 * Mesa de cartas: recebe a posição final de cada carta e anima a diferença.
 * Não conhece regras; serve para qualquer jogo do hub.
 */
export class CardScene {
  readonly element = h('div', { className: 'scene' });
  private readonly cards = new Map<string, HTMLButtonElement>();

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
  async render(placements: readonly Placement[]): Promise<void> {
    const motion = reducedMotion.matches ? 0 : 1;
    const keys = new Set(placements.map((placement) => placement.key));
    for (const [key, element] of this.cards) {
      if (keys.has(key)) continue;
      element.remove();
      this.cards.delete(key);
    }

    const entering: [HTMLElement, Placement][] = [];
    placements.forEach((placement, index) => {
      let element = this.cards.get(placement.key);
      if (!element) {
        element = createCard(placement.card);
        this.cards.set(placement.key, element);
        this.element.append(element);
        if (placement.origin) {
          element.style.transform = transformOf({ ...placement, ...placement.origin });
          entering.push([element, placement]);
        }
      }
      element.style.zIndex = String(index);
      element.dataset.look = placement.look ?? '';
      element.disabled = !placement.look;
      element.ariaPressed = placement.look ? String(placement.look === 'selected') : null;
    });

    // Fixa o ponto de partida das cartas novas antes de iniciar a transição.
    if (entering.length > 0) void this.element.offsetWidth;

    let longest = 0;
    for (const placement of placements) {
      const element = this.cards.get(placement.key)!;
      const delay = (placement.delay ?? 0) * motion;
      longest = Math.max(longest, delay);
      element.style.transitionDuration = `${MOVE_MS * motion}ms`;
      element.style.transitionDelay = `${delay}ms`;
      element.style.transform = transformOf(placement);
      element.style.opacity = String(placement.opacity ?? 1);
    }
    await wait(longest + MOVE_MS * motion);
  }

  shake(card: Card): void {
    if (reducedMotion.matches) return;
    this.cards.get(card)?.animate(
      [{ translate: '0' }, { translate: '-6px' }, { translate: '6px' }, { translate: '0' }],
      { duration: 90, iterations: 2 },
    );
  }
}

function transformOf({ x, y, rotation = 0, scale = 1 }: Placement): string {
  return `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
}

function createCard(card: Card | null): HTMLButtonElement {
  if (!card) {
    const back = h('button', { className: 'card back', type: 'button' });
    back.ariaHidden = 'true';
    return back;
  }
  const suit = suitOf(card);
  const rank = rankOf(card);
  const symbol = SUIT_SYMBOL[suit];
  const corner = (name: string) =>
    h('span', { className: `corner ${name}` }, h('b', {}, rank), h('i', {}, symbol));
  const element = h(
    'button',
    { className: `card ${suit === 'H' || suit === 'D' ? 'red' : 'black'}`, type: 'button' },
    corner('top'),
    h('span', { className: 'pip' }, 'JQK'.includes(rank) ? rank : symbol),
    corner('bottom'),
  );
  element.dataset.card = card;
  element.ariaLabel = cardName(card);
  return element;
}
