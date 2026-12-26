import { readSaved, writeSaved } from '../net/storage';

/** Como a mão de quem joga aparece. A escolha vale para todos os jogos, só neste aparelho. */
export type HandStyle = 'rows' | 'line' | 'fan';

export const HAND_STYLES: readonly { id: HandStyle; label: string; about: string }[] = [
  { id: 'rows', label: 'Várias linhas', about: 'Todas as cartas com o índice à vista' },
  { id: 'line', label: 'Linha única', about: 'Mais compacta: sobra espaço para a mesa' },
  { id: 'fan', label: 'Leque', about: 'Como se segura as cartas na mão' },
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

export interface Fan {
  /** Altura ocupada pelo leque inteiro. */
  height: number;
  /** Centro de cada carta: `x` a partir do meio do leque e `y` a partir da base dele. */
  pose(index: number): { x: number; y: number; rotation: number };
}

/** Cartas em um arco, giradas em torno de um ponto abaixo da tela, sem passar da largura dada. */
export function fanOf(count: number, width: number, cardWidth: number): Fan {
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
