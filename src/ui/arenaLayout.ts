import type { Field, LaidPiles, Rect, Side } from './buracoLayout';

const GAP = 8;

export const isArenaWide = (width: number, height: number) => width >= 520 && width > height;

export function arenaSlots({ x, y, width, height }: Rect, count: number): Rect[] {
  const slotWidth = (width - (count - 1) * GAP) / count;
  return Array.from({ length: count }, (_, i) => ({ x: x + i * (slotWidth + GAP), y, width: slotWidth, height }));
}

export function slotCenter({ x, y, width, height }: Rect) {
  return { x: x + width / 2, y: y + (height - 18) / 2 + 2 };
}

export function arenaBuraco(area: Rect, cardWidth: number, seats: number, wide: boolean) {
  const { x, y, width, height } = area;
  const field = (rect: Rect, sides: Side[]): Field => ({
    sides,
    rect,
    melds: { x: rect.x + 8, y: rect.y + 24, width: rect.width - 16, height: Math.max(rect.height - 30, 1) },
  });
  const ours: Side[] = seats === 4 ? [0, 2] : [0];
  const rivals: Side[] = seats === 4 ? [3, 1] : [2];
  const awayFields = (rect: Rect) => seats === 3
    ? arenaSlots(rect, 2).map((part, i) => field(part, [i === 0 ? 3 : 1]))
    : [field(rect, rivals)];
  if (wide) {
    const pileWidth = Math.min(width * 0.38, cardWidth * 4.5);
    const fieldSpace = width - pileWidth - GAP * 2;
    const fieldWidth = seats === 3 ? (fieldSpace - GAP) / 3 : fieldSpace / 2;
    const awayWidth = fieldSpace - fieldWidth;
    const away = { x: x + width - awayWidth, y, width: awayWidth, height };
    const pileHeight = Math.min(height, cardWidth * 1.4 + 24);
    return {
      ours: field({ x, y, width: fieldWidth, height }, ours),
      rivals: awayFields(away),
      piles: { x: x + fieldWidth + GAP, y: y + (height - pileHeight) / 2, width: pileWidth, height: pileHeight },
    };
  }
  const pileHeight = Math.min(cardWidth * 1.4 + 22, height * 0.36);
  const fieldHeight = (height - pileHeight - GAP * 2) / 2;
  const away = { x, y, width, height: fieldHeight };
  return {
    ours: field({ ...away, y: y + height - fieldHeight }, ours),
    rivals: awayFields(away),
    piles: { x, y: y + fieldHeight + GAP, width, height: pileHeight },
  };
}

export function arenaBuracoPiles(area: Rect, cardWidth: number, count: number, closed: boolean): LaidPiles {
  const [stock, mortos, discard] = arenaSlots(area, 3) as [Rect, Rect, Rect];
  const scale = Math.max(0.1, Math.min((stock.width - 12) * 0.64 / cardWidth, (stock.height - 27) / (cardWidth * 1.4), 1));
  const width = cardWidth * scale;
  const step = width * 0.31;
  const visible = closed ? 1 : Math.max(1, Math.min(count, Math.floor((discard.width - 12 - width) / step) + 1));
  const center = slotCenter(discard);
  return {
    scale,
    stock: slotCenter(stock),
    mortos: slotCenter(mortos),
    mortoScale: scale * 0.65,
    pile: Array.from({ length: count }, (_, i) => ({
      x: center.x + (Math.max(i - (count - visible), 0) - (visible - 1) / 2) * step,
      y: center.y,
    })),
    pileRect: { ...discard, height: discard.height - 18 },
  };
}
