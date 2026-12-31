import type { AnyMatch } from '../core/match';
import { savedName } from '../net/client';
import { findGame } from '../games';
import { backUrl } from './cardArt';
import { describePlayers } from './choices';
import { covers, fan, type Cover } from './covers';
import { h } from './dom';
import { installCard } from './install';
import type { Page } from './navigation';
import { action, linkCard } from './shell';
import { tableOf } from './tables';

interface HomeOptions {
  /** Partidas em andamento neste aparelho. */
  unfinished: { match: AnyMatch; where: string; onResume: () => void }[];
  /** Só o site publicado se instala. */
  canInstall: boolean;
  onGame(gameId: string): void;
  onScenarios(): void;
  onHistory(): void;
  onYou(): void;
  /** Sem isto, este aparelho só pode criar salas. */
  onJoin?: () => void;
}

export function homePage({ unfinished, canInstall, onGame, onScenarios, onHistory, onYou, onJoin }: HomeOptions): Page {
  const poster = ([id, cover]: [string, Cover]) => {
    const game = findGame(id)!;
    const element = h(
      'button',
      { className: 'poster', type: 'button', onclick: () => onGame(id) },
      h('span', { className: 'poster-text' }, h('b', {}, game.name), h('small', {}, describePlayers(game))),
      fan(cover),
    );
    element.style.setProperty('--cover', cover.color);
    return element;
  };
  const you = h(
    'button',
    { className: 'you-button', type: 'button', onclick: onYou },
    savedName() || 'Você',
    h('img', { src: backUrl(), alt: '' }),
  );
  you.ariaLabel = `Seu nome e suas cartas: ${savedName() || 'escolher'}`;

  const element = h(
    'div',
    { className: 'screen hub' },
    h('header', { className: 'bar' }, h('span', { className: 'brand' }, 'OpenDeck'), you),
    h(
      'div',
      { className: 'resumes' },
      ...unfinished.map(({ match, where, onResume }) =>
        linkCard(
          'Continuar partida',
          `${findGame(match.gameId)!.name}, ${where}. ${tableOf(match.gameId).progress(match.viewFor(0))}`,
          onResume,
        ),
      ),
      ...(canInstall ? [installCard()] : []),
    ),
    h('h1', {}, 'Qual vai ser o jogo?'),
    h('div', { className: 'posters' }, ...Object.entries(covers).map(poster)),
    h('div', { className: 'scenarios-link' },
      linkCard('Cenários de jogo', 'Mesas preparadas para testar regras e visualização', onScenarios),
      linkCard('Histórico', 'Partidas terminadas e vitórias neste aparelho', onHistory),
    ),
    ...(onJoin ? [h('footer', {}, action('Entrar em uma sala', onJoin, 'main', 'scan'))] : []),
  );
  return { element };
}
