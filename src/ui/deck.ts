import type { Placement, Point } from './scene';

/** Posições do monte de cartas fechadas. Serve para qualquer jogo do hub. */
export type DeckPose =
  | { kind: 'stack' }
  /** Duas metades lado a lado, prontas para intercalar. */
  | { kind: 'split' }
  /** As metades caem intercaladas, uma carta por vez. */
  | { kind: 'riffle' }
  /** `position` cartas de cima erguidas para o lado. */
  | { kind: 'cut'; position: number }
  /** A parte de baixo passa por cima da que foi erguida. */
  | { kind: 'crossing'; position: number }
  /** O monte fechado depois do corte. */
  | { kind: 'joined'; position: number };

/** Quanto cada carta levanta a pilha, em px. */
const THICKNESS = 0.4;

export const deckKey = (index: number) => `deck-${index}`;

/** `deck-0` é a carta de baixo. */
export function deckPlacements(
  pose: DeckPose,
  size: number,
  center: Point,
  cardWidth: number,
): Placement[] {
  const side = cardWidth * 0.62;
  const half = Math.floor(size / 2);
  const levels: Placement[] = [];
  for (let i = 0; i < size; i++) {
    let level = i;
    let x = 0;
    let height = i;
    let rotation = 0;
    let delay = 0;
    let lift = 0;

    if (pose.kind === 'split') {
      const right = i >= half;
      x = right ? side : -side;
      rotation = right ? 7 : -7;
      height = right ? i - half : i;
    } else if (pose.kind === 'riffle') {
      level = i < half ? Math.min(i * 2, size - 1) : Math.min((i - half) * 2 + 1, size - 1);
      height = level;
      delay = level * 9;
    } else if (pose.kind !== 'stack') {
      const bottom = size - pose.position;
      const isTop = i >= bottom;
      if (pose.kind === 'cut') {
        x = isTop ? side : -side;
        height = isTop ? i - bottom : i;
      } else {
        // Quem estava embaixo agora fica por cima.
        level = isTop ? i - bottom : i + pose.position;
        height = level;
        if (pose.kind === 'crossing') {
          x = side;
          lift = isTop ? 0 : cardWidth * 0.3;
        }
      }
    }
    levels[level] = {
      key: deckKey(i),
      card: null,
      x: center.x + x,
      y: center.y - height * THICKNESS - lift,
      rotation,
      delay,
    };
  }
  return levels;
}
