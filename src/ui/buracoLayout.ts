import type { Point } from './scene';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Zones {
  /** Nomes e mãos fechadas dos outros. */
  players: Rect;
  /** Monte, mortos e lixo. */
  piles: Rect;
  theirs: Rect;
  ours: Rect;
}

const HEADER = 86;
const PLAYERS = 58;
/** Respiro entre os jogos e as outras faixas. */
const PADDING = 6;
const MARGIN = 10;

/** Em pé: uma faixa sob a outra. Deitado: os jogos de cada dupla nos lados e o resto no meio. */
export function zones(width: number, bottom: number, cardWidth: number): Zones {
  const inner = width - 2 * MARGIN;
  if (width > bottom * 1.6) {
    const side = inner * 0.34;
    const middle = { x: MARGIN + side + 8, width: inner - 2 * side - 16 };
    const column = { y: HEADER, width: side, height: bottom - HEADER };
    return {
      players: { ...middle, y: HEADER, height: PLAYERS },
      piles: { ...middle, y: HEADER + PLAYERS, height: bottom - HEADER - PLAYERS },
      theirs: { ...column, x: MARGIN },
      ours: { ...column, x: width - MARGIN - side },
    };
  }
  const full = { x: MARGIN, width: inner };
  const pilesHeight = cardWidth * PILE_SCALE * 1.4 + 10;
  const top = HEADER + PLAYERS;
  const melds = (bottom - top - pilesHeight) / 2;
  return {
    players: { ...full, y: HEADER, height: PLAYERS },
    theirs: { ...full, y: top + PADDING, height: melds - 2 * PADDING },
    piles: { ...full, y: top + melds, height: pilesHeight },
    ours: { ...full, y: top + melds + pilesHeight + PADDING, height: melds - 2 * PADDING },
  };
}

export const PILE_SCALE = 0.68;

/** O índice ocupa 27% da largura da carta: com este passo, ele aparece inteiro. */
const STEP = 0.29;
const GAP = 10;

export interface LaidOut {
  scale: number;
  step: number;
  /** Parte da altura de cada carta que a linha de baixo não cobre. */
  visible: number;
  /** Centro da primeira carta de cada jogo. */
  starts: Point[];
}

/** Distribui jogos de `sizes` cartas em linhas, no maior tamanho que couber na área. */
export function flowMelds(sizes: readonly number[], area: Rect, cardWidth: number): LaidOut {
  const attempt = (scale: number, overlap: number) => {
    const w = cardWidth * scale;
    const h = w * 1.4;
    const step = w * STEP;
    const starts: Point[] = [];
    let x = 0;
    let line = 0;
    for (const size of sizes) {
      const length = w + (size - 1) * step;
      if (x > 0 && x + length > area.width) {
        x = 0;
        line++;
      }
      starts.push({ x: area.x + x + w / 2, y: area.y + line * h * overlap + h / 2 });
      x += length + GAP;
    }
    return { scale, step, visible: Math.min(overlap, 1), starts, fits: line * h * overlap + h <= area.height };
  };
  // Primeiro linhas inteiras; depois, uma cobrindo a base da outra; por fim, cartas menores.
  for (const [largest, smallest, overlap] of [[0.68, 0.5, 1.08], [0.6, 0.42, 0.62], [0.4, 0.2, 0.62]] as const) {
    for (let scale: number = largest; scale >= smallest - 0.001; scale -= 0.04) {
      const { fits, ...laid } = attempt(scale, overlap);
      if (fits) return laid;
    }
  }
  const { fits: _, ...laid } = attempt(0.2, 0.62);
  return laid;
}
