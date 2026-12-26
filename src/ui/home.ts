import { h } from './dom';
import { loadSession, newSession, type Session } from './session';

const DEFAULT_NAMES = ['Jogador 1', 'Jogador 2', 'Jogador 3', 'Jogador 4'];

interface HomeOptions {
  onLocal(session: Session): void;
  onNetwork(): void;
}

export function renderHome(root: HTMLElement, { onLocal: onStart, onNetwork }: HomeOptions): void {
  const names = DEFAULT_NAMES.map((name, seat) =>
    h('input', { type: 'text', name: `seat${seat}`, placeholder: name, maxLength: 12, autocomplete: 'off' }),
  );
  const target = h('input', {
    type: 'number', name: 'target', min: '1', max: '99', required: true, value: '21', inputMode: 'numeric',
  });
  const hide = h('input', { type: 'checkbox', name: 'hide', checked: true });

  const pair = (title: string, a: number, b: number) =>
    h(
      'fieldset',
      {},
      h('legend', {}, title),
      ...[a, b].map((seat) => h('label', {}, `Lugar ${seat + 1}`, names[seat]!)),
    );

  const form = h(
    'form',
    {},
    h('div', { className: 'pairs' }, pair('Dupla 1', 0, 2), pair('Dupla 2', 1, 3)),
    h('label', { className: 'row' }, 'Pontos para vencer', target),
    h('label', { className: 'row' }, 'Esconder as cartas ao passar o celular', hide),
    h('button', { className: 'secondary', type: 'submit' }, 'Começar neste aparelho'),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const chosen = names.map((input, seat) => input.value.trim() || DEFAULT_NAMES[seat]!);
    onStart(newSession(chosen, hide.checked, target.valueAsNumber));
  });

  const home = h(
    'div',
    { className: 'home' },
    h('h1', {}, 'Tressete'),
    h('p', {}, 'Quatro jogadores, em duplas.'),
    h('button', { className: 'primary', type: 'button', onclick: onNetwork }, 'Jogar em rede'),
    h('p', { className: 'hint' }, 'Cada um no próprio celular, todos no mesmo Wi-Fi.'),
    h('h2', {}, 'Em um aparelho só'),
  );
  const saved = loadSession();
  if (saved) {
    const { score, handNumber } = saved.match.viewFor(0);
    const resume = h(
      'button',
      { className: 'resume', type: 'button', onclick: () => onStart(saved) },
      h('b', {}, 'Continuar partida'),
      h('span', {}, `Mão ${handNumber}, placar ${score[0]} a ${score[1]}`),
    );
    home.append(resume);
  }
  home.append(form);
  root.replaceChildren(home);
}
