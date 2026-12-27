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
  { id: 'auto', label: 'Inteiras', about: 'Em colunas, ou em linhas quando a tela for pequena' },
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

/** Um pedaço da mesa, com os jogos de quem se senta ali. */
export interface Field {
  rect: Rect;
  melds: Rect;
  sides: readonly Side[];
}

/** O nome de um jogador. `x` é a ponta esquerda, e `y`, o meio. */
export interface Pill extends Point {
  maxWidth: number;
  /** Espaço para a mão fechada dentro dele; 0 se ela fica fora. */
  inset: number;
}

/** A mão fechada de um jogador, ou a de quem joga, na visão de fora. */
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
  /** Da esquerda para a direita. Com quatro, deitado, os dois lados são da mesma dupla. */
  rivals: Field[];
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
}

/** O que está na mesa e muda a divisão do espaço, no celular em pé. */
export interface TableContent {
  seats: number;
  /** Quantas cartas tem cada jogo. */
  ours: readonly number[];
  /** Por adversário; com quatro, uma lista só. */
  rivals: readonly (readonly number[])[];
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

/** Divide a largura entre os lados e o centro. */
function thirds({ x, width }: Pick<Rect, 'x' | 'width'>, side: number) {
  const wing = width * side;
  return [
    { x, width: wing },
    { x: x + wing, width: width - 2 * wing },
    { x: x + width - wing, width: wing },
  ] as const;
}

/** Vista do próprio lugar. */
export function tableLayout(size: TableSize, content: TableContent): TableLayout {
  const { width, height, cardWidth } = size;
  const strip = height < LOW ? 30 : 38;
  const scale = Math.min(0.36, (strip - 8) / (cardWidth * 1.4));
  const fan = width < 360 ? 8 : 14;
  const held = cardWidth * scale + fan;
  const pills: TableLayout['pills'] = {};
  const hands: TableLayout['hands'] = {};
  const sit = (side: Side, x: number, y: number, maxWidth: number) => {
    pills[side] = { x, y, maxWidth, inset: held + 10 };
    hands[side] = { x: x + 6 + held / 2, y, rotation: 0, scale, spread: fan };
  };
  return isWide(width, height) ? wide(size, content, strip, sit, pills, hands) : tall(size, content, strip, sit, pills, hands);
}

type Sit = (side: Side, x: number, y: number, maxWidth: number) => void;
type People = Pick<TableLayout, 'pills' | 'hands'>;

function wide(
  { width, height, cardWidth, handHeight }: TableSize,
  { seats }: TableContent,
  strip: number,
  sit: Sit,
  pills: People['pills'],
  hands: People['hands'],
): TableLayout {
  const low = height <= VERY_LOW;
  const pileHeight = cardWidth * 1.4 * (low ? 0.84 : 0.72);
  const bottom = height - handHeight - (low ? 44 : 58);
  const top = MARGIN + pileHeight + 8;
  const rim = { x: MARGIN, y: MARGIN + pileHeight * 0.32, width: width - 2 * MARGIN, height: 0 };
  rim.height = bottom - rim.y;
  const inner = { x: rim.x + RIM, y: rim.y + RIM, width: rim.width - 2 * RIM, height: rim.height - 2 * RIM };
  const field = (part: Pick<Rect, 'x' | 'width'>, ...sides: Side[]): Field => {
    const rect = { ...part, y: inner.y, height: inner.height };
    return { rect, melds: inset(rect, top - inner.y), sides };
  };
  const y = inner.y + strip / 2 + 4;
  const pileRow = { y: MARGIN, height: pileHeight };
  const base = { wide: true, strip, rim, pills, hands };
  if (seats === 2) {
    const half = inner.width / 2;
    const middle = Math.min(inner.width * 0.38, 420);
    const piles = { ...pileRow, x: width / 2 - middle / 2, width: middle };
    const pillX = piles.x + middle + 8;
    sit(2, pillX, y, width - MARGIN - CORNER - pillX);
    return {
      ...base,
      ours: field({ x: inner.x, width: half }, 0),
      rivals: [field({ x: inner.x + half, width: half }, 2)],
      piles,
      pilesGap: 0,
    };
  }
  const pair = seats === 4;
  // Com três, cada um tem os próprios jogos: os lados são iguais. Em duplas, os adversários dividem os deles.
  const [left, center, right] = thirds(inner, pair ? 0.27 : 1 / 3);
  sit(3, left.x + CORNER, y, left.width - CORNER - 4);
  sit(1, right.x + 8, y, right.width - CORNER - 8);
  const pilesGap = pair ? Math.min(center.width * 0.34, 170) : 0;
  if (pair) sit(2, center.x + center.width / 2 - pilesGap / 2, MARGIN + strip / 2, pilesGap);
  return {
    ...base,
    ours: field(center, 0, 2),
    rivals: [field(left, 3), field(right, 1)],
    piles: { ...pileRow, x: center.x + 10, width: center.width - 20 },
    pilesGap,
  };
}

function tall(
  { width, height, cardWidth, handHeight }: TableSize,
  content: TableContent,
  strip: number,
  sit: Sit,
  pills: People['pills'],
  hands: People['hands'],
): TableLayout {
  const { seats } = content;
  const full = { x: MARGIN, width: width - 2 * MARGIN };
  const top = HEADER + 4;
  const bottom = height - handHeight - 88;
  const pilesHeight = cardWidth * 1.4 * (height < LOW ? 0.5 : 0.62) + 14;
  const room = bottom - top - pilesHeight;
  const head = strip + 8;
  const columns = seats === 3
    ? [{ x: full.x, width: full.width / 2 - 3 }, { x: full.x + full.width / 2 + 3, width: full.width / 2 - 3 }]
    : [full];
  const share = room * split(content, columns.map((column) => column.width), full.width, room, head, cardWidth);
  const seated: Side[][] = seats === 4 ? [[3, 1]] : seats === 3 ? [[3], [1]] : [[2]];
  const field = (rect: Rect, sides: readonly Side[]): Field => ({ rect, melds: inset(rect, head), sides });
  const rivals = columns.map((column, i) => field({ ...column, y: top, height: share }, seated[i]!));
  const ours = field({ ...full, y: top + share + pilesHeight, height: room - share }, seats === 4 ? [0, 2] : [0]);
  const y = top + 4 + strip / 2;
  const maxWidth = full.width * 0.36;
  if (seats === 4) {
    sit(3, full.x + 4, y, maxWidth);
    sit(1, full.x + full.width - 4 - maxWidth, y, maxWidth);
    sit(2, full.x + 4, ours.rect.y + 4 + strip / 2, maxWidth);
  } else rivals.forEach(({ rect, sides }) => sit(sides[0]!, rect.x + 4, y, Math.min(rect.width - 8, full.width * 0.6)));
  return {
    wide: false,
    strip,
    rim: null,
    ours,
    rivals,
    piles: { x: full.x + 8, width: full.width - 16, y: top + share + 6, height: pilesHeight - 12 },
    pilesGap: 0,
    pills,
    hands,
  };
}

/** Parte da altura para os jogos dos outros: quem tem mais jogos ganha espaço, se isso aumentar as cartas. */
function split(
  { rivals, ours, style }: TableContent,
  widths: readonly number[],
  width: number,
  room: number,
  head: number,
  card: number,
): number {
  const quality = (sizes: readonly number[], width: number, height: number) => {
    if (sizes.length === 0) return Infinity;
    const { scale, visible, mini } = packMelds(sizes, inset({ x: 0, y: 0, width, height }, head), card, style);
    if (mini) return scale * MINI[mini].text;
    return visible < 1 ? scale * 0.8 : scale;
  };
  let best = { share: 0.5, quality: 0 };
  for (const share of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65]) {
    const worst = Math.min(
      ...rivals.map((sizes, i) => quality(sizes, widths[i]!, room * share)),
      quality(ours, width, room * (1 - share)),
    );
    if (worst > best.quality * 1.05) best = { share, quality: worst };
  }
  return best.share;
}

