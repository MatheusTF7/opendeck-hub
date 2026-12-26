import type { Point } from './scene';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Zones {
  /** Deitado: uma dupla de cada lado, com o monte, o lixo e o aviso no meio. Em pé: uma faixa sob a outra. */
  wide: boolean;
  /** Altura do cabeçalho de cada área, com a dupla e as mãos fechadas dela. */
  strip: number;
  /** Monte, mortos e lixo. */
  piles: Rect;
  theirs: Rect;
  ours: Rect;
}

export interface TableSize {
  width: number;
  height: number;
  cardWidth: number;
  /** Altura da mão deste lugar. */
  handHeight: number;
}

/** O que está na mesa e muda a divisão do espaço. */
export interface TableContent {
  /** Quantas cartas tem cada jogo. */
  theirs: readonly number[];
  ours: readonly number[];
  pile: number;
  /** Áreas recolhidas neste aparelho: só o cabeçalho aparece, e o espaço vai para a outra. */
  hidden?: Hidden;
}

export interface Hidden {
  theirs: boolean;
  ours: boolean;
}

const HEADER = 60;
/** A linha com a rodada e o alvo. */
const INFO = 26;
const MARGIN = 8;
const GAP = 8;
const PADDING = 6;
/** Tela baixa: celular deitado ou pequeno. */
const LOW = 650;
/** Nos celulares deitados o aviso e os botões também encolhem (ver style.css). */
const VERY_LOW = 480;

/** O índice ocupa 27% da largura da carta: com este passo, ele aparece inteiro. */
const STEP = 0.29;
/** Quanto de cada fileira do lixo a de baixo deixa à vista, em alturas de carta. */
const PILE_ROW = 0.55;
const PILE_SCALE = 0.68;

export function zones(size: TableSize, content: TableContent): Zones {
  const { width, height, cardWidth, handHeight } = size;
  const inner = width - 2 * MARGIN;
  const strip = height < LOW ? 28 : 38;
  const hidden = content.hidden ?? { theirs: false, ours: false };
  /** Altura de uma área recolhida, com a borda. */
  const folded = strip + 2;
  if (width >= 600 && width > height) {
    const middle = Math.min(Math.max(inner * 0.27, 240), 360);
    const side = (inner - middle) / 2 - GAP;
    const top = HEADER + GAP;
    const bottom = height - handHeight - 4;
    const prompt = height <= VERY_LOW ? 78 : 150;
    const column = { y: top, width: side, height: bottom - top };
    const piles = {
      x: MARGIN + side + GAP,
      width: middle,
      y: HEADER + INFO,
      height: bottom - HEADER - INFO - prompt,
    };
    if (hidden.theirs !== hidden.ours) {
      // A área aberta fica com a largura das duas, sob o cabeçalho da recolhida; o monte vai para a ponta.
      const both = { x: MARGIN, width: side * 2 + GAP };
      const closed = { ...both, y: top, height: folded };
      const open = { ...both, y: top + folded + GAP, height: bottom - top - folded - GAP };
      return {
        wide: true,
        strip,
        ours: hidden.ours ? closed : open,
        piles: { ...piles, x: width - MARGIN - middle },
        theirs: hidden.theirs ? closed : open,
      };
    }
    if (hidden.ours) column.height = folded;
    return {
      wide: true,
      strip,
      ours: { ...column, x: MARGIN },
      piles,
      theirs: { ...column, x: width - MARGIN - side },
    };
  }
  const top = HEADER + INFO;
  const bottom = height - handHeight - 92;
  const w = cardWidth * PILE_SCALE;
  const rows = pileRows(content.pile, inner - w * 2.2, w);
  const pilesHeight = w * 1.4 * (rows > 1 ? 1 + PILE_ROW : 1) + 12;
  const room = bottom - top - pilesHeight;
  const full = { x: MARGIN, width: inner };
  if (hidden.theirs && hidden.ours) {
    return {
      wide: false,
      strip,
      theirs: { ...full, y: top, height: folded },
      piles: { ...full, y: top + folded, height: bottom - top - 2 * folded },
      ours: { ...full, y: bottom - folded, height: folded },
    };
  }
  const share = hidden.theirs
    ? folded
    : hidden.ours
      ? room - folded
      : room * split(content, inner, room, strip, cardWidth);
  return {
    wide: false,
    strip,
    theirs: { ...full, y: top, height: share },
    piles: { ...full, y: top + share, height: pilesHeight },
    ours: { ...full, y: top + share + pilesHeight, height: room - share },
  };
}

/** Onde ficam os jogos dentro da área de uma dupla. */
export const meldArea = ({ x, y, width, height }: Rect, strip: number): Rect => ({
  x: x + PADDING,
  y: y + strip + 2,
  width: width - 2 * PADDING,
  height: height - strip - 2 - PADDING,
});

/** Parte da altura para os jogos dos outros: quem tem mais jogos ganha espaço, se isso aumentar as cartas. */
function split({ theirs, ours }: TableContent, width: number, room: number, strip: number, card: number): number {
  const quality = (sizes: readonly number[], height: number) => {
    if (sizes.length === 0) return Infinity;
    const { scale, visible } = flowMelds(sizes, meldArea({ x: 0, y: 0, width, height }, strip), card);
    return visible < 1 ? scale * 0.8 : scale;
  };
  let best = { share: 0.5, quality: 0 };
  for (const share of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65]) {
    const worst = Math.min(quality(theirs, room * share), quality(ours, room * (1 - share)));
    if (worst > best.quality * 1.05) best = { share, quality: worst };
  }
  return best.share;
}

