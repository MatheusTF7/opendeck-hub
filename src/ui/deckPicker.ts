import type { Card } from '../core/cards';
import {
  artUrl, backs, backUrl, chooseBack, chooseDeck, currentBack, currentDeck, decks, type ArtOption,
} from './cardArt';
import { h } from './dom';

const SAMPLE: readonly Card[] = ['AS', 'QH', 'KC'];
let pickers = 0;

/** Escolha das cartas e do verso, só para este aparelho. `sample` são as cartas da amostra. */
export function deckFields(sample: readonly Card[], onChange?: () => void): HTMLElement[] {
  const group = `deck${pickers++}`;
  const credit = h('p', { className: 'credit' });
  const refresh = () => {
    const [deck, back] = [currentDeck(), currentBack()];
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
              onChange?.();
            },
          }),
          // lazy: as amostras só são baixadas quando a pessoa abre a escolha.
          h('span', { className: 'sample' }, ...pictures(option).map((src) => h('img', { loading: 'lazy', alt: '', src }))),
          h('b', {}, option.label),
        ),
      ),
    );
  return [
    choices('deck', 'Cartas', decks, currentDeck(), chooseDeck, (option) => sample.map((card) => artUrl(card, option))),
    choices('back', 'Verso', backs, currentBack(), chooseBack, (option) => [backUrl(option)]),
    h('p', { className: 'credit' }, 'Só muda neste aparelho.'),
    credit,
  ];
}

/** A mesma escolha, recolhida, para telas com outros assuntos. */
export function deckPicker(): HTMLElement {
  const title = h('summary', {});
  const refresh = () => (title.textContent = `Baralho: ${currentDeck().label}`);
  refresh();
  return h('details', { className: 'fold' }, title, ...deckFields(SAMPLE, refresh));
}
