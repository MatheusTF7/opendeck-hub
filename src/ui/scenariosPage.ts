import type { AnyMatch } from '../core/match';
import { buraco } from '../games/buraco/rules';
import { buracoScenarios } from '../games/buraco/scenarios';
import { h } from './dom';
import type { Page } from './navigation';
import { linkCard, screen } from './shell';

export function scenariosPage(onBack: () => void, onStart: (match: AnyMatch) => void): Page {
  return {
    element: screen(
      'scenarios',
      'Cenários de jogo',
      onBack,
      h(
        'section',
        { className: 'scenario-list' },
        h('h2', {}, buraco.name),
        ...buracoScenarios.map(({ title, about, create }) => linkCard(title, about, () => onStart(create()))),
      ),
    ),
  };
}
