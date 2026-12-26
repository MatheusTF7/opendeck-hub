import { isJoker, rankOf, suitOf, type Card, type Rank, type Suit } from '../core/cards';
import backUrl from '../assets/back-red-min.svg?url';

const files = import.meta.glob<string>('../assets/*-{espadas,copas,paus,ouros}.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

const SUIT_FILE: Record<Suit, string> = { S: 'espadas', H: 'copas', C: 'paus', D: 'ouros' };
const RANK_FILE: Partial<Record<Rank, string>> = { A: '1', J: '11', Q: '12', K: '13' };

export const BACK_URL = backUrl;

export function artUrl(card: Card): string {
  const rank = rankOf(card);
  const url = files[`../assets/${RANK_FILE[rank] ?? rank}-${SUIT_FILE[suitOf(card)]}.svg`];
  if (!url) throw new Error(`Sem arte para a carta ${card}`);
  return url;
}

/** Baixa as artes antes do jogo, para nenhuma carta virar em branco. */
export function preloadArt(cards: readonly Card[]): void {
  for (const url of [backUrl, ...cards.filter((card) => !isJoker(card)).map(artUrl)]) new Image().src = url;
}
