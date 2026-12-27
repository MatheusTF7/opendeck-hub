import { isJoker, rankOf, suitOf, type Card, type Rank, type Suit } from '../core/cards';
import { readSaved, writeSaved } from '../net/storage';

/** Todos os baralhos têm a mesma proporção e moldura: o recorte em style.css serve para todos. */
const files = import.meta.glob<string>(
  ['../assets/{classic-color,classic-ghost,modern-custom}/*.svg', '../assets/backs/*.svg', '!../assets/**/*-plain.svg', '!../assets/backs/{back-red,back-blue,back-*-min,empty-card}.svg'],
  { eager: true, query: '?url', import: 'default' },
);

export interface ArtOption {
  id: string;
  label: string;
  credit: string;
}

const REVK = 'Adrian Kennard (RevK), me.uk/cards, domínio público (CC0)';
const UNKNOWN = 'autor não identificado; se for seu, avise pelo repositório do projeto';

/** O primeiro de cada lista é o padrão. Origem e licença: src/assets/README.md. */
export const decks: readonly ArtOption[] = [
  { id: 'classic-color', label: 'Clássico', credit: REVK },
  { id: 'classic-ghost', label: 'Clássico claro', credit: REVK },
  { id: 'modern-custom', label: 'Moderno', credit: UNKNOWN },
];
// Ficam de fora: back-red e back-blue (360 KB cada) e os -min, cuja estampa vira uma cor lisa no tamanho da mesa.
export const backs: readonly ArtOption[] = [
  { id: 'back-red-large', label: 'Vermelho', credit: REVK },
  { id: 'back-black-large', label: 'Preto', credit: REVK },
  { id: 'back-red-custom', label: 'Xadrez vermelho', credit: UNKNOWN },
  { id: 'back-blue-custom', label: 'Xadrez azul', credit: UNKNOWN },
  { id: 'verso-listrado-azul', label: 'Listrado azul', credit: 'OpenDeck Hub' },
  { id: 'verso-listrado-vermelho', label: 'Listrado vermelho', credit: 'OpenDeck Hub' },
];
export const miniBacks: readonly ArtOption[] = [
  { id: 'back-neutral-blue', label: 'Azul neutro (v1)', credit: 'OpenDeck Hub' },
  { id: 'back-neutral-red', label: 'Vermelho neutro (v1)', credit: 'OpenDeck Hub' },
  ...backs,
];

const pick = (options: readonly ArtOption[], id: string | null) =>
  options.find((option) => option.id === id) ?? options[0]!;

/** Vale só para este aparelho; os outros jogadores veem o baralho que escolheram. */
let deck = pick(decks, readSaved('deck'));
const savedBack = readSaved('back');
let back = backs.find(({ id }) => id === savedBack);
let reducedHand = readSaved('reduced-hand') === 'on';
const savedMiniBack = readSaved('mini-back');
let miniBack = miniBacks.find(({ id }) => id === savedMiniBack);

export const currentDeck = () => deck;
export const currentBack = () => reducedHand ? miniBack ?? back ?? miniBacks[0]! : back ?? backs[0]!;
export const hasReducedHand = () => reducedHand;
export function chooseDeck(option: ArtOption): void {
  deck = option;
  writeSaved('deck', option.id);
  chooseReducedHand(false);
}
export function chooseBack(option: ArtOption): void {
  if (reducedHand) {
    miniBack = option;
    writeSaved('mini-back', option.id);
    return;
  }
  back = option;
  writeSaved('back', option.id);
}
export function chooseReducedHand(on: boolean): void {
  reducedHand = on;
  writeSaved('reduced-hand', on ? 'on' : 'off');
}

const SUIT_FILE: Record<Suit, string> = { S: 'spades', H: 'hearts', C: 'clubs', D: 'diamonds' };
/** A dama é 11 e o valete, 12, em todas as pastas. */
const RANK_FILE: Partial<Record<Rank, string>> = { A: '1', Q: '11', J: '12', K: '13' };

function fileUrl(path: string): string {
  const url = files[`../assets/${path}.svg`];
  if (!url) throw new Error(`Falta a arte ${path}`);
  return url;
}

export const isRedJoker = (card: Card) => card.startsWith('X1');
export const backUrl = (option = currentBack()) => fileUrl(`backs/${option.id}`);

export function artUrl(card: Card, option = deck): string {
  if (isJoker(card)) return fileUrl(`backs/joker-${isRedJoker(card) ? 'red' : 'black'}`);
  const rank = rankOf(card);
  return fileUrl(`${option.id}/${SUIT_FILE[suitOf(card)]}-${RANK_FILE[rank] ?? rank}`);
}

/** Baixa as artes antes do jogo, para nenhuma carta virar em branco. */
export function preloadArt(cards: readonly Card[]): void {
  for (const url of new Set([backUrl(), ...cards.map((card) => artUrl(card))])) new Image().src = url;
}
