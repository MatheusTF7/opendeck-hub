import { settingsAt, type AnyGame, type GameSetting } from '../core/match';
import { isDraw } from '../core/draw';
import { findGame, games } from '../games';
import { h } from './dom';
import { inPairs, loadChoice, type GameChoice } from './choices';

/** Quantas regras, as primeiras do jogo, aparecem sempre no resumo. */
const MAIN_RULES = 3;
/** Com mais regras que isto, sem contar os sorteios, elas ganham uma tela própria. */
const MAX_INLINE = 4;
let groups = 0;

export const hasRulesScreen = (game: AnyGame) => 
  game.settings.filter((setting) => !isDraw(setting)).length > MAX_INLINE;

const isToggle = (setting: GameSetting) => 'choices' in setting && setting.toggle !== undefined;

function valueLabel(setting: GameSetting, value: number): string {
  return 'choices' in setting ? setting.choices.find((choice) => choice.value === value)!.label : String(value);
}

/** As regras principais e as que foram mudadas, em uma linha. */
export function describeRules({ game: id, seats, settings }: GameChoice): string {
  const text = settingsAt(findGame(id)!, seats)
    .filter((setting, i) => (i < MAIN_RULES && !isToggle(setting)) || settings[setting.id] !== setting.default)
    .map((setting) => {
      const label = valueLabel(setting, settings[setting.id]!);
      return 'choices' in setting ? label : `${setting.label}: ${label}`;
    })
    .join(', ');
  return text.charAt(0) + text.slice(1).toLowerCase();
}

/** Todas as regras, para quem só pode olhar. */
export const rulesList = ({ game: id, seats, settings }: GameChoice) =>
  h(
    'dl',
    { className: 'rules-list' },
    ...settingsAt(findGame(id)!, seats).map((setting) =>
      h('div', {}, h('dt', {}, setting.label), h('dd', {}, valueLabel(setting, settings[setting.id]!))),
    ),
  );

/** Opções lado a lado, uma só escolhida. */
export function segments(
  label: string,
  options: readonly { value: number; label: string }[],
  current: number,
  onPick: (value: number) => void,
): HTMLElement {
  const name = `segments${groups++}`;
  return h(
    'fieldset',
    { className: 'segments' },
    h('legend', {}, label),
    h(
      'div',
      {},
      ...options.map(({ value, label: text }) =>
        h(
          'label',
          {},
          h('input', { type: 'radio', name, checked: value === current, onchange: () => onPick(value) }),
          h('span', {}, text),
        ),
      ),
    ),
  );
}

/** Troca o jogo em `choice`, com as regras da última vez, e mantém a mesa se o outro também aceitar. */
export function gameField(choice: GameChoice, onChange: () => void): HTMLElement {
  const options = games.map(({ name }, value) => ({ value, label: name }));
  return segments('Jogo', options, games.findIndex(({ id }) => id === choice.game), (index) => {
    const game = games[index]!;
    const { seats } = choice;
    Object.assign(choice, loadChoice(game.id), game.seatOptions.includes(seats) && { seats });
    onChange();
  });
}

export function seatsField(choice: GameChoice, onChange: () => void, cpu = false): HTMLElement[] {
  const game = findGame(choice.game)!;
  const { seatOptions, partners } = game;
  if (seatOptions.length < 2) return [];
  const label = (seats: number) => {
    if (inPairs(game, seats)) return cpu ? 'Em dupla' : '4 em duplas';
    if (cpu) return seats === 2 ? 'Contra 1 CPU' : `Contra ${seats - 1} CPUs`;
    return partners ? `${seats} jogadores` : String(seats);
  };
  const options = seatOptions.map((value) => ({ value, label: label(value) }));
  return [
    segments(cpu ? 'Modo de jogo' : partners ? 'Quem joga' : 'Jogadores', options, choice.seats, (seats) => {
      choice.seats = seats;
      onChange();
    }),
  ];
}

/** Um campo por regra. Cada mudança já fica em `choice`. */
export function ruleFields(choice: GameChoice, onChange: () => void): HTMLElement[] {
  const game = findGame(choice.game)!;
  const settings = settingsAt(game, choice.seats);
  const set = (id: string, value: number) => {
    choice.settings = { ...choice.settings, [id]: value };
    onChange();
  };
  const field = (setting: GameSetting) => {
    const value = choice.settings[setting.id]!;
    const pick = (next: number) => set(setting.id, next);
    if (!('choices' in setting)) return stepper(setting, value, pick);
    // Com três em um jogo de duplas, só há lugares para sortear.
    const plain = setting.id === 'seating' && !inPairs(game, choice.seats);
    return setting.toggle
      ? toggle(plain ? { ...setting.toggle, label: 'Sortear lugares' } : setting.toggle, value === 1, (on) => pick(Number(on)))
      : segments(setting.label, setting.choices, value, pick);
  };
  // As chaves ficam juntas, depois das outras, e os sorteios à parte.
  const switches = settings.filter((setting) => isToggle(setting) && !isDraw(setting)).map(field);
  return [
    ...settings.filter((setting) => !isToggle(setting)).map(field),
    ...(switches.length > 0 ? [h('div', { className: 'switches' }, ...switches)] : []),
    h('fieldset', { className: 'switches' }, h('legend', {}, 'Sorteios'), ...settings.filter(isDraw).map(field)),
  ];
}

function toggle({ label, about }: { label: string; about: string }, on: boolean, onPick: (on: boolean) => void) {
  const input = h('input', { type: 'checkbox', checked: on, onchange: () => onPick(input.checked) });
  input.setAttribute('role', 'switch');
  return h('label', { className: 'switch' }, h('span', {}, h('b', {}, label), h('small', {}, about)), input);
}

function stepper(
  { id, label, min, max }: Extract<GameSetting, { min: number }>,
  value: number,
  onPick: (value: number) => void,
): HTMLElement {
  let current = value;
  const input = h('input', {
    type: 'number', name: id, ariaLabel: label, min: String(min), max: String(max), value: String(value), inputMode: 'numeric',
  });
  const move = (next: number) => {
    if (!Number.isNaN(next)) current = Math.min(max, Math.max(min, Math.round(next)));
    input.value = String(current);
    onPick(current);
  };
  input.onchange = () => move(input.valueAsNumber);
  const button = (text: string, name: string, by: number) =>
    h('button', { type: 'button', ariaLabel: name, onclick: () => move(current + by) }, text);
  return h(
    'fieldset',
    { className: 'stepper' },
    h('legend', {}, label),
    h('div', {}, button('−', 'Diminuir', -1), input, button('+', 'Aumentar', 1)),
  );
}
