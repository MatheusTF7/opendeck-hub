import { readSaved, writeSaved } from '../net/storage';
import type { Point } from './scene';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Como os jogos baixados aparecem. A escolha só vale neste aparelho. */
export type MeldStyle = 'compact' | 'auto' | 'columns' | 'rows';

export const MELD_STYLES: readonly { id: MeldStyle; label: string; about: string }[] = [
  { id: 'compact', label: 'Reduzidas', about: 'Só o valor e o naipe de cada carta: cabe muito mais na mesa' },
  { id: 'auto', label: 'Inteiras', about: 'Distribuição automática conforme a visão da mesa' },
  { id: 'columns', label: 'Inteiras, em colunas', about: 'Uma carta abaixo da outra' },
  { id: 'rows', label: 'Inteiras, em linhas', about: 'Uma carta ao lado da outra' },
];

const STYLE_KEY = 'buraco-melds';

export function currentMeldStyle(): MeldStyle {
  const saved = readSaved(STYLE_KEY);
  return MELD_STYLES.find(({ id }) => id === saved)?.id ?? 'compact';
}

export const chooseMeldStyle = (style: MeldStyle) => writeSaved(STYLE_KEY, style);

/** Lado da mesa visto por quem joga: 0 embaixo, 1 direita, 2 em cima, 3 esquerda. */
export type Side = 0 | 1 | 2 | 3;

/** Uma zona de jogos, com os lugares dos jogadores que a compartilham. */
export interface Field {
  rect: Rect;
  melds: Rect;
  sides: readonly Side[];
}

export function meldSides(seats: number): { ours: Side[]; opponents: Side[] } {
  return {
    ours: seats === 4 ? [0, 2] : [0],
    opponents: seats === 2 ? [2] : [3, 1],
  };
}

/** O nome de um jogador. `x` é a ponta esquerda, e `y`, o meio. */
export interface Pill extends Point {
  maxWidth: number;
  /** Espaço para a mão fechada dentro dele; 0 se ela fica fora. */
  inset: number;
}

/** A mão fechada dos outros jogadores. */
export interface HandSpot extends Point {
  rotation: 0 | 90;
  scale: number;
  /** Quanto a mão abre no máximo, da primeira à última carta. */
  spread: number;
}

export interface TableLayout {
  /** Deitado: a mesa inteira de uma vez, com os adversários dos lados. Em pé: uma faixa sob a outra. */
  wide: boolean;
  /** Altura de cada nome. */
  strip: number;
  /** A borda da mesa; em pé não há. */
  rim: Rect | null;
  ours: Field;
  opponents: Field;
  /** Monte, mortos e lixo. */
  piles: Rect;
  /** Espaço para o nome do parceiro, entre o monte e o lixo. */
  pilesGap: number;
  pills: Partial<Record<Side, Pill>>;
  hands: Partial<Record<Side, HandSpot>>;
}

export interface TableSize {
  width: number;
  height: number;
  cardWidth: number;
  /** Altura da mão deste lugar. */
  handHeight: number;
  /** Espaço reservado para os avisos e controles acima da mão. */
  promptHeight?: number;
}

/** O que está na mesa e muda a divisão do espaço, no celular em pé. */
export interface TableContent {
  seats: number;
  /** Quantas cartas tem cada jogo, por zona. */
  ours: readonly number[];
  opponents: readonly number[];
  style: MeldStyle;
}

const MARGIN = 6;
const PADDING = 6;
const RIM = 5;
/** Placar, em pé. */
const HEADER = 60;
/** Tela baixa: celular deitado ou pequeno. */
const LOW = 650;
/** Nos celulares deitados o aviso e os botões também encolhem (ver style.css). */
export const VERY_LOW = 480;
/** O botão em cada canto de cima, deitado (ver style.css). */
const CORNER = 52;

export const isWide = (width: number, height: number) => width >= 600 && width > height;

const inset = ({ x, y, width, height }: Rect, top: number): Rect => ({
  x: x + PADDING,
  y: y + top,
  width: width - 2 * PADDING,
  height: height - top - PADDING,
});