// ---- Visão de fora ----

/** Inclinação da mesa, em graus, e distância de quem olha, em alturas da área visível. */
const TILT = 35;
const DISTANCE = 2.5;

export interface OutsideView {
  /** A mesa vista de cima, antes de inclinar. Encosta na base da área visível e passa do topo dela. */
  plan: Rect;
  transform: string;
  origin: string;
}

/** Quanto a mesa precisa medir, vista de cima, para ocupar `area` depois de inclinada. */
export function outsideView(area: Rect): OutsideView {
  const { x, y, width, height } = area;
  const angle = (TILT * Math.PI) / 180;
  const length = (height * DISTANCE) / (DISTANCE * Math.cos(angle) - Math.sin(angle));
  const bottom = y + height;
  return {
    plan: { x, y: bottom - length, width, height: length },
    transform: `perspective(${height * DISTANCE}px) rotateX(${TILT}deg)`,
    origin: `${x + width / 2}px ${bottom}px`,
  };
}

/** A mesa inteira, com todos sentados em volta e as mãos na frente de cada um. */
export function outsideLayout(plan: Rect, cardWidth: number, seats: number): TableLayout {
  const cardHeight = cardWidth * 1.4;
  const rimWidth = 10;
  const inner = {
    x: plan.x + rimWidth, y: plan.y + rimWidth, width: plan.width - 2 * rimWidth, height: plan.height - 2 * rimWidth,
  };
  const strip = 34;
  const middle = inner.x + inner.width / 2;
  const scale = Math.min(0.9, (inner.width * 0.1) / cardHeight);
  const depth = cardHeight * scale + 10;
  const ownScale = Math.min(1.1, scale * 1.4);
  const ownDepth = cardHeight * ownScale + 14;
  const spread = inner.width * 0.22;
  const bottom = inner.y + inner.height;
  const pills: TableLayout['pills'] = {};
  const hands: TableLayout['hands'] = {
    0: { x: middle, y: bottom - ownDepth / 2, rotation: 0, scale: ownScale, spread: inner.width * 0.3 },
  };
  const across = () => {
    // A mão e o nome, lado a lado, sem invadir a parte dos adversários.
    const open = inner.width * 0.16;
    const held = open + cardWidth * scale;
    const name = inner.width * 0.16;
    const left = middle - (held + 8 + name) / 2;
    hands[2] = { x: left + held / 2, y: inner.y + depth / 2, rotation: 0, scale, spread: open };
    pills[2] = { x: left + held + 8, y: inner.y + depth / 2, maxWidth: name, inset: 0 };
  };
  const base = { wide: true, strip, rim: plan, pills, hands, pilesGap: 0 };
  if (seats === 2) {
    across();
    const pileHeight = cardHeight * 0.8;
    const half = (inner.height - pileHeight - 20) / 2;
    const part = (y: number, side: Side, top: number, end: number): Field => {
      const rect = { x: inner.x, width: inner.width, y, height: half };
      const melds = inset(rect, top);
      return { rect, melds: { ...melds, height: melds.height - end }, sides: [side] };
    };
    return {
      ...base,
      rivals: [part(inner.y, 2, depth + 6, 0)],
      ours: part(bottom - half, 0, 6, ownDepth),
      piles: { x: middle - inner.width * 0.3, width: inner.width * 0.6, y: inner.y + half + 10, height: pileHeight },
    };
  }
  const pair = seats === 4;
  const [left, center, right] = thirds(inner, pair ? 0.29 : 0.32);
  if (pair) across();
  const centerTop = inner.y + (pair ? depth : 6) + 6;
  const pileHeight = Math.min(cardHeight * 0.8, center.width * 0.3);
  const y = inner.y + inner.height * 0.52;
  const wing = (part: Pick<Rect, 'x' | 'width'>, side: 1 | 3): Field => {
    const rect = { ...part, y: inner.y, height: inner.height };
    const edge = side === 3 ? part.x : part.x + part.width - depth;
    hands[side] = { x: edge + depth / 2, y, rotation: 90, scale, spread: Math.min(spread, inner.height * 0.3) };
    pills[side] = {
      x: part.x + 14, y: inner.y + strip / 2 + 14, maxWidth: part.width - 28, inset: 0,
    };
    const melds = inset(rect, strip + 26);
    return { rect, melds: { ...melds, x: melds.x + (side === 3 ? depth : 0), width: melds.width - depth }, sides: [side] };
  };
  const rect = { ...center, y: inner.y, height: inner.height };
  const melds = inset(rect, centerTop - inner.y + pileHeight + 14);
  return {
    ...base,
    ours: { rect, melds: { ...melds, height: melds.height - ownDepth }, sides: pair ? [0, 2] : [0] },
    rivals: [wing(left, 3), wing(right, 1)],
    piles: { x: center.x + 8, width: center.width - 16, y: centerTop, height: pileHeight },
  };
}

