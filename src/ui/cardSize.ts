import { readSaved, writeSaved } from '../net/storage';

export const CARD_SIZE = { min: 70, max: 110, step: 5, standard: 90 };
export const CARD_INDEX_SIZE = { min: 75, max: 110, step: 5, standard: 100 };

function readSize(key: string, { min, max, step, standard }: typeof CARD_SIZE): number {
  const saved = Number(readSaved(key));
  return saved >= min && saved <= max && (saved - min) % step === 0 ? saved : standard;
}

let cardSize = readSize('card-size', CARD_SIZE);
let indexSize = readSize('card-index-size', CARD_INDEX_SIZE);

export const currentCardSize = () => cardSize;
export const currentCardIndexSize = () => indexSize;

export function chooseCardSize(size: number): void {
  cardSize = size;
  writeSaved('card-size', String(size));
}

export function chooseCardIndexSize(size: number): void {
  indexSize = size;
  writeSaved('card-index-size', String(size));
}

export function cardWidthAtSize(width: number, size = currentCardSize()): number {
  return Math.round(width * size / 100);
}
