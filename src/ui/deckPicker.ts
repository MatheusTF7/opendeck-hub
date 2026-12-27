import { isJoker, suitOf, type Card } from '../core/cards';
import {
  artUrl, backs, backUrl, chooseBack, chooseDeck, chooseReducedHand,
  currentBack, currentDeck, decks, hasReducedHand, miniBacks, type ArtOption,
} from './cardArt';
import {
  CARD_INDEX_SIZE, CARD_SIZE, cardWidthAtSize,
  chooseCardIndexSize, chooseCardSize, currentCardIndexSize, currentCardSize,
} from './cardSize';
import { h } from './dom';
import { cardText, createFront } from './scene';

let pickers = 0;
const MINI = { id: 'mini', label: 'Mini' };

export function cardSizeFields(onCardSize?: () => void, onIndexSize?: () => void) {
  const sample: Card = 'QH';
  const referenceWidth = 76;
  const card = h('span', { className: 'card-size-sample index-corner' });
  const preview = h('div', { className: 'card-size-preview', ariaHidden: 'true' }, card);
  preview.style.setProperty('--preview-max-width', `${cardWidthAtSize(referenceWidth, CARD_SIZE.max)}px`);

  function refreshArt(): void {
    preview.toggleAttribute('data-reduced-hand', hasReducedHand());
    card.replaceChildren(createFront(sample));
  }
  function resizeCard(): void {
    card.style.setProperty('--card-w', `${cardWidthAtSize(referenceWidth)}px`);
  }
  function resizeIndex(): void {
    card.style.setProperty('--card-index-scale', String(currentCardIndexSize() / 100));
  }

  const cardSize = sizeField({
    ...CARD_SIZE, name: 'card-size', label: 'Tamanho das cartas',
    size: currentCardSize(), choose: chooseCardSize,
  }, () => {
    resizeCard();
    onCardSize?.();
  });
  const indexSize = sizeField({
    ...CARD_INDEX_SIZE, name: 'card-index-size', label: 'Tamanho do valor e do naipe',
    size: currentCardIndexSize(), choose: chooseCardIndexSize,
  }, () => {
    resizeIndex();
    onIndexSize?.();
  });
  refreshArt();
  resizeCard();
  resizeIndex();
  const element = h('div', { className: 'card-size-settings' },
    h('div', { className: 'card-size-controls' }, cardSize, indexSize), preview);
  return { element, refreshArt };
}

function sizeField(
  { name, label, min, max, step, size, choose }: {
    name: string; label: string; min: number; max: number; step: number; size: number; choose(size: number): void;
  },
  onChange?: () => void,
): HTMLElement {
  const value = h('span', { className: 'card-size-value', ariaHidden: 'true' });
  const input = h('input', {
    type: 'range', name,
    min: String(min), max: String(max), step: String(step),
    value: String(size),
    oninput() {
      choose(input.valueAsNumber);
      showValue();
      onChange?.();
    },
  });
  const showValue = () => {
    value.textContent = `${input.value}%`;
    input.ariaValueText = `${input.value} por cento`;
  };
  showValue();
  return h('label', { className: 'card-size' }, label, value, input);
}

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
