import type { Card } from '../core/cards';
import { isWild, type BuracoView } from '../games/buraco/rules';
import { arenaBuracoSlots } from './arenaLayout';
import type { LaidPiles } from './buracoLayout';
import { deckKey } from './deck';
import { h } from './dom';
import { cardName, type Placement, type Point } from './scene';
import type { Rect } from './tableFrame';

export const STOCK_TAP = 'stock';
export const PILE_TAP = 'pile';
/** O monte tem dezenas de cartas, mas só estas são desenhadas. */
export const STOCK_SHOWN = 14;
export const stockKey = (index: number) => `stock-${index}`;
export const mortoKey = (morto: number, index: number) => `morto-${morto}-${index}`;

export interface PilesState {
  view: BuracoView;
  laid: LaidPiles;
  cardWidth: number;
  /** Na Arena, cada monte tem o próprio espaço. */
  slots: ReturnType<typeof arenaBuracoSlots> | null;
  canDraw: boolean;
  canTake: boolean;
  /** A carta escolhida, que pode ser descartada. */
  discard: Card | null;
  /** Descartar encerra a tentativa de sair do emburricado. */
  ending: boolean;
  /** As cartas do monte saem do morto que entrou no lugar dele. */
  mortoAsStock: boolean;
  /** De onde sai a carta que acabou de ser descartada. */
  discardedFrom: string | undefined;
}

interface PileMoves {
  position(element: HTMLElement, rect: Rect): void;
  drawSlots(slots: readonly { rect: Rect; text: string; active?: boolean }[]): void;
  discard(): void;
  inspect(): void;
}

/** O monte, os mortos e o lixo, com as contagens e os botões por cima deles. */
export class PileLayer {
  readonly element = h('div', { className: 'tags' });

  constructor(private readonly on: PileMoves) {}

  clear(): void {
    this.element.replaceChildren();
  }

  /** As cartas dos montes. Desenha também o que fica por cima; antes, chame `clear`. */
  place(state: PilesState): Placement[] {
    const { view, slots, canDraw, canTake, discard } = state;
    if (slots) {
      const reserves = view.mortos.filter((count) => count > 0).length;
      this.on.drawSlots([
        { rect: slots.stock, text: `Compra · ${view.stockCount}`, active: canDraw },
        ...(slots.mortos ? [{ rect: slots.mortos, text: `Mortos · ${reserves}` }] : []),
        { rect: slots.discard, text: view.pile.length > 0 || discard ? '' : 'Descarte · 0', active: Boolean(discard) || canTake },
      ]);
    }
    const shown = Math.min(view.stockCount, STOCK_SHOWN);
    const placements = [...this.stock(state, shown), ...this.mortos(state, shown), ...this.pile(state)];
    if (discard) this.drawDiscard(discard, state);
    else if (view.pile.length > 0) this.drawSeePile(state);
    return placements;
  }

  private stock({ view, laid: { stock, scale, pileRect }, cardWidth, slots, canDraw, canTake, mortoAsStock }: PilesState, shown: number): Placement[] {
    const w = cardWidth * scale;
    if (canDraw) {
      const rise = (shown - 1) * 0.4;
      this.highlight({ x: stock.x - w / 2, y: stock.y - w * 0.7 - rise, width: w, height: w * 1.4 + rise });
    }
    if (canTake) this.highlight(pileRect);
    if (shown > 0 && !slots) {
      this.tag(`Monte · ${view.stockCount}`, { x: stock.x - w / 2, y: stock.y + w * 0.7 + 3 }, canDraw ? 'count draw-ready' : 'count');
    }
    return Array.from({ length: shown }, (_, i) => ({
      key: stockKey(view.stockCount - shown + i),
      from: mortoAsStock ? mortoKey(0, i) : deckKey(i),
      card: null,
      x: stock.x,
      y: stock.y - i * 0.4,
      scale,
      ...(i === shown - 1 && canDraw && { tap: STOCK_TAP, label: 'Comprar uma carta' }),
    }));
  }

  private mortos({ view, laid: { mortos, scale, mortoScale }, cardWidth }: PilesState, used: number): Placement[] {
    return view.mortos.flatMap((count, morto) => Array.from({ length: count }, (_, i) => ({
      key: mortoKey(morto, i),
      from: deckKey(used++),
      card: null,
      x: mortos.x,
      y: mortos.y + (morto === 0 ? 1 : -1) * cardWidth * scale * 0.38 - i * 0.2,
      // Atravessados, como na mesa, para não confundir com o monte.
      rotation: 90,
      scale: mortoScale,
    })));
  }

  private pile({ view, laid, canTake, discardedFrom }: PilesState): Placement[] {
    return view.pile.map((card, i) => ({
      key: card,
      from: discardedFrom,
      card,
      ...laid.pile[i]!,
      scale: laid.scale,
      index: 'pile',
      ...(isWild(card) && { mark: 'wild' }),
      ...(canTake && { look: 'playable' as const, tap: PILE_TAP }),
    }));
  }

  private drawDiscard(card: Card, { view, laid, slots, ending }: PilesState): void {
    const target = h('button', {
      className: 'pile-discard',
      type: 'button',
      ariaLabel: ending ? `Encerrar sem sair e descartar ${cardName(card)}` : `Descartar ${cardName(card)} na pilha`,
      onclick: () => this.on.discard(),
    }, h('span', {}, ending ? 'Encerrar sem sair' : `Descarte · ${view.pileCount}`));
    this.on.position(target, slots?.discard ?? laid.pileRect);
    this.element.append(target);
  }

  private drawSeePile({ view, laid, slots, canTake }: PilesState): void {
    const { x, y, width, height } = laid.pileRect;
    const all = h('button', {
      className: canTake ? 'see-pile draw-ready' : 'see-pile',
      type: 'button', onclick: () => this.on.inspect(),
    }, h('span', {}, `Descarte · ${view.pileCount}`));
    all.ariaLabel = `Ver a pilha de descarte (${view.pileCount} ${view.pileCount === 1 ? 'carta' : 'cartas'})`;
    Object.assign(all.style, slots
      ? { left: `${x + width / 2}px`, top: `${slots.discard.y + slots.discard.height}px` }
      : { left: `${x + width}px`, top: `${y + height}px` });
    this.element.append(all);
  }

  private tag(text: string, at: Point, className: string): void {
    const element = h('span', { className }, text);
    element.style.left = `${at.x}px`;
    element.style.top = `${at.y}px`;
    this.element.append(element);
  }

  private highlight(area: Rect): void {
    const outline = h('div', { className: 'draw-outline', ariaHidden: 'true' });
    this.on.position(outline, area);
    this.element.append(outline);
  }
}
