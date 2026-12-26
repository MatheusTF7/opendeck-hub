import { CODE_LENGTH, CODE_PATTERN } from '../net/signalProtocol';
import { findGame } from '../games';
import { h } from './dom';
import { firstChoice, gamePicker, seatGroups } from './gamePicker';
import { loadSession, newSession, type Session } from './session';
import { tableOf } from './tables';

const MAX_SEATS = 4;
const defaultName = (seat: number) => `Jogador ${seat + 1}`;

interface HomeOptions {
  onLocal(session: Session): void;
  onNetwork(): Promise<void> | void;
  /** Este aparelho pode hospedar a sala, em vez de só entrar em uma. */
  canHost: boolean;
  /** Entrar em uma sala pelo código; sem isto, a tela não oferece a opção. */
  onCode?: (code: string) => void;
}

export function renderHome(root: HTMLElement, { onLocal: onStart, onNetwork, canHost, onCode }: HomeOptions): void {
  let choice = firstChoice();
  // Os campos são sempre os mesmos, para os nomes digitados sobreviverem à troca de jogo.
  const names = Array.from({ length: MAX_SEATS }, (_, seat) =>
    h('input', { type: 'text', name: `seat${seat}`, placeholder: defaultName(seat), maxLength: 12, autocomplete: 'off' }),
  );
  const target = h('input', {
    type: 'number', name: 'target', min: '1', max: '99', required: true, inputMode: 'numeric',
  });
  const hide = h('input', { type: 'checkbox', name: 'hide', checked: true });

  const picker = h('div', { className: 'picker' });
  const seats = h('div', { className: 'pairs' });
  const showChoice = () => {
    const game = findGame(choice.game)!;
    const groups = seatGroups(game, choice.seats);
    picker.replaceChildren(
      ...gamePicker(choice, (next) => {
        if (next.game !== choice.game) target.valueAsNumber = findGame(next.game)!.defaultTarget;
        choice = next;
        showChoice();
      }),
    );
    seats.replaceChildren(
      ...groups.map((group) =>
        h(
          'fieldset',
          {},
          h('legend', {}, group.title),
          ...group.seats.map((seat) => h('label', {}, `Lugar ${seat + 1}`, names[seat]!)),
        ),
      ),
    );
    seats.classList.toggle('single', groups.length === 1);
  };
  target.valueAsNumber = findGame(choice.game)!.defaultTarget;
  showChoice();

  const form = h(
    'form',
    {},
    picker,
    seats,
    h('label', { className: 'row' }, 'Pontos para vencer', target),
    h('label', { className: 'row' }, 'Esconder as cartas ao passar o celular', hide),
    h('button', { className: 'secondary', type: 'submit' }, 'Começar neste aparelho'),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const chosen = names
      .slice(0, choice.seats)
      .map((input, seat) => input.value.trim() || defaultName(seat));
    onStart(newSession(choice, chosen, hide.checked, target.valueAsNumber));
  });

  const network = h('button', { className: 'primary', type: 'button' }, canHost ? 'Abrir sala' : 'Jogar em rede');
  const hint = h(
    'p',
    { className: 'hint', role: 'status' },
    canHost
      ? 'Os outros entram pelo navegador, no mesmo Wi-Fi, sem instalar nada.'
      : 'Cada um no próprio celular, todos no mesmo Wi-Fi.',
  );
  network.onclick = async () => {
    network.disabled = true;
    try {
      await onNetwork();
    } catch (error) {
      network.disabled = false;
      hint.textContent = error instanceof Error ? error.message : String(error);
    }
  };

  const home = h(
    'div',
    { className: 'home' },
    h('h1', {}, 'OpenDeck Hub'),
    h('p', {}, 'Jogos de baralho com os amigos, cada um no seu celular.'),
    network,
    ...(onCode ? [codeForm(onCode)] : []),
    hint,
    h('h2', {}, 'Em um aparelho só'),
  );
  const saved = loadSession();
  if (saved) {
    const resume = h(
      'button',
      { className: 'resume', type: 'button', onclick: () => onStart(saved) },
      h('b', {}, 'Continuar partida'),
      h('span', {}, `${findGame(saved.match.gameId)!.name}: ${tableOf(saved.match.gameId).progress(saved.match.viewFor(0))}`),
    );
    home.append(resume);
  }
  home.append(form);
  root.replaceChildren(home);
}

function codeForm(onCode: (code: string) => void): HTMLElement {
  const code = h('input', {
    type: 'text', name: 'code', placeholder: 'Código da sala', ariaLabel: 'Código da sala',
    maxLength: CODE_LENGTH, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, required: true,
  });
  const form = h(
    'form',
    { className: 'join' },
    code,
    h('button', { className: 'secondary', type: 'submit' }, 'Entrar'),
  );
  code.oninput = () => code.setCustomValidity('');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const typed = code.value.trim().toUpperCase();
    if (CODE_PATTERN.test(typed)) return onCode(typed);
    code.setCustomValidity(`O código tem ${CODE_LENGTH} letras e números, sem 0, 1, I, L ou O.`);
    code.reportValidity();
  });
  return form;
}
