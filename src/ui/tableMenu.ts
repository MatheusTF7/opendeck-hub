import { h } from './dom';
import { chooseHandStyle, currentHandStyle, HAND_STYLES } from './handLayout';

/** Opções da mesa que só valem neste aparelho. `onHandStyle` avisa que a mão mudou de forma. */
export function tableMenu(onHandStyle: () => void) {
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
  const current = currentHandStyle();
  const dialog: HTMLDialogElement = h(
    'dialog',
    { className: 'result menu', ariaLabel: 'Opções da mesa' },
    h('h2', {}, 'Opções da mesa'),
    h(
      'fieldset',
      { className: 'options' },
      h('legend', {}, 'Suas cartas'),
      ...HAND_STYLES.map(({ id, label, about }) =>
        h(
          'label',
          { className: 'option' },
          h('input', {
            type: 'radio',
            name: 'hand-style',
            checked: id === current,
            onchange() {
              chooseHandStyle(id);
              onHandStyle();
            },
          }),
          h('b', {}, label),
          h('small', {}, about),
        ),
      ),
    ),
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
        dialog.showModal();
      },
    },
    '☰',
  );
  return { button, dialog };
}

export function leaveFullscreen(): void {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
