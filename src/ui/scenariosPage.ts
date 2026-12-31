import type { AnyMatch } from '../core/match';
import { batidinha } from '../games/batidinha/rules';
import { batidinhaScenarios } from '../games/batidinha/scenarios';
import { buraco } from '../games/buraco/rules';
import { buracoScenarios } from '../games/buraco/scenarios';
import { tressete } from '../games/tressete/rules';
import { tresseteScenarios } from '../games/tressete/scenarios';
import { h } from './dom';
import type { Page } from './navigation';
import { linkCard, screen } from './shell';

const groups: { name: string; scenarios: readonly { title: string; about: string; create(): AnyMatch }[] }[] = [
  { name: tressete.name, scenarios: tresseteScenarios },
  { name: batidinha.name, scenarios: batidinhaScenarios },
  { name: buraco.name, scenarios: buracoScenarios },
];

export function scenariosPage(onBack: () => void, onStart: (match: AnyMatch) => void): Page {
  return {
    element: screen(
      'scenarios',
      'Cenários de jogo',
      onBack,
      ...groups.map(({ name, scenarios }) => h(
        'section',
        { className: 'scenario-list' },
        h('h2', {}, name),
        ...scenarios.map(({ title, about, create }) => linkCard(title, about, () => onStart(create()))),
      )),
    ),
  };
}