/** Vista do próprio lugar. */
export function tableLayout(size: TableSize, content: TableContent): TableLayout {
  const { width, height, cardWidth } = size;
  const strip = height < LOW ? 30 : 38;
  const scale = Math.min(0.36, (strip - 8) / (cardWidth * 1.4));
  const backWidth = cardWidth * scale;
  const spread = width < 360 ? 8 : 14;
  const horizontal = isWide(width, height);
  const pills: TableLayout['pills'] = {};
  const hands: TableLayout['hands'] = {};
  const sit = (side: Side, x: number, y: number, maxWidth: number) => {
    const held = backWidth + spread;
    pills[side] = { x, y, maxWidth, inset: held + 10 };
    hands[side] = { x: x + 6 + held / 2, y, rotation: 0, scale, spread };
  };
  const people = { pills, hands };
  return horizontal ? wide(size, content, strip, sit, people) : tall(size, content, strip, sit, people);
}

type Sit = (side: Side, x: number, y: number, maxWidth: number) => void;
type People = Pick<TableLayout, 'pills' | 'hands'>;

function wide(
  { width, height, cardWidth, handHeight, promptHeight }: TableSize,
  { seats }: TableContent,
  strip: number,
  sit: Sit,
  { pills, hands }: People,
): TableLayout {
  const low = height <= VERY_LOW;
  const pileHeight = cardWidth * 1.4 * (low ? 0.84 : 0.72);
  const bottom = height - handHeight - (promptHeight ?? (low ? 44 : 58));
  const top = MARGIN + pileHeight + 8;
  const rim = { x: MARGIN, y: MARGIN + pileHeight * 0.32, width: width - 2 * MARGIN, height: 0 };
  rim.height = bottom - rim.y;
  const inner = { x: rim.x + RIM, y: rim.y + RIM, width: rim.width - 2 * RIM, height: rim.height - 2 * RIM };
  const y = inner.y + strip / 2 + 4;
  const meldTop = Math.max(top, y + strip / 2) + 19;
  const field = (x: number, sides: readonly Side[]): Field => {
    const rect = { x, y: inner.y, width: inner.width / 2, height: inner.height };
    return { rect, melds: inset(rect, meldTop - inner.y), sides };
  };
  const pileWidth = Math.min(inner.width * 0.46, 500);
  const piles = { x: (width - pileWidth) / 2, y: MARGIN, width: pileWidth, height: pileHeight };
  const pilesGap = seats === 4 ? Math.min(pileWidth * 0.34, 170) : 0;
  const right = piles.x + pileWidth + 8;
  if (seats === 2) {
    sit(2, right, y, width - MARGIN - CORNER - right);
  } else {
    const left = inner.x + CORNER;
    sit(3, left, y, piles.x - left - 8);
    sit(1, right, y, width - MARGIN - CORNER - right);
    sit(2, (width - pilesGap) / 2, MARGIN + strip / 2, pilesGap);
  }
  const sides = meldSides(seats);
  return {
    wide: true, strip, rim, pills, hands, piles, pilesGap,
    ours: field(inner.x, sides.ours),
    opponents: field(width / 2, sides.opponents),
  };
}

function tall(
  { width, height, cardWidth, handHeight, promptHeight = 88 }: TableSize,
  content: TableContent,
  strip: number,
  sit: Sit,
  { pills, hands }: People,
): TableLayout {
  const { seats } = content;
  const full = { x: MARGIN, width: width - 2 * MARGIN };
  const top = HEADER + 4;
  const bottom = height - handHeight - promptHeight;
  const pilesHeight = cardWidth * 1.4 * (height < LOW ? 0.5 : 0.62) + 14;
  const room = bottom - top - pilesHeight;
  const head = strip + 8;
  const share = room * split(content, full.width, room, head, cardWidth);
  const sides = meldSides(seats);
  const field = (rect: Rect, sides: readonly Side[]): Field => ({ rect, melds: inset(rect, head), sides });
  const opponents = field({ ...full, y: top, height: share }, sides.opponents);
  const ours = field({ ...full, y: top + share + pilesHeight, height: room - share }, sides.ours);
  const y = top + 4 + strip / 2;
  const maxWidth = full.width * 0.36;
  if (seats === 4) {
    sit(3, full.x + 4, y, maxWidth);
    sit(1, full.x + full.width - 4 - maxWidth, y, maxWidth);
    sit(2, full.x + 4, ours.rect.y + 4 + strip / 2, maxWidth);
  } else sit(2, full.x + 4, y, full.width * 0.6);
  return {
    wide: false,
    strip,
    rim: null,
    ours,
    opponents,
    piles: { x: full.x + 8, width: full.width - 16, y: top + share + 6, height: pilesHeight - 12 },
    pilesGap: 0,
    pills,
    hands,
  };
}

