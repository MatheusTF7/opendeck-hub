import type { AnyGame, GameSetting } from '../core/match';
import { findGame } from '../games';
import { h } from './dom';
import type { GameChoice } from './gamePicker';

/** Quantas regras, as primeiras do jogo, aparecem sempre no resumo. */
const MAIN_RULES = 3;
/** Com mais regras que isto, elas ganham uma tela própria. */
const MAX_INLINE = 4;
let groups = 0;

export const hasRulesScreen = (game: AnyGame) => game.settings.length > MAX_INLINE;

/** As regras principais e as que foram mudadas, em uma linha. */
export function describeRules({ game: id, settings }: GameChoice): string {
  const text = findGame(id)!
    .settings.filter((setting, i) => i < MAIN_RULES || settings[setting.id] !== setting.default)
    .map((setting) => {
      const value = settings[setting.id]!;
      return 'choices' in setting
        ? setting.choices.find((choice) => choice.value === value)!.label
        : `${setting.label}: ${value}`;
    })
    .join(', ');
  return text.charAt(0) + text.slice(1).toLowerCase();
}

/** Opções lado a lado, uma só escolhida. */
function segments(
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

export function seatsField(choice: GameChoice, onChange: () => void): HTMLElement[] {
  const { seatOptions, partners } = findGame(choice.game)!;
  if (seatOptions.length < 2) return [];
  const options = seatOptions.map((value) => ({
    value,
    label: !partners ? String(value) : value === 4 ? '4 em duplas' : `${value} jogadores`,
  }));
  return [
    segments(partners ? 'Quem joga' : 'Jogadores', options, choice.seats, (seats) => {
      choice.seats = seats;
      onChange();
    }),
  ];
}

/** Um campo por regra. Cada mudança já fica em `choice`. */
export function ruleFields(choice: GameChoice, onChange: () => void): HTMLElement[] {
  const { settings } = findGame(choice.game)!;
  const set = (id: string, value: number) => {
    choice.settings = { ...choice.settings, [id]: value };
    onChange();
  };
  const field = (setting: GameSetting) => {
    const value = choice.settings[setting.id]!;
    const pick = (next: number) => set(setting.id, next);
    if (!('choices' in setting)) return stepper(setting, value, pick);
    return setting.toggle
      ? toggle(setting.toggle, value === 1, (on) => pick(Number(on)))
      : segments(setting.label, setting.choices, value, pick);
  };
  // As chaves ficam juntas, depois das outras.
  const isToggle = (setting: GameSetting) => 'choices' in setting && setting.toggle !== undefined;
  const switches = settings.filter(isToggle).map(field);
  return [
    ...settings.filter((setting) => !isToggle(setting)).map(field),
    ...(switches.length > 0 ? [h('div', { className: 'switches' }, ...switches)] : []),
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
