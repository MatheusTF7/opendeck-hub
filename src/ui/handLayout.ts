import { readSaved, writeSaved } from '../net/storage';

/** Como a mão de quem joga aparece. A escolha vale para todos os jogos, só neste aparelho. */
export type HandStyle = 'rows' | 'line' | 'fan';

export const HAND_STYLES: readonly { id: HandStyle; label: string; about: string }[] = [
  { id: 'rows', label: 'Várias linhas', about: 'Todas as cartas com o índice à vista' },
  { id: 'line', label: 'Linha reta', about: 'Cartas alinhadas em fileiras conforme o espaço' },
  { id: 'fan', label: 'Leque', about: 'Cartas em arco, em mais de um leque se faltar espaço' },
];

const STORAGE_KEY = 'hand-style';

export function currentHandStyle(): HandStyle {
  const saved = readSaved(STORAGE_KEY);
  return HAND_STYLES.find(({ id }) => id === saved)?.id ?? 'rows';
}

export const chooseHandStyle = (style: HandStyle) => writeSaved(STORAGE_KEY, style);

/** Abertura do leque para cada lado: quanto por carta e no máximo, em graus. */
const TURN = 3;
const MAX_TURN = 26;
/** Quanto as pontas do leque podem descer em relação ao meio, em alturas de carta. */
const MAX_DROP = 0.55;
/** Distância máxima entre cartas vizinhas, em larguras de carta. */
const MAX_STEP = 0.5;
const MARGIN = 8;
const RADIANS = Math.PI / 180;
/** Passo necessário para deixar o índice ampliado à vista em várias linhas. */
const MIN_STEP = 0.38;
/** Quanto da fileira de cima fica à vista, em alturas de carta. */
const ROW_STEP = 0.58;

interface HandLayout {
  /** Altura ocupada pelas cartas. */
  height: number;
  /** Centro de cada carta a partir do meio e da base da mão. */
  pose(index: number): { x: number; y: number; rotation: number };
}

/** Cartas em um arco, giradas em torno de um ponto abaixo da tela, sem passar da largura dada. */
export function fanOf(count: number, width: number, cardWidth: number): HandLayout {
  const cardHeight = cardWidth * 1.4;
  const middle = (count - 1) / 2;
  let angle = Math.min(middle * TURN, MAX_TURN) * RADIANS;
  // A carta da ponta, girada, ocupa mais largura do que em pé.
  const tilted = (cardWidth * Math.cos(angle) + cardHeight * Math.sin(angle)) / 2;
  const reach = Math.max(Math.min(middle * cardWidth * MAX_STEP, width / 2 - MARGIN - tilted), 0);
  // Um leque largo abre menos, para não ficar alto demais.
  if (reach > 0) angle = Math.min(angle, 2 * Math.atan((cardHeight * MAX_DROP) / reach));
  const radius = angle > 0 ? reach / Math.sin(angle) : 0;
  const drop = radius * (1 - Math.cos(angle));
  const edge = (cardHeight * Math.cos(angle) + cardWidth * Math.sin(angle)) / 2;
  return {
    height: edge + drop + cardHeight / 2,
    pose(index) {
      const turn = middle > 0 ? ((index - middle) / middle) * angle : 0;
      return {
        x: radius * Math.sin(turn),
        y: -edge - drop + radius * (1 - Math.cos(turn)),
        rotation: turn / RADIANS,
      };
    },
  };
}

/** Altura reservada para a mão e posições dos centros, medidas a partir da base. */
export function layoutHand(style: HandStyle, count: number, width: number, cardWidth: number, wrap = true): HandLayout {
  const cardHeight = cardWidth * 1.4;
  const rowStep = cardHeight * ROW_STEP;
  const roomToRaise = cardHeight * 0.2;
  const angle = MAX_TURN * RADIANS;
  // Reserve espaço para as pontas inclinadas do leque e para os índices entre vizinhas.
  const edgeWidth = style === 'fan' ? cardWidth * Math.cos(angle) + cardHeight * Math.sin(angle) : cardWidth;
  const gutter = style === 'fan' ? MARGIN * 2 : 20;
  const capacity = Math.max(Math.floor((width - edgeWidth - gutter) / (cardWidth * MIN_STEP)) + 1, 1);
  const rows = wrap || style === 'rows' ? Math.max(Math.ceil(count / capacity), 1) : 1;
  const perRow = Math.max(Math.ceil(count / rows), 1);
  const rowOffset = (row: number) => (rows - 1 - row) * rowStep;

  if (style === 'fan') {
    const fans = Array.from({ length: rows }, (_, row) =>
      fanOf(Math.max(Math.min(perRow, count - row * perRow), 1), width, cardWidth));
    return {
      height: Math.max(...fans.map(({ height }, row) => height + rowOffset(row))) + roomToRaise,
      pose(index) {
        const row = Math.floor(index / perRow);
        const pose = fans[row]!.pose(index % perRow);
        return { ...pose, y: pose.y - rowOffset(row) };
      },
    };
  }

  return {
    height: cardHeight + (rows - 1) * rowStep + roomToRaise,
    pose(index) {
      const row = Math.floor(index / perRow);
      const inRow = Math.min(perRow, count - row * perRow);
      const step = Math.min(cardWidth * 0.9, (width - cardWidth - 20) / Math.max(inRow - 1, 1));
      return {
        x: ((index % perRow) - (inRow - 1) / 2) * step,
        y: -cardHeight / 2 - rowOffset(row),
        rotation: 0,
      };
    },
  };
}
