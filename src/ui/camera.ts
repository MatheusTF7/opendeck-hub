import type { Point } from './scene';
import { nameRotation, seatsAround, type Rect, type Seats, type Side } from './tableFrame';

/** A mesa inclinada, de qualquer jogo: enquadramento, projeção e lugares em volta do tampo. */

/** Raio dos cantos do tampo (ver style.css). */
const CORNER_RADIUS = 46;
/** Largura da borda de madeira (ver style.css). */
const WOOD = 9;
/** Inclinação da mesa que gira, em graus: 0 é vista de cima. */
export const TILT = { start: 32, min: 8, max: 58 };

export interface CameraAngle {
  /** Quanto a mesa girou, em graus, no sentido do relógio. */
  yaw: number;
  tilt: number;
  /** De onde se olha, em alturas da área visível: de longe, os lados da mesa ficam quase paralelos. */
  distance?: number;
}

/** Como cada mesa inclinada começa. A fixa não gira: inclina menos, para ocupar também os lados. */
export const START_ANGLE = {
  outside: { yaw: 0, tilt: TILT.start },
  fixed: { yaw: 0, tilt: 24, distance: 3.6 },
} satisfies Record<string, CameraAngle>;

export interface Camera {
  /** `depth` px abaixo do tampo, para desenhar a espessura dele. */
  transform(depth?: number): string;
  origin: string;
  /** Deslocamento aplicado, limitado ao que pode se mover na área visível. */
  pan: Point;
  /** Onde um ponto do tampo aparece na tela. */
  project(point: Point): Point;
}

export const centerOf = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

/** Enquadra a mesa e aplica a aproximação sobre a projeção. */
export function cameraOver(
  area: Rect,
  plan: Rect,
  { yaw, tilt, distance: away = 2.5 }: CameraAngle,
  zoom = 1,
  pan: Point = { x: 0, y: 0 },
): Camera & { scale: number; seen: { width: number; height: number } } {
  const center = centerOf(plan);
  const target = centerOf(area);
  const distance = Math.max(area.height, area.width * 0.6) * away;
  const [turn, lean] = [(yaw * Math.PI) / 180, (tilt * Math.PI) / 180];
  const see = (scale: number, { x, y }: Point) => {
    const across = (x * Math.cos(turn) - y * Math.sin(turn)) * scale;
    const along = (x * Math.sin(turn) + y * Math.cos(turn)) * scale;
    const near = distance / Math.max(distance - along * Math.sin(lean), 1);
    return { x: across * near, y: along * Math.cos(lean) * near };
  };
  const [w, l] = [plan.width / 2, plan.height / 2];
  const cut = CORNER_RADIUS * 0.293;
  const edge = [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [
    { x: i * w, y: j * (l - CORNER_RADIUS) },
    { x: i * (w - cut), y: j * (l - cut) },
    { x: i * (w - CORNER_RADIUS), y: j * l },
  ]));
  const bounds = (scale: number) => {
    const seen = edge.map((point) => see(scale, point));
    const [xs, ys] = [seen.map(({ x }) => x), seen.map(({ y }) => y)];
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  let scale = 0;
  for (let step = 2; step > 0.001; step /= 2) {
    const { left, right, top, bottom } = bounds(scale + step);
    if (right - left <= area.width && bottom - top <= area.height) scale += step;
  }
  const { left, right, top, bottom } = bounds(scale);
  const clampPan = (offset: number, viewSize: number, tableSize: number) => {
    const extra = Math.max((zoom * tableSize - viewSize) / 2, 0);
    return extra === 0 ? 0 : Math.min(Math.max(offset, -extra), extra);
  };
  const offset = { x: clampPan(pan.x, area.width, right - left), y: clampPan(pan.y, area.height, bottom - top) };
  const move = {
    x: target.x - center.x - (zoom * (left + right)) / 2 + offset.x,
    y: target.y - center.y - (zoom * (top + bottom)) / 2 + offset.y,
  };
  return {
    scale,
    seen: { width: right - left, height: bottom - top },
    pan: offset,
    origin: `${center.x}px ${center.y}px`,
    transform: (depth = 0) =>
      `translate(${move.x}px, ${move.y}px) scale(${zoom}) perspective(${distance}px) rotateX(${tilt}deg) ` +
      `translateZ(${-depth}px) rotateZ(${yaw}deg) scale(${scale})`,
    project({ x, y }) {
      const seen = see(scale, { x: x - center.x, y: y - center.y });
      return { x: center.x + move.x + zoom * seen.x, y: center.y + move.y + zoom * seen.y };
    },
  };
}
/** O tampo visto de cima, na proporção que preenche a área quando visto do próprio lugar. */
export function tablePlan(area: Rect, fixed = false): Rect {
  const { x, y } = centerOf(area);
  const sized = (width: number, height: number) => ({ x: x - width / 2, y: y - height / 2, width, height });
  const angle = fixed ? START_ANGLE.fixed : START_ANGLE.outside;
  // Longe de um quadrado, a mesa que gira encolheria demais ao ser vista de lado.
  let [low, high] = fixed ? [0.2, 4] : [0.5, 1.9];
  for (let i = 0; i < 16; i++) {
    const ratio = (low + high) / 2;
    const { seen } = cameraOver(area, sized(area.width, area.width * ratio), angle);
    // Enquanto sobra largura, a mesa está comprida demais.
    if (area.width - seen.width > area.height - seen.height) high = ratio;
    else low = ratio;
  }
  const whole = sized(area.width, area.width * low);
  const { scale } = cameraOver(area, whole, angle);
  return sized(whole.width * scale, whole.height * scale);
}

