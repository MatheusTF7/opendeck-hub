import { games } from '../games';
import { h } from './dom';
import type { Page } from './navigation';
import { clearRecords, loadRecords, standings, type MatchRecord } from './records';
import { action, confirmLoss, screen } from './shell';

const RECENT = 20;
const date = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const listed = new Intl.ListFormat('pt-BR');
const nameOf = (id: string) => games.find((game) => game.id === id)?.name ?? id;

const recent = ({ game, at, names, winners, score }: MatchRecord) =>
  h('li', {},
    h('b', {}, `${nameOf(game)}: ${listed.format(winners.map((seat) => names[seat] ?? ''))} ${winners.length > 1 ? 'venceram' : 'venceu'}`),
    h('small', {}, `${date.format(at)} · ${names.join(', ')} · ${score}`),
  );

/** Vitórias de cada um e as últimas partidas. Só deste aparelho. */
export function historyPage(onBack: () => void): Page {
  const content = h('div', { className: 'history-list' });
  const erase = action('Apagar histórico', async () => {
    if (!(await confirmLoss('Apagar o histórico?', 'As partidas e as vitórias guardadas neste aparelho serão apagadas.', 'Apagar'))) return;
    clearRecords();
    draw();
  }, 'plain');
  function draw(): void {
    const records = loadRecords();
    erase.hidden = records.length === 0;
    if (records.length === 0) {
      content.replaceChildren(h('p', { className: 'about' }, 'As partidas terminadas neste aparelho aparecem aqui.'));
      return;
    }
    content.replaceChildren(
      ...games.flatMap(({ id, name }) => {
        const rows = standings(records, id);
        if (rows.length === 0) return [];
        return [h('table', {},
          h('caption', {}, name),
          h('thead', {}, h('tr', {}, ...['Jogador', 'Partidas', 'Vitórias'].map((title) => h('th', { scope: 'col' }, title)))),
          h('tbody', {}, ...rows.map(({ name: player, played, won }) =>
            h('tr', {}, h('th', { scope: 'row' }, player), h('td', {}, String(played)), h('td', {}, String(won))))),
        )];
      }),
      h('h2', {}, 'Últimas partidas'),
      h('ol', {}, ...records.slice(0, RECENT).map(recent)),
    );
  }
  draw();
  return { element: screen('history', 'Histórico', onBack, content, h('footer', {}, erase)) };
}
