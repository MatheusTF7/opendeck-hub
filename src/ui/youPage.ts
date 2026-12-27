import { savedName, saveName } from '../net/client';
import { cardSizeFields, deckFields } from './deckPicker';
import { h } from './dom';
import type { Page } from './navigation';
import { action, screen } from './shell';

/** O que é de cada um: o nome na mesa, as cartas e o verso. */
export function youPage(onBack: () => void): Page {
  const name = h('input', {
    type: 'text', name: 'name', maxLength: 12, autocomplete: 'off', placeholder: 'Como chamar você', value: savedName(),
  });
  name.oninput = () => saveName(name.value.trim());
  const sizes = cardSizeFields();
  return {
    element: screen(
      'you',
      'Você',
      onBack,
      h('label', { className: 'big-field' }, 'Seu nome na mesa', name),
      sizes.element,
      ...deckFields(['QH'], sizes.refreshArt),
      h('footer', {}, action('Pronto', onBack)),
    ),
  };
}