/** Gira um ponto em volta do centro do tampo, em quartos de volta no sentido do relógio. */
export function turnPoint({ x, y }: Point, plan: Rect, quarters: number): Point {
  const center = centerOf(plan);
  const turns = ((quarters % 4) + 4) % 4;
  let [dx, dy] = [x - center.x, y - center.y];
  for (let i = 0; i < turns; i++) [dx, dy] = [-dy, dx];
  return { x: center.x + dx, y: center.y + dy };
}

/** Um retângulo do tampo, visto por quem está a `turn` quartos de volta. */
export function turnRect(rect: Rect, plan: Rect, turn: number): Rect {
  const { x, y } = turnPoint(centerOf(rect), plan, turn);
  const [width, height] = turn % 2 === 0 ? [rect.width, rect.height] : [rect.height, rect.width];
  return { x: x - width / 2, y: y - height / 2, width, height };
}

/** Lado em que `side` aparece depois de a mesa girar `turn` quartos de volta. */
export const seenSide = (side: Side, turn: number) => ((((side - turn) % 4) + 4) % 4) as Side;

/**
 * Os lugares em volta do tampo. `turn` são os quartos de volta que a mesa já girou. As posições saem
 * como se ela estivesse parada e a pessoa tivesse mudado de lado: assim as cartas sempre ficam de pé
 * para quem olha. `still` é o meio da mesa antes de girar.
 */
export function seatsOnTable(
  plan: Rect, cardWidth: number, sides: readonly Side[], showHands: boolean, turn = 0,
): { seats: Seats; still: Rect } {
  const cloth = { x: plan.x + WOOD, y: plan.y + WOOD, width: plan.width - 2 * WOOD, height: plan.height - 2 * WOOD };
  const { inner, names, hands } = seatsAround(cloth, cardWidth, sides, showHands);
  const seats: Seats = { inner: turnRect(inner, plan, turn), names: {}, hands: {} };
  const origin = { x: 0, y: 0, width: 0, height: 0 };
  for (const side of sides) {
    if (side === 0) continue;
    const name = names[side]!;
    const hand = hands[side]!;
    seats.names[side] = {
      ...name,
      ...turnPoint(name, plan, turn),
      away: turnPoint(name.away, origin, turn),
      rotation: nameRotation(seenSide(side, turn)),
    };
    seats.hands[side] = { ...hand, ...turnPoint(hand, plan, turn) };
  }
  return { seats, still: inner };
}
