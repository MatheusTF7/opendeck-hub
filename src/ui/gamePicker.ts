import { defaultSettings, type AnyGame, type GameSetting, type Settings } from '../core/match';
import { findGame, games } from '../games';
import { h } from './dom';

export interface GameChoice {
  game: string;
  seats: number;
  settings: Settings;
}

export const firstChoice = (): GameChoice => choose(games[0]!, 0);

/** Mantém o número de jogadores ao trocar de jogo, se o outro também aceitar. */
function choose(game: AnyGame, seats: number): GameChoice {
  return {
    game: game.id,
    seats: game.seatOptions.includes(seats) ? seats : game.seatOptions.at(-1)!,
    settings: defaultSettings(game),
  };
}

export function describePlayers({ seatOptions, partners }: AnyGame): string {
  const [min, max] = [seatOptions[0]!, seatOptions.at(-1)!];
  if (partners && min === 2) return '2 jogadores, ou 4 em duplas';
  return `${min === max ? min : `${min} a ${max}`} jogadores${partners ? ', em duplas' : ''}`;
}

/** Uma linha com o jogo e as regras combinadas, para quem só está olhando. */
export function describeChoice({ game: id, settings }: GameChoice): string {
  const game = findGame(id)!;
  const rules = game.settings.map((setting) => {
    const value = settings[setting.id]!;
    return 'choices' in setting
      ? setting.choices.find((choice) => choice.value === value)!.label
      : `${setting.label}: ${value}`;
  });
  return `${game.name}. ${rules.join(', ')}.`;
}

let pickers = 0;
/** Com mais regras que isto, elas ficam recolhidas. */
const MAX_OPEN_RULES = 4;
/** A escolha é redesenhada a cada mudança: guarda se as regras estavam abertas. */
let rulesOpen = false;

/** Escolha do jogo, de quantos jogam (se houver mais de uma opção) e das regras da mesa. */
export function gamePicker(choice: GameChoice, onChange: (choice: GameChoice) => void): HTMLElement[] {
  const group = `picker${pickers++}`;
  const options = (id: string, label: string, className: string, items: HTMLElement[]) =>
    h('fieldset', { className: `options ${className}`, name: id }, h('legend', {}, label), ...items);
  const option = (id: string, checked: boolean, pick: () => void, ...text: Node[]) =>
    h(
      'label',
      { className: 'option' },
      h('input', { type: 'radio', name: `${group}-${id}`, checked, onchange: pick }),
      ...text,
    );
  const set = (id: string, value: number) =>
    onChange({ ...choice, settings: { ...choice.settings, [id]: value } });

  const settingField = (setting: GameSetting) => {
    const { id, label } = setting;
    const value = choice.settings[id]!;
    if ('choices' in setting) {
      return options(
        id,
        label,
        'sizes',
        setting.choices.map((item) =>
          option(id, item.value === value, () => set(id, item.value), h('b', {}, item.label)),
        ),
      );
    }
    const { min, max } = setting;
    const input = h('input', {
      type: 'number', name: id, min: String(min), max: String(max), value: String(value), inputMode: 'numeric',
    });
    input.onchange = () => {
      const typed = Math.round(input.valueAsNumber);
      set(id, Number.isNaN(typed) ? setting.default : Math.min(max, Math.max(min, typed)));
    };
    return h('label', { className: 'row' }, label, input);
  };

  const rules = (settings: readonly GameSetting[]): HTMLElement[] => {
    const fields = settings.map(settingField);
    if (fields.length <= MAX_OPEN_RULES) return fields;
    const box = h('details', { className: 'fold', open: rulesOpen }, h('summary', {}, 'Regras da mesa'), ...fields);
    box.ontoggle = () => (rulesOpen = box.open);
    return [box];
  };

  const { seatOptions, settings } = findGame(choice.game)!;
  return [
    options(
      'game',
      'Jogo',
      '',
      games.map((game) =>
        option('game', game.id === choice.game, () => onChange(choose(game, choice.seats)),
          h('b', {}, game.name),
          h('small', {}, describePlayers(game)),
        ),
      ),
    ),
    ...(seatOptions.length > 1
      ? [
          options(
            'seats',
            'Jogadores',
            'sizes',
            seatOptions.map((seats) =>
              option('seats', seats === choice.seats, () => onChange({ ...choice, seats }), h('b', {}, String(seats))),
            ),
          ),
        ]
      : []),
    ...rules(settings),
  ];
}

/** Agrupa os lugares: por dupla, com parceiros frente a frente, ou todos juntos. */
export function seatGroups(game: AnyGame, seats: number): { title: string; seats: number[] }[] {
  if (game.partners && seats === 4) {
    return [
      { title: 'Dupla 1', seats: [0, 2] },
      { title: 'Dupla 2', seats: [1, 3] },
    ];
  }
  return [{ title: 'Lugares', seats: Array.from({ length: seats }, (_, seat) => seat) }];
}
