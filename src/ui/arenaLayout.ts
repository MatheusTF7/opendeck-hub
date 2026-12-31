import type { LaidPiles } from './buracoLayout';
import type { Rect, Side } from './tableFrame';

const GAP = 8;
/** Altura do nome dentro de cada vaga (ver `.arena-slot span` em style.css). */
export const SLOT_LABEL = 18;

function arenaSlots({ x, y, width, height }: Rect, count: number): Rect[] {
  const slotWidth = (width - (count - 1) * GAP) / count;
  return Array.from({ length: count }, (_, i) => ({ x: x + i * (slotWidth + GAP), y, width: slotWidth, height }));
}

export function slotCenter({ x, y, width, height }: Rect) {
  return { x: x + width / 2, y: y + (height - SLOT_LABEL) / 2 + 2 };
}

/** Uma vaga por jogador, em cruz: a de cada um fica do lado em que ele está. `scale` é o da carta. */
export function trickSlots(area: Rect, cardWidth: number, largest: number): { scale: number; slots: Record<Side, Rect> } {
  const around = 10;
  const scale = Math.min(
    largest,
    ((area.width - 2 * GAP) / 3 - around) / cardWidth,
    ((area.height - GAP) / 2 - SLOT_LABEL - around) / (cardWidth * 1.4),
  );
  const width = cardWidth * scale + around;
  const height = cardWidth * 1.4 * scale + SLOT_LABEL + around;
  const x = area.x + (area.width - width) / 2;
  const y = area.y + (area.height - height) / 2;
  const at = (across: number, down: number) => ({
    x: x + across * (width + GAP), y: y + (down * (height + GAP)) / 2, width, height,
  });
  return { scale, slots: { 0: at(0, 1), 1: at(1, 0), 2: at(0, -1), 3: at(-1, 0) } };
}

/** Em uma área mais alta que larga, o lixo fica embaixo, com a largura toda. */
export function arenaBuracoSlots(area: Rect, hasMortos: boolean) {
  if (area.height > area.width) {
    const height = (area.height - GAP) / 2;
    const [stock, mortos] = arenaSlots({ ...area, height }, hasMortos ? 2 : 1);
    return { stock: stock!, mortos, discard: { ...area, y: area.y + height + GAP, height } };
  }
  const slots = arenaSlots(area, hasMortos ? 3 : 2);
  return { stock: slots[0]!, mortos: hasMortos ? slots[1] : undefined, discard: slots.at(-1)! };
}

export function arenaBuracoPiles(area: Rect, cardWidth: number, count: number, closed: boolean, hasMortos: boolean): LaidPiles {
  const { stock, mortos, discard } = arenaBuracoSlots(area, hasMortos);
  const scale = Math.max(0.1, Math.min((stock.width - 12) * 0.64 / cardWidth, (stock.height - 27) / (cardWidth * 1.4), 1));
  const width = cardWidth * scale;
  const step = width * 0.4;
  const visible = closed ? 1 : Math.max(1, Math.min(count, Math.floor((discard.width - 12 - width) / step) + 1));
  const center = slotCenter(discard);
  return {
    scale,
    stock: slotCenter(stock),
    mortos: slotCenter(mortos ?? stock),
    mortoScale: scale * 0.65,
    pile: Array.from({ length: count }, (_, i) => ({
      x: center.x + (Math.max(i - (count - visible), 0) - (visible - 1) / 2) * step,
      y: center.y,
    })),
    pileRect: { ...discard, height: discard.height - SLOT_LABEL },
  };
}

/**
 * Duas pilhas no meio da área: lado a lado ou, com a mesa girada de lado, uma sobre a outra. `turn` são
 * os quartos de volta da mesa: cada pilha continua no mesmo lugar do tampo. `label` é a altura do nome.
 */
export function pairPiles(
  { x, y, width, height }: Rect, cardWidth: number, { largest, label, turn = 0 }: { largest: number; label: number; turn?: number },
): { scale: number; first: Rect; second: Rect } {
  const cardHeight = cardWidth * 1.4;
  const upright = turn % 2 !== 0;
  const [across, down] = upright ? [1, 2] : [2, 1];
  const scale = Math.max(0.1, Math.min(
    largest,
    (width - (across - 1) * GAP) / (cardWidth * 1.2 * across),
    ((height - (down - 1) * GAP) / down - label - 4) / (cardHeight * 1.1),
  ));
  const pile = { width: cardWidth * scale * 1.2, height: cardHeight * scale * 1.1 + label };
  const left = x + (width - across * pile.width - (across - 1) * GAP) / 2;
  const top = y + (height - down * pile.height - (down - 1) * GAP) / 2;
  const slots = [
    { x: left, y: top, ...pile },
    { x: left + (across - 1) * (pile.width + GAP), y: top + (down - 1) * (pile.height + GAP), ...pile },
  ] as const;
  // A meia volta, ou um quarto para o outro lado, troca as duas de posição.
  const quarter = ((turn % 4) + 4) % 4;
  const [first, second] = quarter < 2 ? slots : [slots[1], slots[0]];
  return { scale, first, second };
}
