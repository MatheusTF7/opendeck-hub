import type { AnyGame } from '../core/match';
import { findGame, games } from '../games';
import { h } from './dom';

export interface GameChoice {
  game: string;
  seats: number;
}

export const firstChoice = (): GameChoice => choose(games[0]!, 0);

/** Mantém o número de jogadores ao trocar de jogo, se o outro também aceitar. */
function choose(game: AnyGame, seats: number): GameChoice {
  return { game: game.id, seats: game.seatOptions.includes(seats) ? seats : game.seatOptions.at(-1)! };
}

export function describePlayers({ seatOptions, partners }: AnyGame): string {
  const [min, max] = [seatOptions[0]!, seatOptions.at(-1)!];
  return `${min === max ? min : `${min} a ${max}`} jogadores${partners ? ', em duplas' : ''}`;
}

let pickers = 0;

/** Escolha do jogo e, se ele permitir mais de um tamanho de mesa, de quantos jogam. */
export function gamePicker(choice: GameChoice, onChange: (choice: GameChoice) => void): HTMLElement[] {
  const group = `picker${pickers++}`;
  const option = (name: string, checked: boolean, pick: () => void, ...text: (Node | string)[]) =>
    h(
      'label',
      { className: 'option' },
      h('input', { type: 'radio', name: `${group}-${name}`, checked, onchange: pick }),
      ...text,
    );

  const list = h(
    'fieldset',
    { className: 'options' },
    h('legend', {}, 'Jogo'),
    ...games.map((game) =>
      option('game', game.id === choice.game, () => onChange(choose(game, choice.seats)),
        h('b', {}, game.name),
        h('small', {}, describePlayers(game)),
      ),
    ),
  );
  const { seatOptions } = findGame(choice.game)!;
  if (seatOptions.length === 1) return [list];
  return [
    list,
    h(
      'fieldset',
      { className: 'options sizes' },
      h('legend', {}, 'Jogadores'),
      ...seatOptions.map((seats) =>
        option('seats', seats === choice.seats, () => onChange({ ...choice, seats }), h('b', {}, String(seats))),
      ),
    ),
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