export interface LaidOut {
  scale: number;
  step: number;
  /** Parte da altura de cada carta que a linha de baixo não cobre. */
  visible: number;
  /** Centro da primeira carta de cada jogo. */
  starts: Point[];
}

const MELD_GAP = 12;

/** Distribui jogos de `sizes` cartas em linhas, no maior tamanho que couber na área. */
export function flowMelds(sizes: readonly number[], area: Rect, cardWidth: number): LaidOut {
  const attempt = (scale: number, overlap: number) => {
    const w = cardWidth * scale;
    const h = w * 1.4;
    const step = w * STEP;
    const starts: Point[] = [];
    let x = 0;
    let line = 0;
    let widest = 0;
    for (const size of sizes) {
      const length = w + (size - 1) * step;
      if (x > 0 && x + length > area.width) {
        x = 0;
        line++;
      }
      starts.push({ x: area.x + x + w / 2, y: area.y + line * h * overlap + h / 2 });
      widest = Math.max(widest, x + length);
      x += length + MELD_GAP;
    }
    const fits = line * h * overlap + h <= area.height && widest <= area.width;
    return { scale, step, visible: Math.min(overlap, 1), starts, fits };
  };
  // Primeiro linhas inteiras; depois, uma cobrindo a base da outra; por fim, cartas menores.
  for (const [largest, smallest, overlap] of [[0.92, 0.52, 1.08], [0.64, 0.4, 0.62], [0.4, 0.2, 0.62]] as const) {
    for (let scale: number = largest; scale >= smallest - 0.001; scale -= 0.04) {
      const { fits, ...laid } = attempt(scale, overlap);
      if (fits) return laid;
    }
  }
  const { fits: _, ...laid } = attempt(0.2, 0.62);
  return laid;
}

/** Quantas cartas do lixo cabem em uma fileira com o índice à vista, e quantas fileiras isso dá. */
const pilePerRow = (room: number, w: number) => Math.max(Math.floor((room - w) / (w * STEP) + 0.001) + 1, 1);
const pileRows = (count: number, room: number, w: number) => Math.max(Math.ceil(count / pilePerRow(room, w)), 1);

export interface LaidPiles {
  scale: number;
  stock: Point;
  /** Centro dos mortos, ao lado do monte. */
  mortos: Point;
  mortoScale: number;
  /** Uma posição para cada carta do lixo. */
  pile: Point[];
  /** Canto inferior esquerdo do lixo. */
  pileCorner: Point;
}

/** O lixo ao lado do monte ou, se houver altura, embaixo dele; todas as cartas dele com o índice à vista. */
export function layPiles(area: Rect, cardWidth: number, count: number, hasMortos: boolean, closed: boolean): LaidPiles {
  const attempt = (scale: number, below: boolean) => {
    const w = cardWidth * scale;
    const h = w * 1.4;
    const mortoScale = scale * 0.55;
    const mortosWidth = hasMortos ? 8 + cardWidth * mortoScale * 1.4 : 0;
    const beside = w + mortosWidth + 12;
    const room = below ? area.width : area.width - beside;
    const perRow = closed ? Math.max(count, 1) : pilePerRow(room, w);
    const rows = closed ? 1 : pileRows(count, room, w);
    const inRow = Math.min(count, perRow);
    const step = closed ? 0 : rows > 1 ? w * STEP : Math.min(w * 0.42, (room - w) / Math.max(inRow - 1, 1));
    const pileHeight = h * (1 + (rows - 1) * PILE_ROW);
    const height = below ? h + 14 + pileHeight : pileHeight;
    const top = area.y + (area.height - height) / 2;
    const pileWidth = w + (inRow - 1) * step;
    const pileLeft = below ? area.x + (area.width - Math.max(pileWidth, w)) / 2 : area.x + beside;
    const pileTop = below ? top + h + 14 : top;
    const stock = {
      x: below ? area.x + (area.width - w - mortosWidth) / 2 + w / 2 : area.x + w / 2,
      y: below ? top + h / 2 : area.y + area.height / 2,
    };
    return {
      fits: height <= area.height - 4,
      scale,
      mortoScale,
      stock,
      mortos: { x: stock.x + w / 2 + 8 + cardWidth * mortoScale * 0.7, y: stock.y },
      pile: Array.from({ length: count }, (_, i) => ({
        x: pileLeft + w / 2 + (i % perRow) * step,
        y: pileTop + h / 2 + Math.floor(i / perRow) * h * PILE_ROW,
      })),
      pileCorner: { x: pileLeft, y: pileTop + pileHeight },
    };
  };
  for (const [largest, smallest, below] of [[0.92, 0.6, true], [PILE_SCALE, 0.24, false]] as const) {
    for (let scale: number = largest; scale >= smallest - 0.001; scale -= 0.04) {
      const { fits, ...laid } = attempt(scale, below);
      if (fits) return laid;
    }
  }
  const { fits: _, ...laid } = attempt(0.24, false);
  return laid;
}
