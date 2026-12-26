import type { Card } from '../core/cards';
import { artUrl } from './cardArt';
import { h } from './dom';

export interface Cover {
  color: string;
  /** Em leque, da esquerda para a direita. */
  cards: readonly Card[];
  about: string;
}

/** A capa de cada jogo de `src/games/index.ts`, na ordem em que aparecem no início. */
export const covers: Readonly<Record<string, Cover>> = {
  buraco: {
    color: '#1d6c93',
    cards: ['10C', 'JC', 'QC', 'KC', 'AC'],
    about: 'Baixe sequências e trincas com sua dupla e feche canastras.',
  },
  tressete: {
    color: '#93333f',
    cards: ['AS', '2S', '3S'],
    about: 'Siga o naipe e ganhe as vazas. O 3 é a carta mais forte.',
  },
  batidinha: {
    color: '#23704f',
    cards: ['JH', 'QH', 'KH'],
    about: 'Combine todas as cartas da mão e bata antes dos outros.',
  },
};

export function coverOf(gameId: string): Cover {
  const cover = covers[gameId];
  if (!cover) throw new Error(`Jogo sem capa: ${gameId}`);
  return cover;
}

/** As cartas da capa, no baralho escolhido neste aparelho. Tamanho e abertura ficam em style.css. */
export function fan({ cards }: Cover): HTMLElement {
  const element = h('span', { className: cards.length > 3 ? 'fan many' : 'fan', ariaHidden: 'true' });
  element.style.setProperty('--n', String(cards.length));
  cards.forEach((card, index) => {
    const picture = h('img', { src: artUrl(card), alt: '', draggable: false });
    picture.style.setProperty('--i', String(index));
    element.append(picture);
  });
  return element;
}
