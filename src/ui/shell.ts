import { h } from './dom';

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  scan: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8h3v3H8zM14 14h2v2M14 8h2v2M8 14h2v2"/>',
  phone: '<path d="M7 3h10v18H7zM11 18h2"/>',
};

export function icon(name: keyof typeof ICONS): HTMLElement {
  const element = h('span', { className: 'icon', ariaHidden: 'true' });
  element.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
  return element;
}

/** Botão largo das telas do hub. */
export const action = (label: string, onclick: () => void, kind: 'main' | 'plain' = 'main', symbol?: keyof typeof ICONS) =>
  h('button', { className: `action ${kind}`, type: 'button', onclick }, ...(symbol ? [icon(symbol)] : []), label);

/** Cartão que leva a outra tela: um título, um resumo e a seta. */
export const linkCard = (title: string, about: string, onclick: () => void) =>
  h(
    'button',
    { className: 'link-card', type: 'button', onclick },
    h('span', {}, h('b', {}, title), h('small', {}, about)),
    icon('next'),
  );

export const backButton = (onclick: () => void, label = 'Voltar') =>
  h('button', { className: 'back-button', type: 'button', ariaLabel: label, onclick }, icon('back'));

/** Tela com título e botão de voltar. */
export const screen = (name: string, title: string, onBack: () => void, ...children: Node[]) =>
  h(
    'div',
    { className: `screen ${name}` },
    h('header', { className: 'bar' }, backButton(onBack), h('h1', {}, title)),
    ...children,
  );

/** Pergunta antes de algo que apaga uma partida; true se a pessoa quer seguir em frente. */
export function confirmLoss(title: string, text: string, confirm: string): Promise<boolean> {
  return new Promise((resolve) => {
    let sure = false;
    const dialog: HTMLDialogElement = h(
      'dialog',
      {
        className: 'result',
        onclose() {
          dialog.remove();
          resolve(sure);
        },
      },
      h('h2', {}, title),
      h('p', {}, text),
      h('button', { className: 'primary', type: 'button', onclick: () => dialog.close() }, 'Cancelar'),
      h(
        'button',
        {
          className: 'secondary danger',
          type: 'button',
          onclick() {
            sure = true;
            dialog.close();
          },
        },
        confirm,
      ),
    );
    document.body.append(dialog);
    dialog.showModal();
  });
}
