import type { BuracoView, Team, TeamResult } from '../games/buraco/rules';
import { h } from './dom';

/** Com o sinal de menos de verdade, da largura de um algarismo. */
export const points = (value: number) => String(value).replace('-', '−');

/** Os pontos da rodada, parte por parte, e o total de cada dupla. */
export function resultTable(
  { round, score }: BuracoView, teams: readonly TeamResult[], teamName: (team: Team) => string,
): HTMLElement {
  const row = (label: string, values: readonly number[]) =>
    h('tr', {}, h('th', { scope: 'row' }, label), ...values.map((value) => h('td', {}, points(value))));
  const part = (label: string, key: keyof TeamResult) => row(label, teams.map((team) => team[key]));
  const rounding = teams.map(({ total, cards, canastas, goingOut, hand, falls }) =>
    total - (cards + canastas + goingOut + hand + falls),
  );
  return h(
    'table',
    {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Pontos'), ...score.map((_, team) => h('th', {}, teamName(team))))),
    h(
      'tbody',
      {},
      part('Cartas na mesa', 'cards'),
      part('Canastras', 'canastas'),
      part('Batida', 'goingOut'),
      part('Cartas na mão', 'hand'),
      part('Quedas', 'falls'),
      ...(rounding.some((value) => value !== 0) ? [row('Arredondamento', rounding)] : []),
      part(`Rodada ${round}`, 'total'),
      row('Total', score),
    ),
  );
}