/** Parte da altura para os jogos dos outros: quem tem mais jogos ganha espaço, se isso aumentar as cartas. */
function split(
  { opponents, ours, style }: TableContent,
  width: number,
  room: number,
  head: number,
  card: number,
): number {
  const quality = (sizes: readonly number[], height: number) => {
    if (sizes.length === 0) return Infinity;
    const { scale, visible, mini } = packMelds(sizes, inset({ x: 0, y: 0, width, height }, head), card, style);
    if (mini) return scale * MINI[mini].text;
    return visible < 1 ? scale * 0.8 : scale;
  };
  let best = { share: 0.5, quality: 0 };
  for (const share of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65]) {
    const worst = Math.min(
      quality(opponents, room * share),
      quality(ours, room * (1 - share)),
    );
    if (worst > best.quality * 1.05) best = { share, quality: worst };
  }
  return best.share;
}

// ---- Terceira pessoa ----

/** Distância de quem olha, em alturas da área visível. */
const DISTANCE = 2.5;
/** Raio dos cantos do tampo (ver style.css). */
const CORNER_RADIUS = 46;
/** Largura da borda de madeira (ver style.css). */
const WOOD = 9;
/** Inclinação da mesa, em graus: 0 é vista de cima. */
export const TILT = { start: 32, min: 8, max: 58 };

export interface CameraAngle {
  /** Quanto a mesa girou, em graus, no sentido do relógio. */
  yaw: number;
  tilt: number;
}

export interface Camera {
  /** `depth` px abaixo do tampo, para desenhar a espessura dele. */
  transform(depth?: number): string;
  origin: string;
  /** Deslocamento aplicado, limitado ao que pode se mover na área visível. */
  pan: Point;
  /** Onde um ponto do tampo aparece na tela. */
  project(point: Point): Point;
}

const centerOf = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

