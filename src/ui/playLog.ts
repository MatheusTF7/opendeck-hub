import type { PlayNote } from '../games/notes';
import { h } from './dom';
import { cardName, createFront } from './scene';
import { action, screen } from './shell';

/** Quantas jogadas ficam guardadas enquanto a mesa está aberta. */
const MOST = 60;

/** As jogadas que passaram pela mesa desde que ela foi aberta, da mais nova para a mais antiga. */
export function playLog() {
  const notes: PlayNote[] = [];
  const list = h('ol', { className: 'plays' });
  const close = () => dialog.close();
  // `menu`: o botão de voltar do celular fecha esta tela antes de sair da mesa.
  const dialog = h('dialog', { className: 'sheet menu', ariaLabel: 'Últimas jogadas' },
    screen('menu-page', 'Últimas jogadas', close, list, h('footer', {}, action('Fechar', close))));

  const item = ({ text, cards = [], mark }: PlayNote) =>
    h('li', { className: mark ? 'mark' : '' },
      h('span', {}, text),
      ...(cards.length > 0 ? [h('div', { className: 'faces' }, ...cards.map(({ card, by }) =>
        h('figure', {},
          h('span', { className: 'face', role: 'img', ariaLabel: cardName(card) }, createFront(card)),
          ...(by ? [h('figcaption', {}, by)] : []),
        )))] : []),
    );

  return {
    dialog,
    add(note: PlayNote | null): void {
      if (!note) return;
      notes.unshift(note);
      notes.splice(MOST);
      if (dialog.open) list.prepend(item(note));
    },
    open(): void {
      list.replaceChildren(...(notes.length > 0 ? notes.map(item) : [h('li', {}, 'Nenhuma jogada desde que esta mesa foi aberta.')]));
      dialog.showModal();
      dialog.scrollTop = 0;
    },
  };
}
