import { readSaved, writeSaved } from '../net/storage';
import type { Point } from './scene';
import { nameRotation, seatsAround, type Rect, type Seats, type Side } from './tableFrame';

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

const othersAt = (seats: number): Side[] => (seats === 2 ? [2] : [1, 2, 3]);

/** As zonas de jogos e, entre elas, o monte, os mortos e o lixo. */
export interface Division {
  ours: Field;
  opponents: Field;
  piles: Rect;
}

export interface TableLayout extends Division {
  surface: Rect;
  seats: Seats;
}

/** O que está na mesa e muda a divisão do espaço. */
export interface TableContent {
  seats: number;
  /** Quantas cartas tem cada jogo, por zona. */
  ours: readonly number[];
  opponents: readonly number[];
  style: MeldStyle;
}

const PADDING = 6;
const GAP = 6;
/** Altura do nome de cada zona (ver `.zone b` em style.css). */
const LABEL = 22;

const inset = ({ x, y, width, height }: Rect): Rect => ({
  x: x + PADDING,
  y: y + LABEL,
  width: width - 2 * PADDING,
  height: Math.max(height - LABEL - PADDING, 1),
});

const fieldOf = (rect: Rect, sides: readonly Side[]): Field => ({ rect, melds: inset(rect), sides });

/**
 * Divide o meio da mesa: as zonas uma sobre a outra, com as pilhas no meio, ou, com `beside`, lado a lado.
 */
export function divideTable(area: Rect, cardWidth: number, content: TableContent, beside: boolean): Division {
  const { x, y, width, height } = area;
  const sides = meldSides(content.seats);
  if (beside) {
    const pileWidth = Math.min(width * 0.26, cardWidth * 4.5);
    const fieldWidth = (width - pileWidth) / 2 - GAP;
    return {
      ours: fieldOf({ x, y, width: fieldWidth, height }, sides.ours),
      opponents: fieldOf({ x: x + width - fieldWidth, y, width: fieldWidth, height }, sides.opponents),
      piles: { x: x + fieldWidth + GAP, y, width: pileWidth, height },
    };
  }
  const pileHeight = Math.min(cardWidth * 1.26, height * 0.26);
  const room = height - pileHeight - 2 * GAP;
  const theirs = room * split(content, width, room, cardWidth);
  return {
    opponents: fieldOf({ x, y, width, height: theirs }, sides.opponents),
    piles: { x, y: y + theirs + GAP, width, height: pileHeight },
    ours: fieldOf({ x, y: y + height - (room - theirs), width, height: room - theirs }, sides.ours),
  };
}

