import { cardSizeFields, deckFields } from './deckPicker';
import { h } from './dom';
import { chooseHandStyle, currentHandStyle, HAND_STYLES } from './handLayout';
import type { DealControl } from './table';

/** Uma escolha entre várias, com a explicação de cada uma. */
export function optionsField<Id extends string>(
  legend: string,
  name: string,
  options: readonly { id: Id; label: string; about: string }[],
  current: Id,
  onPick: (id: Id) => void,
): HTMLElement {
  return h(
    'fieldset',
    { className: 'options' },
    h('legend', {}, legend),
    ...options.map(({ id, label, about }) =>
      h(
        'label',
        { className: 'option' },
        h('input', { type: 'radio', name, checked: id === current, onchange: () => onPick(id) }),
        h('b', {}, label),
        h('small', {}, about),
      ),
    ),
  );
}

/** Uma opção de ligar e desligar. */
export function checkField(label: string, name: string, onChange: (on: boolean) => void) {
  const input = h('input', { type: 'checkbox', name, onchange: () => onChange(input.checked) });
  return { input, field: h('label', { className: 'row' }, label, input) };
}

/** A escolha do anfitrião de nunca mostrar a animação de embaralhar e dar as cartas. */
export const skipDealField = (onChange: (on: boolean) => void) =>
  checkField('Sempre pular a animação de dar as cartas', 'skip-deal', onChange);

/**
 * Opções da mesa. A forma da mão, o baralho e a tela cheia só valem neste aparelho.
 * Pular a animação vale para todos e só aparece para o anfitrião.
 * `extras` é o lugar das opções que só um jogo tem.
 */
export function tableMenu(
  onHandStyle: () => void,
  onDeckChange: () => void,
  onCardSize: () => void,
  onCardIndexSize: () => void,
  deal: () => DealControl,
) {
  const skip = skipDealField((on) => deal().setAlways(on));
  const fullscreen = h('button', {
    className: 'secondary',
    type: 'button',
    // No iPhone, o navegador não oferece tela cheia para páginas.
    hidden: !document.fullscreenEnabled,
    onclick() {
      // A tela cheia abre por cima de tudo: o menu precisa sair antes.
      dialog.close();
      const change = document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      // Recusada pelo navegador, a mesa continua como estava.
      change.catch(() => {});
    },
  });
  const extras = h('div');
  const sizes = cardSizeFields(onCardSize, onCardIndexSize);
  const decks = deckFields(['QH'], () => {
    sizes.refreshArt();
    onDeckChange();
  });
  const dialog: HTMLDialogElement = h(
    'dialog',
    { className: 'result menu', ariaLabel: 'Opções da mesa' },
    h('h2', {}, 'Opções da mesa'),
    sizes.element,
    optionsField('Suas cartas', 'hand-style', HAND_STYLES, currentHandStyle(), (id) => {
      chooseHandStyle(id);
      onHandStyle();
    }),
    h('details', { className: 'deck-settings' }, h('summary', {}, 'Baralho'), ...decks),
    extras,
    skip.field,
    fullscreen,
    h('button', { className: 'primary', type: 'button', onclick: () => dialog.close() }, 'Fechar'),
  );
  // Tocar fora também fecha.
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    if (x < left || x > right || y < top || y > bottom) dialog.close();
  });
  const button = h(
    'button',
    {
      className: 'exit',
      type: 'button',
      ariaLabel: 'Opções da mesa',
      title: 'Opções da mesa',
      onclick() {
        fullscreen.textContent = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia';
        skip.field.hidden = !deal().canSkip;
        skip.input.checked = deal().always;
        dialog.showModal();
      },
    },
    '☰',
  );
  return { button, dialog, extras };
}

export function leaveFullscreen(): void {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
