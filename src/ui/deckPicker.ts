import type { Card } from '../core/cards';
import {
  artUrl, backs, backUrl, chooseBack, chooseDeck, currentBack, currentDeck, decks, type ArtOption,
} from './cardArt';
import { h } from './dom';

const SAMPLE: readonly Card[] = ['AS', 'QH', 'KC'];
let pickers = 0;

/** Escolha das cartas e do verso, só para este aparelho. */
export function deckPicker(): HTMLElement {
  const group = `deck${pickers++}`;
  const title = h('summary', {});
  const credit = h('p', { className: 'credit' });
  const refresh = () => {
    const [deck, back] = [currentDeck(), currentBack()];
    title.textContent = `Baralho: ${deck.label}`;
    credit.textContent = `Cartas: ${deck.credit}. Verso: ${back.credit}.`;
  };
  refresh();
  const choices = (
    id: string,
    label: string,
    options: readonly ArtOption[],
    current: ArtOption,
    choose: (option: ArtOption) => void,
    pictures: (option: ArtOption) => string[],
  ) =>
    h(
      'fieldset',
      { className: 'options art-options', name: id },
      h('legend', {}, label),
      ...options.map((option) =>
        h(
          'label',
          { className: 'option' },
          h('input', {
            type: 'radio', name: `${group}-${id}`, checked: option === current,
            onchange: () => {
              choose(option);
              refresh();
            },
          }),
          // lazy: as amostras só são baixadas quando a pessoa abre a escolha.
          h('span', { className: 'sample' }, ...pictures(option).map((src) => h('img', { loading: 'lazy', alt: '', src }))),
          h('b', {}, option.label),
        ),
      ),
    );
  return h(
    'details',
    { className: 'deck-picker' },
    title,
    choices('deck', 'Cartas', decks, currentDeck(), chooseDeck, (option) => SAMPLE.map((card) => artUrl(card, option))),
    choices('back', 'Verso', backs, currentBack(), chooseBack, (option) => [backUrl(option)]),
    h('p', { className: 'credit' }, 'Só muda neste aparelho.'),
    credit,
  );
}