/** Parte da altura para os jogos dos outros: quem tem mais jogos ganha espaço, se isso aumentar as cartas. */
function split({ opponents, ours, style }: TableContent, width: number, room: number, card: number): number {
  const quality = (sizes: readonly number[], height: number) => {
    if (sizes.length === 0) return Infinity;
    const { scale, visible, mini } = packMelds(sizes, inset({ x: 0, y: 0, width, height }), card, style);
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

/** A mesa plana que cabe na tela. */
export function flatLayout(
  surface: Rect, cardWidth: number, content: TableContent, showHands: boolean, beside: boolean,
): TableLayout {
  const seats = seatsAround(surface, cardWidth, othersAt(content.seats), showHands);
  return { surface, seats, ...divideTable(seats.inner, cardWidth, content, beside) };
}

/** A mesa plana e rolável: a largura é a da tela, e a altura acompanha os jogos, sem reduzir as cartas. */
export function growingLayout(
  surface: Rect, cardWidth: number, content: TableContent, showHands: boolean, labels = true,
): TableLayout {
  const others = othersAt(content.seats);
  const { inner } = seatsAround(surface, cardWidth, others, showHands);
  const sides = meldSides(content.seats);
  const { x, y, width } = inner;
  const needed = (sizes: readonly number[]) => Math.max(60,
    flowMelds(sizes, inset({ ...inner, height: 60 }), cardWidth, content.style, labels).height + LABEL + PADDING);
  const theirs = needed(content.opponents);
  const own = needed(content.ours);
  const pileHeight = Math.max(56, cardWidth * 1.1);
  const spare = Math.max(0, (inner.height - pileHeight - 2 * GAP - theirs - own) / 2);
  const piles = { x, y: y + theirs + spare + GAP, width, height: pileHeight };
  const ownTop = piles.y + pileHeight + GAP;
  const grown = { ...surface, height: ownTop + own + spare + PADDING - surface.y };
  return {
    surface: grown,
    // Com a mesa mais alta que a tela, os das laterais ficam junto das pilhas.
    seats: seatsAround(grown, cardWidth, others, showHands, piles.y + pileHeight / 2),
    opponents: fieldOf({ x, y, width, height: theirs + spare }, sides.opponents),
    piles,
    ours: fieldOf({ x, y: ownTop, width, height: own + spare }, sides.ours),
  };
}

// ---- Mesa inclinada ----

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

const centerOf = ({ x, y, width, height }: Rect): Point => ({ x: x + width / 2, y: y + height / 2 });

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
/**
 * O tampo inteiro, com os lugares em volta e as duas zonas separadas pelas pilhas.
 * `turn` são os quartos de volta que a mesa já girou. As posições saem como se ela estivesse
 * parada e a pessoa tivesse mudado de lado: assim as cartas sempre ficam de pé para quem olha.
 */
export function outsideLayout(
  plan: Rect, cardWidth: number, content: TableContent, showHands: boolean, turn = 0,
): TableLayout {
  const cloth = { x: plan.x + WOOD, y: plan.y + WOOD, width: plan.width - 2 * WOOD, height: plan.height - 2 * WOOD };
  const { inner, names, hands } = seatsAround(cloth, cardWidth, othersAt(content.seats), showHands);
  const { ours, opponents, piles } = divideTable(inner, cardWidth, content, false);
  // Tudo é definido no tampo e acompanha a rotação.
  const seen = (rect: Rect): Rect => {
    const { x, y } = turnPoint(centerOf(rect), plan, turn);
    const [width, height] = turn % 2 === 0 ? [rect.width, rect.height] : [rect.height, rect.width];
    return { x: x - width / 2, y: y - height / 2, width, height };
  };
  const seats: Seats = { inner: seen(inner), names: {}, hands: {} };
  for (const side of othersAt(content.seats)) {
    const name = names[side]!;
    const hand = hands[side]!;
    const origin = { x: 0, y: 0, width: 0, height: 0 };
    seats.names[side] = {
      ...name,
      ...turnPoint(name, plan, turn),
      away: turnPoint(name.away, origin, turn),
      rotation: nameRotation(((((side - turn) % 4) + 4) % 4) as Side),
    };
    seats.hands[side] = { ...hand, ...turnPoint(hand, plan, turn) };
  }
  return {
    surface: plan,
    seats,
    ours: fieldOf(seen(ours.rect), ours.sides),
    opponents: fieldOf(seen(opponents.rect), opponents.sides),
    piles: seen(piles),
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
  sizes: readonly number[], area: Rect, cardWidth: number, style: MeldStyle, labels = true, most = Infinity,
): PackedMelds & { height: number } {
  const columns = style === 'columns';
  const mini = style === 'compact' ? 'stack' : null;
  const scale = Math.min(mini ? 0.54 : 0.74, area.width / cardWidth, most);
  const w = cardWidth * scale;
  const h = w * 1.4;
  const gap = 8;
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  const melds = sizes.map((size) => {
    const tail = columns ? 0 : tailOf(size, labels);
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
/** Em uma área que não cresce: jogos longos quebram em mais fileiras, se assim as cartas ficarem maiores. */
export function fitMelds(
  sizes: readonly number[], area: Rect, cardWidth: number, style: MeldStyle, labels: boolean, largest?: number,
): PackedMelds {
  const packed = packMelds(sizes, area, cardWidth, style, largest);
  let most = Infinity;
  for (;;) {
    const flow = flowMelds(sizes, area, cardWidth, style, labels, most);
    if (flow.scale <= packed.scale) return packed;
    if (flow.height <= area.height) return flow;
    most = flow.scale - 0.02;
  }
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

/** Largura de "5/7", ao lado de um jogo perto da canastra. */
const NEAR_TAIL = 26;

/** O que fica ao lado de um jogo em linha: o selo, se `labels`, ou quanto falta para a canastra. */
export const tailOf = (size: number, labels: boolean) =>
  size < SEALED ? 0 : labels ? TAIL : size < SEALED + 2 ? NEAR_TAIL : 0;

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

/** O monte, os mortos e o lixo em uma linha ou, em uma área mais alta que larga, em duas. */
export function layPiles(
  area: Rect,
  cardWidth: number,
  count: number,
  hasMortos: boolean,
  closed: boolean,
): LaidPiles {
  if (area.height > area.width) return stackPiles(area, cardWidth, count, hasMortos, closed);
  const scale = Math.min(area.height / (cardWidth * 1.4), area.width / (cardWidth * 3.6));
  const w = cardWidth * scale;
  const h = w * 1.4;
  const mortoScale = scale * 0.55;
  const mortosWidth = hasMortos ? 8 + cardWidth * mortoScale * 1.4 : 0;
  const between = 14;
  const room = area.width - w - mortosWidth - between;
  const visible = closed ? 1 : Math.min(count, Math.max(Math.floor((room - w) / (w * PILE_STEP) + 0.001) + 1, 1));
  const step = visible > 1 ? Math.min(w * 0.5, (room - w) / (visible - 1)) : 0;
  const pileWidth = w + (Math.max(visible, 1) - 1) * step;
  const used = w + mortosWidth + between + pileWidth;
  const left = area.x + (area.width - used) / 2;
  const pileLeft = left + w + mortosWidth + between;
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