// ---- Jogos ----

/**
 * A carta reduzida só tem o valor e o naipe: um sobre o outro (`stack`), para jogos em linha,
 * ou lado a lado (`strip`), para jogos em coluna.
 */
export type Mini = 'stack' | 'strip';

/** Altura e tamanho da letra, em larguras de carta (ver style.css). */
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
  melds: (Point & { step: number })[];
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
const SMALLEST = 0.1;

/** Na mesa, um jogo nunca fica maior que a mão. */
const LARGEST = 0.92;
/** De fora, a mesa é maior que a tela, e as cartas acompanham. */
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
const SEALED = 5;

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
  const scale = Math.min(area.height / (cardWidth * 1.4), (area.width - gap) / (cardWidth * 3.6));
  const w = cardWidth * scale;
  const h = w * 1.4;
  const mortoScale = scale * 0.55;
  const mortosWidth = hasMortos ? 8 + cardWidth * mortoScale * 1.4 : 0;
  // Com alguém no meio, ele fica no centro, e cada monte, em uma ponta.
  const between = 14;
  const room = gap > 0 ? (area.width - gap) / 2 - 8 : area.width - w - mortosWidth - between;
  const visible = closed ? 1 : Math.min(count, Math.max(Math.floor((room - w) / (w * STEP) + 0.001) + 1, 1));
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
