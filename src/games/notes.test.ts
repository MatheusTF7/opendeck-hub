import { expect, test } from 'vitest';
import { batidinhaNote, buracoNote, tresseteNote } from './notes';

const name = (seat: number) => ['Ana', 'Bia', 'Caio', 'Duda'][seat]!;

test('uma carta comprada do monte nunca aparece no registro', () => {
  const hidden = [
    batidinhaNote({ type: 'drew', seat: 0, from: 'stock', card: '7S' }, name),
    buracoNote({ type: 'drew', seat: 0, card: '7S' }, name),
    buracoNote({ type: 'drew', seat: 0, card: '7S', replaced: true }, name),
  ];
  for (const note of hidden) {
    expect(note!.text).toContain('Ana');
    expect(note!.cards).toBeUndefined();
  }
  expect(batidinhaNote({ type: 'drew', seat: 1, from: 'discard', card: '7S' }, name)!.cards).toEqual([{ card: '7S' }]);
});

test('no tressete, a vaza vem inteira, com quem jogou cada carta', () => {
  expect(tresseteNote({ type: 'cardPlayed', seat: 0, card: '3S' }, name)).toBeNull();
  expect(tresseteNote({ type: 'trickWon', seat: 1, cards: [{ seat: 0, card: '4S' }, { seat: 1, card: '3S' }] }, name)).toEqual({
    text: 'Bia levou a vaza',
    cards: [{ card: '4S', by: 'Ana' }, { card: '3S', by: 'Bia' }],
  });
});
