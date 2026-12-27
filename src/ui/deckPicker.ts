import { isJoker, suitOf, type Card } from '../core/cards';
import {
  artUrl, backs, backUrl, chooseBack, chooseDeck, chooseReducedHand,
  currentBack, currentDeck, decks, hasReducedHand, miniBacks, type ArtOption,
} from './cardArt';
import { h } from './dom';
import { cardText } from './scene';

let pickers = 0;
const MINI = { id: 'mini', label: 'Mini' };

/** Aparência do baralho, só para este aparelho. `sample` são as cartas da amostra. */
export function deckFields(sample: readonly Card[], onChange?: () => void): HTMLElement[] {
  const group = `deck${pickers++}`;
  const credit = h('p', { className: 'credit' });
  const refresh = () => {
    const [deck, back] = [currentDeck(), currentBack()];
    credit.textContent = `Cartas: ${deck.credit}. Verso: ${back.credit}.`;
    const mini = hasReducedHand();
    backOptions.hidden = mini;
    miniBackOptions.hidden = !mini;
    for (const input of (mini ? miniBackOptions : backOptions).querySelectorAll('input')) input.checked = input.value === back.id;
  };
  const choices = <Option extends { id: string; label: string }>(
    id: string,
    label: string,
    options: readonly Option[],
    current: Option,
    choose: (option: Option) => void,
    pictures: (option: Option) => HTMLElement[],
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
            type: 'radio', name: `${group}-${id}`, value: option.id, checked: option === current,
            onchange: () => {
              choose(option);
              refresh();
              onChange?.();
            },
          }),
          // lazy: as amostras só são baixadas quando a pessoa abre a escolha.
          h('span', { className: 'sample', ariaHidden: 'true' }, ...pictures(option)),
          h('b', {}, option.label),
        ),
      ),
    );
  const picture = (src: string) => h('img', { loading: 'lazy', alt: '', src });
  const backOptions = choices('back', 'Verso', backs, currentBack(), chooseBack, (option) => [picture(backUrl(option))]);
  const miniBackOptions = choices('mini-back', 'Verso do Mini', miniBacks, currentBack(), chooseBack, (option) => [picture(backUrl(option))]);
  const deckOptions = choices<ArtOption | typeof MINI>(
    'deck', 'Cartas', [...decks, MINI], hasReducedHand() ? MINI : currentDeck(),
    (option) => {
      if ('credit' in option) chooseDeck(option);
      else chooseReducedHand(true);
    },
    (option) => sample.map((card) => {
      if ('credit' in option) return picture(artUrl(card, option));
      const red = !isJoker(card) && (suitOf(card) === 'H' || suitOf(card) === 'D');
      return h('span', { className: red ? 'mini-sample red' : 'mini-sample' }, cardText(card));
    }),
  );
  refresh();
  return [
    deckOptions,
    backOptions,
    miniBackOptions,
    h('p', { className: 'credit' }, 'Só muda neste aparelho.'),
    credit,
  ];
}
