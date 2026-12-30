import type { Point } from './scene';

/**
 * O que é igual em toda mesa, de qualquer jogo e visualização: como a tela se divide e onde fica
 * cada jogador. Em pé, os botões ficam em cima e as ações junto da mão; deitado, tudo isso vai para
 * uma coluna ao lado, e a mesa e a mão usam a altura inteira.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Lado da mesa visto por quem joga: 0 embaixo, 1 direita, 2 em cima, 3 esquerda. */
export type Side = 0 | 1 | 2 | 3;

/** Celular deitado: pouca altura para tudo. */
export const LOW_HEIGHT = 480;

export const isWide = (width: number, height: number) => width >= 480 && width > height;

/** Largura da coluna de ações, com a tela deitada. */
export const actionsWidth = (width: number) => Math.round(Math.min(Math.max(width * 0.2, 148), 260));

/** O nome de um jogador, ao longo da borda dele. */
export interface NameSpot extends Point {
  /** Para onde o nome cresce a partir do ponto; zero quando fica centrado nele. */
  away: Point;
  maxWidth: number;
  rotation: 0 | 90 | -90;
}

/** A mão fechada de um jogador. O ponto é o centro dela. */
export interface HandSpot extends Point {
  /** Espaço da borda para dentro da mesa. */
  depth: number;
  /** Espaço ao longo da borda. */
  length: number;
}

export interface Seats {
  /** O que sobra no meio, para as cartas da mesa. */
  inner: Rect;
  names: Partial<Record<Side, NameSpot>>;
  hands: Partial<Record<Side, HandSpot>>;
}

/** Altura de cada nome (ver `.plate` em style.css). */
export const NAME_HEIGHT = 24;
const NAME_LENGTH = 116;
const EDGE = 4;
/** Os cantos da mesa são redondos. */
const CORNER = 30;
const NAME_GAP = 6;
const PADDING = 6;
const NAME_ROTATIONS = [0, 90, 0, -90] as const;

export const nameRotation = (side: Side) => NAME_ROTATIONS[side];

/**
 * Os outros jogadores em volta da mesa: o nome e, ao lado dele, a mão. Nas laterais, os dois ficam
 * na vertical. `middle` é a altura em que ficam os das laterais, se não for o meio.
 */
export function seatsAround(
  surface: Rect,
  cardWidth: number,
  sides: readonly Side[],
  showHands: boolean,
  middle = surface.y + surface.height / 2,
): Seats {
  const { x, y, width, height } = surface;
  const handDepth = showHands ? Math.min(Math.max(Math.min(width, height) * 0.085, 28), 56, cardWidth * 1.4) : 0;
  const depth = Math.max(NAME_HEIGHT, handDepth);
  const names: Seats['names'] = {};
  const hands: Seats['hands'] = {};
  for (const side of sides) {
    if (side === 0) continue;
    const top = side === 2;
    const edge = top ? width : height;
    const across = top ? y + EDGE + depth / 2 : side === 1 ? x + width - EDGE - depth / 2 : x + EDGE + depth / 2;
    const at = (along: number): Point => (top ? { x: along, y: across } : { x: across, y: along });
    const length = showHands ? Math.min(edge * 0.3, (handDepth / 1.4) * 5) : 0;
    const maxWidth = Math.max(Math.min(NAME_LENGTH, edge - 2 * CORNER - length - NAME_GAP), 0);
    const center = top ? x + width / 2 : middle;
    // Em uma borda curta, a mão sai do meio para o nome caber antes dela.
    const first = (top ? x : y) + CORNER + maxWidth + NAME_GAP + length / 2;
    const hand = showHands ? Math.max(center, first) : center;
    hands[side] = { ...at(hand), depth: handDepth, length };
    names[side] = {
      ...at(showHands ? hand - length / 2 - NAME_GAP : center),
      away: showHands ? (top ? { x: -1, y: 0 } : { x: 0, y: -1 }) : { x: 0, y: 0 },
      maxWidth,
      rotation: nameRotation(side),
    };
  }
  const beside = sides.includes(1) || sides.includes(3) ? depth + 2 * EDGE : PADDING;
  const above = sides.includes(2) ? depth + 2 * EDGE : PADDING;
  return {
    inner: { x: x + beside, y: y + above, width: width - 2 * beside, height: Math.max(height - above - PADDING, 1) },
    names,
    hands,
  };
}
