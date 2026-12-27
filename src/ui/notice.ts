import { h } from './dom';

const SHOW_MS = 8_000;

/** Aviso temporário, ou uma ação que fica disponível até a pessoa usá-la. */
export function notice(className: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const status = h('span', { role: 'status' });
  const button = h('button', { type: 'button' });
  const element = h('div', { className: `notice ${className}`, hidden: true }, status, button);

  function dismiss(): void {
    clearTimeout(timer);
    element.hidden = true;
    status.textContent = '';
    button.onclick = null;
  }

  function show(text: string, action?: { label: string; run: () => void }): void {
    clearTimeout(timer);
    element.hidden = false;
    status.textContent = text;
    button.textContent = action?.label ?? 'Fechar';
    button.onclick = () => {
      dismiss();
      action?.run();
    };
    if (!action) timer = setTimeout(dismiss, SHOW_MS);
  }

  return { element, show, dismiss };
}