/** Enquadra a mesa e aplica a aproximação sobre a projeção. */
export function cameraOver(
  area: Rect,
  plan: Rect,
  { yaw, tilt }: CameraAngle,
  zoom = 1,
  pan: Point = { x: 0, y: 0 },
): Camera & { scale: number } {
  const center = centerOf(plan);
  const target = centerOf(area);
  const distance = Math.max(area.height, area.width * 0.6) * DISTANCE;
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

/** O tampo visto de cima, do tamanho que preenche a área quando visto do próprio lugar. */
export function tablePlan(area: Rect, fixed = false): Rect {
  const { x, y } = centerOf(area);
  const sized = (width: number, height: number) => ({ x: x - width / 2, y: y - height / 2, width, height });
  // Longe de um quadrado, a mesa encolheria demais ao ser vista de lado.
  const ratio = Math.min(Math.max((area.height * (fixed ? 1.55 : 1.35)) / area.width, 0.62), fixed ? 2.5 : 1.8);
  const whole = sized(area.width, area.width * ratio);
  const { scale } = cameraOver(area, whole, { yaw: 0, tilt: TILT.start });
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

/**
 * O tampo inteiro, com os lugares em volta e as duas zonas separadas pelas pilhas.
 * `turn` são os quartos de volta que a mesa já girou. As posições saem como se ela estivesse
 * parada e a pessoa tivesse mudado de lado: assim as cartas sempre ficam de pé para quem olha.
 */
export function outsideLayout(plan: Rect, cardWidth: number, seats: number, turn = 0): TableLayout {
  const cardHeight = cardWidth * 1.4;
  const center = centerOf(plan);
  const [width, height] = turn % 2 === 0 ? [plan.width, plan.height] : [plan.height, plan.width];
  const inner = {
    x: center.x - width / 2 + WOOD, y: center.y - height / 2 + WOOD, width: width - 2 * WOOD, height: height - 2 * WOOD,
  };
  const short = Math.min(inner.width, inner.height);
  const scale = Math.min(0.8, (short * 0.11) / cardHeight);
  const depth = cardHeight * scale + 8;
  const strip = Math.min(Math.max(short * 0.08, 18), 30);
  const spread = short * 0.2;
  const sides = meldSides(seats);
  const taken = [...sides.ours, ...sides.opponents].filter((side) => side !== 0);
  /** Quem está em cada lado de quem olha. */
  const at = (seen: Side) => taken.find((side) => (((side - turn) % 4) + 4) % 4 === seen);
  const [near, right, far, left] = [at(0), at(1), at(2), at(3)];
  const edge = depth + 6;
  const sideMargin = seats === 4 ? edge : 6;
  // As zonas são definidas no tampo e acompanham a rotação, junto com os lugares.
  const core = {
    x: center.x - plan.width / 2 + WOOD + sideMargin,
    y: center.y - plan.height / 2 + WOOD + edge,
    width: plan.width - 2 * (WOOD + sideMargin),
    height: plan.height - 2 * WOOD - edge - PADDING,
  };
  const gap = 6;
  const pileHeight = Math.min(cardHeight * 0.9, core.height * 0.28);
  const pileTop = center.y - pileHeight / 2;
  const ownTop = pileTop + pileHeight + gap;
  const seen = (rect: Rect): Rect => {
    const { x, y } = turnPoint(centerOf(rect), plan, turn);
    const [width, height] = turn % 2 === 0 ? [rect.width, rect.height] : [rect.height, rect.width];
    return { x: x - width / 2, y: y - height / 2, width, height };
  };
  const field = (y: number, height: number, sides: readonly Side[]): Field => {
    const rect = seen({ ...core, y, height });
    return { rect, melds: inset(rect, PADDING), sides };
  };

  const pills: TableLayout['pills'] = {};
  const hands: TableLayout['hands'] = {};
  const reach = (spread + cardWidth * scale) / 2 + 4;
  const sit = (side: Side, y: number) => {
    const beside = center.x + reach + 4;
    hands[side] = { x: center.x, y, rotation: 0, scale, spread };
    pills[side] = { x: beside, y, maxWidth: inner.x + inner.width - 12 - beside, inset: 0 };
  };
  if (far !== undefined) sit(far, inner.y + depth / 2);
  if (near !== undefined) sit(near, inner.y + inner.height - depth / 2);
  const beside = (side: Side, x: number, right: boolean) => {
    hands[side] = { x, y: center.y, rotation: 90, scale, spread };
    const maxWidth = Math.min(short * 0.26, 120);
    pills[side] = { x: right ? x + depth / 2 - maxWidth : x - depth / 2, y: center.y - reach - strip / 2, maxWidth, inset: 0 };
  };
  if (left !== undefined) beside(left, inner.x + depth / 2, false);
  if (right !== undefined) beside(right, inner.x + inner.width - depth / 2, true);
  return {
    wide: true,
    strip,
    rim: plan,
    ours: field(ownTop, core.y + core.height - ownTop, sides.ours),
    opponents: field(core.y, pileTop - gap - core.y, sides.opponents),
    piles: seen({ ...core, y: pileTop, height: pileHeight }),
    pilesGap: 0,
    pills,
    hands,
  };
}

// ---- Jogos ----

/**
 * A carta reduzida só tem o valor e o naipe: um sobre o outro (`stack`), para jogos em linha,
 * ou lado a lado (`strip`), para jogos em coluna.
 */
export type Mini = 'stack' | 'strip';

/** Proporções de altura e de texto. O estilo aplica a mesma redução de texto nas duas formas. */
const MINI: Record<Mini, { ratio: number; text: number }> = {
  stack: { ratio: 1.4, text: 0.76 },
  strip: { ratio: 0.62, text: 0.5 },
};

export interface PackedMelds {
  scale: number;
  /** null = cartas inteiras. */
  mini: Mini | null;
  /** Altura de cada carta, em larguras dela. */
  ratio: number;
  columns: boolean;
  /** Parte da altura de cada carta que a linha de baixo não cobre. */
  visible: number;
  /** Centro da primeira carta de cada jogo, e a distância até a seguinte. */
  melds: (Point & { step: number; perLine?: number })[];
}

/** Na vista de cima, a largura cria novas fileiras e a altura acompanha os jogos. */
export function flowMelds(
  sizes: readonly number[], area: Rect, cardWidth: number, style: MeldStyle, labels = true,
): PackedMelds & { height: number } {
  const columns = style === 'columns';
  const mini = style === 'compact' ? 'stack' : null;
  const scale = Math.min(mini ? 0.54 : 0.74, area.width / cardWidth);
  const w = cardWidth * scale;
  const h = w * 1.4;
  const gap = 8;
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  const melds = sizes.map((size) => {
    const tail = labels && !columns && size >= SEALED ? TAIL : 0;
    const minStep = w * (mini ? 0.64 : 0.36);
    const perLine = columns ? size : Math.min(size, Math.max(1, Math.floor((area.width - tail - w) / minStep) + 1));
    const step = columns
      ? w * COLUMN_STEP
      : Math.max(0, Math.min(w * (mini ? 0.84 : 0.44), (area.width - tail - w) / Math.max(perLine - 1, 1)));
    const length = (perLine - 1) * step;
    const width = w + (columns ? 0 : length + tail);
    if (x > 0 && x + width > area.width) {
      x = 0;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    const pose = { x: area.x + x + w / 2, y: area.y + y + h / 2, step, perLine };
    x += width + gap;
    rowHeight = Math.max(rowHeight, columns ? h + length + FOOT : h * Math.ceil(size / perLine));
    return pose;
  });
  return { scale, mini, ratio: 1.4, columns, visible: 1, melds, height: y + rowHeight };
}

export const OVERHEAD_HAND_GAP = 4;

/** Mesa plana e rolável, com os jogadores ao redor e as pilhas entre as duas zonas. */
export function overheadLayout(size: TableSize, content: TableContent, labels = true): TableLayout {
  const { width, height, cardWidth, handHeight, promptHeight = 0 } = size;
  const sides = meldSides(content.seats);
  const strip = 24;
  const rimTop = 86;
  const edge = 3;
  const gap = 12;
  const scale = Math.min(0.56, 38 / cardWidth);
  const rail = content.seats === 4 ? Math.max(34, cardWidth * scale * 1.15) : 13;
  const x = edge + rail;
  const fieldWidth = Math.max(1, width - 2 * x);
  const pileHeight = Math.max(56, cardWidth * 1.1);
  const top = rimTop + strip + cardWidth * scale * 1.4 + 12;
  const field = (y: number, height: number, sides: readonly Side[]): Field => {
    const rect = { x, y, width: fieldWidth, height };
    return { rect, melds: inset(rect, strip), sides };
  };
  const needed = (sizes: readonly number[]) => Math.max(60,
    flowMelds(sizes, field(top, 60, []).melds, cardWidth, content.style, labels).height + strip + PADDING);
  const theirs = needed(content.opponents);
  const own = needed(content.ours);
  const spare = Math.max(0,
    (height - top - pileHeight - handHeight - promptHeight - theirs - own - 3 * gap - OVERHEAD_HAND_GAP) / 2);
  const opponents = field(top, theirs + spare, sides.opponents);
  const piles = { x, y: top + opponents.rect.height + gap, width: fieldWidth, height: pileHeight };
  const ours = field(piles.y + pileHeight + gap, own + spare, sides.ours);
  const rim = { x: edge, y: rimTop, width: width - 2 * edge, height: ours.rect.y + ours.rect.height + gap - rimTop };
  const hands: TableLayout['hands'] = {
    2: { x: width / 2, y: top - cardWidth * scale * 0.7 - 7, rotation: 0, scale, spread: Math.min(width * 0.44, 170) },
  };
  const pills: TableLayout['pills'] = {
    2: { x: width / 2, y: rimTop + 13, maxWidth: width * 0.45, inset: 0 },
  };
  if (content.seats === 4) {
    for (const side of [1, 3] as const) {
      const sideX = side === 1 ? width - edge - rail / 2 : edge + rail / 2;
      const y = piles.y + pileHeight / 2;
      const sideScale = Math.min(scale, (rail - 5) / (cardWidth * 1.4));
      const spread = Math.min(rim.height * 0.23, 102);
      const nameEnd = y - (spread + cardWidth * sideScale) / 2 - 6;
      const maxWidth = Math.min(108, nameEnd - rimTop - 14);
      hands[side] = { x: sideX, y, rotation: 90, scale: sideScale, spread };
      pills[side] = { x: sideX, y: nameEnd - maxWidth / 2, maxWidth, inset: 0 };
    }
  }
  return { wide: false, strip, rim, ours, opponents, piles, pilesGap: 0, pills, hands };
}

/** O índice ocupa 27% da largura da carta: com este passo, ele aparece inteiro. */
const STEP = 0.29;
/** Em colunas, o valor e o naipe ficam lado a lado no alto da carta (ver style.css). */
const COLUMN_STEP = 0.38;
/** Em jogos longos, as cartas da coluna se aproximam até aqui, com o índice ainda à vista. */
const TIGHT_STEP = 0.34;
/** Quando nem as menores cartas cabem, os índices se cobrem: aí, só abrindo o jogo para ler. */
const LAST_STEP = 0.12;
/** Altura do selo embaixo de cada coluna. */
export const FOOT = 20;
const ROW_GAP = 12;
const PILE_STEP = 0.4;
const SMALLEST = 0.1;

/** Na mesa, um jogo nunca fica maior que a mão. */
const LARGEST = 0.92;
/** Em terceira pessoa, a mesa é maior que a tela, e as cartas acompanham. */
export const OUTSIDE_LARGEST = 1.15;

/** Arruma jogos de `sizes` cartas na área, no maior tamanho que couber, até `most`. */
export function packMelds(
  sizes: readonly number[],
  area: Rect,
  cardWidth: number,
  style: MeldStyle,
  most = LARGEST,
): PackedMelds {
  if (style === 'compact') return inMinis(sizes, area, cardWidth, most);
  if (style === 'rows') return inRows(sizes, area, cardWidth, most);
  const columns = inColumns(sizes, area, cardWidth, most);
  if (style === 'columns' || columns.scale * cardWidth >= 30) return columns;
  const rows = inRows(sizes, area, cardWidth, most);
  return rows.scale * 0.75 > columns.scale ? rows : columns;
}

function inColumns(sizes: readonly number[], area: Rect, cardWidth: number, most: number): PackedMelds {
  const attempt = (tightest: number) => (scale: number) => {
    const w = cardWidth * scale;
    const h = w * 1.4;
    const gap = Math.max(4, w * 0.1);
    const perBand = Math.max(Math.floor((area.width + gap) / (w + gap)), 1);
    const room = area.height - FOOT - h;
    const steps = sizes.map((size) =>
      Math.max(w * tightest, Math.min(w * COLUMN_STEP, room / Math.max(size - 1, 1))),
    );
    const melds: PackedMelds['melds'] = [];
    let top = area.y;
    for (let first = 0; first < sizes.length; first += perBand) {
      const count = Math.min(perBand, sizes.length - first);
      const left = area.x + (area.width - count * (w + gap) + gap) / 2;
      let tallest = 0;
      for (let i = 0; i < count; i++) {
        const step = steps[first + i]!;
        melds.push({ x: left + i * (w + gap) + w / 2, y: top + h / 2, step });
        tallest = Math.max(tallest, h + (sizes[first + i]! - 1) * step + FOOT);
      }
      top += tallest + 4;
    }
    return { fits: top - 4 <= area.y + area.height && w <= area.width, scale, mini: null, ratio: 1.4, columns: true, visible: 1, melds };
  };
  return largest([[most, 0.3, attempt(TIGHT_STEP)], [0.4, SMALLEST, attempt(LAST_STEP)]]);
}

function inRows(sizes: readonly number[], area: Rect, cardWidth: number, most: number): PackedMelds {
  const attempt = (overlap: number, step = STEP) => (scale: number) => {
    const w = cardWidth * scale;
    const h = w * 1.4;
    const between = w * step;
    const melds: PackedMelds['melds'] = [];
    let x = 0;
    let line = 0;
    let widest = 0;
    for (const size of sizes) {
      const length = w + (size - 1) * between;
      if (x > 0 && x + length > area.width) {
        x = 0;
        line++;
      }
      melds.push({ x: area.x + x + w / 2, y: area.y + line * h * overlap + h / 2, step: between });
      widest = Math.max(widest, x + length);
      x += length + ROW_GAP;
    }
    const fits = line * h * overlap + h <= area.height && widest <= area.width;
    return { fits, scale, mini: null, ratio: 1.4, columns: false, visible: Math.min(overlap, 1), melds };
  };
  // Primeiro linhas inteiras; depois, uma cobrindo a base da outra; por fim, cartas menores.
  return largest([[most, 0.52, attempt(1.08)], [0.64, 0.4, attempt(0.62)], [0.4, 0.24, attempt(0.62)], [0.3, SMALLEST, attempt(0.62, LAST_STEP)]]);
}

/** Largura do selo ao lado de um jogo em linha, com a folga. */
export const TAIL = 44;
/** Jogos menores que isto ainda não têm selo: não chegam perto de uma canastra. */
export const SEALED = 5;

/** Cartas reduzidas, lado a lado e sem se cobrir, em linha ou em coluna: o que deixar a letra maior. */
function inMinis(sizes: readonly number[], area: Rect, cardWidth: number, most: number): PackedMelds {
  const rows: Attempt = (scale) => {
    const { ratio } = MINI.stack;
    const w = cardWidth * scale;
    const step = w + 1;
    const melds: PackedMelds['melds'] = [];
    const line = w * ratio + Math.max(6, w * 0.3);
    let x = 0;
    let y = 0;
    let widest = 0;
    for (const size of sizes) {
      const length = w + (size - 1) * step + (size >= SEALED ? TAIL : 0);
      if (x > 0 && x + length > area.width) {
        x = 0;
        y += line;
      }
      melds.push({ x: area.x + x + w / 2, y: area.y + y + (w * ratio) / 2, step });
      widest = Math.max(widest, x + length);
      x += length + ROW_GAP;
    }
    const fits = y + w * ratio <= area.height && widest <= area.width;
    return { fits, scale, mini: 'stack', ratio, columns: false, visible: 1, melds };
  };
  const columns: Attempt = (scale) => {
    const { ratio } = MINI.strip;
    const w = cardWidth * scale;
    const h = w * ratio;
    const step = h + 1;
    const gap = Math.max(5, w * 0.16);
    const perBand = Math.max(Math.floor((area.width + gap) / (w + gap)), 1);
    const melds: PackedMelds['melds'] = [];
    let top = area.y;
    for (let first = 0; first < sizes.length; first += perBand) {
      const band = sizes.slice(first, first + perBand);
      const left = area.x + (area.width - band.length * (w + gap) + gap) / 2;
      band.forEach((_, i) => melds.push({ x: left + i * (w + gap) + w / 2, y: top + h / 2, step }));
      top += h + (Math.max(...band) - 1) * step + FOOT + 4;
    }
    const fits = top - 4 <= area.y + area.height && w <= area.width;
    return { fits, scale, mini: 'strip', ratio, columns: true, visible: 1, melds };
  };
  const inLines = largest([[most * 0.42, SMALLEST, rows]]);
  const inBands = largest([[most * 0.64, SMALLEST, columns]]);
  // Em linha se lê melhor a sequência: a coluna precisa valer a pena.
  const linesFit = rows(inLines.scale).fits;
  const bandsFit = columns(inBands.scale).fits;
  // Sem lugar nem para as menores, só cartas que se cobrem cabem.
  if (!linesFit && !bandsFit) return packMelds(sizes, area, cardWidth, 'auto', most);
  if (!linesFit) return inBands;
  if (!bandsFit) return inLines;
  return inBands.scale * MINI.strip.text > inLines.scale * MINI.stack.text * 1.1 ? inBands : inLines;
}

type Attempt = (scale: number) => PackedMelds & { fits: boolean };

/** O maior tamanho que couber; se nenhum couber, o menor. */
function largest(ranges: readonly (readonly [from: number, to: number, attempt: Attempt])[]): PackedMelds {
  for (const [from, to, attempt] of ranges) {
    for (let scale = from; scale >= to - 0.001; scale -= 0.02) {
      const { fits, ...packed } = attempt(scale);
      if (fits) return packed;
    }
  }
  const { fits: _, ...packed } = ranges.at(-1)![2](SMALLEST);
  return packed;
}

// ---- Monte e lixo ----

export interface LaidPiles {
  scale: number;
  stock: Point;
  /** Centro dos mortos, ao lado do monte. */
  mortos: Point;
  mortoScale: number;
  /** Uma posição para cada carta do lixo; as que não cabem ficam sob a primeira que aparece. */
  pile: Point[];
  /** Onde o lixo está, ou estaria, se vazio. */
  pileRect: Rect;
}

/** O monte, os mortos e o lixo em uma linha; `gap` é o espaço livre pedido entre eles. */
export function layPiles(
  area: Rect,
  cardWidth: number,
  count: number,
  hasMortos: boolean,
  closed: boolean,
  gap = 0,
): LaidPiles {
  if (gap === 0 && area.height > area.width) return stackPiles(area, cardWidth, count, hasMortos, closed);
  const scale = Math.min(area.height / (cardWidth * 1.4), (area.width - gap) / (cardWidth * 3.6));
  const w = cardWidth * scale;
  const h = w * 1.4;
  const mortoScale = scale * 0.55;
  const mortosWidth = hasMortos ? 8 + cardWidth * mortoScale * 1.4 : 0;
  // Com alguém no meio, ele fica no centro, e cada monte, em uma ponta.
  const between = 14;
  const room = gap > 0 ? (area.width - gap) / 2 - 8 : area.width - w - mortosWidth - between;
  const visible = closed ? 1 : Math.min(count, Math.max(Math.floor((room - w) / (w * PILE_STEP) + 0.001) + 1, 1));
  const step = visible > 1 ? Math.min(w * 0.5, (room - w) / (visible - 1)) : 0;
  const pileWidth = w + (Math.max(visible, 1) - 1) * step;
  const used = w + mortosWidth + between + pileWidth;
  const left = gap > 0 ? area.x : area.x + (area.width - used) / 2;
  const pileLeft = gap > 0 ? area.x + area.width - pileWidth : left + w + mortosWidth + between;
  const y = area.y + area.height / 2;
  const stock = { x: left + w / 2, y };
  return {
    scale,
    mortoScale,
    stock,
    mortos: { x: stock.x + w / 2 + 8 + cardWidth * mortoScale * 0.7, y },
    pile: Array.from({ length: count }, (_, i) => ({
      x: pileLeft + w / 2 + Math.max(i - (count - visible), 0) * step,
      y,
    })),
    pileRect: { x: pileLeft, y: y - h / 2, width: pileWidth, height: h },
  };
}

/** Em uma área mais alta que larga: o monte e os mortos em cima, o lixo embaixo. */
function stackPiles(area: Rect, cardWidth: number, count: number, hasMortos: boolean, closed: boolean): LaidPiles {
  const between = 6;
  const scale = Math.min(0.9, (area.height - between) / (cardWidth * 2.8), (area.width - 6) / (cardWidth * 1.8));
  const w = cardWidth * scale;
  const h = w * 1.4;
  const mortoScale = scale * 0.55;
  const center = area.x + area.width / 2;
  const top = area.y + (area.height - 2 * h - between) / 2;
  const mortosWidth = hasMortos ? 6 + w * 0.77 : 0;
  const stock = { x: center - mortosWidth / 2, y: top + h / 2 };
  const visible = closed ? 1 : Math.min(count, Math.max(Math.floor((area.width - w) / (w * PILE_STEP) + 0.001) + 1, 1));
  const step = visible > 1 ? Math.min(w * 0.5, (area.width - w) / (visible - 1)) : 0;
  const width = w + (Math.max(visible, 1) - 1) * step;
  const y = top + h + between + h / 2;
  return {
    scale,
    mortoScale,
    stock,
    mortos: { x: stock.x + w / 2 + 6 + w * 0.385, y: stock.y },
    pile: Array.from({ length: count }, (_, i) => ({
      x: center - width / 2 + w / 2 + Math.max(i - (count - visible), 0) * step,
      y,
    })),
    pileRect: { x: center - width / 2, y: y - h / 2, width, height: h },
  };
}
