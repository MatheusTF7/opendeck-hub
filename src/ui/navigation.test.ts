import { afterEach, expect, test, vi } from 'vitest';
import { Navigation } from './navigation';

afterEach(() => vi.unstubAllGlobals());

test('Voltar fecha o menu sem acionar a saída no Android ou no navegador', () => {
  const events = new EventTarget();
  const forward = vi.fn();
  vi.stubGlobal('window', events);
  vi.stubGlobal('history', { state: { screen: { at: 'playing' }, depth: 1 }, forward });
  let open = true;
  const menu = { close: () => { open = false; } };
  const root = {
    querySelector: (selector: string) => selector === 'dialog.menu[open]' && open ? menu : null,
  } as unknown as HTMLElement;
  const draw = vi.fn();
  const leave = vi.fn(() => true);
  const navigation = new Navigation(root, draw);
  navigation.play(leave);

  expect(events.dispatchEvent(new Event('opendeck:back', { cancelable: true }))).toBe(false);
  expect(open).toBe(false);
  expect(events.dispatchEvent(new Event('opendeck:back', { cancelable: true }))).toBe(true);

  open = true;
  const back = Object.assign(new Event('popstate'), { state: { screen: { at: 'home' }, depth: 0 } });
  events.dispatchEvent(back);
  expect(open).toBe(false);
  expect(forward).toHaveBeenCalledOnce();
  expect(leave).not.toHaveBeenCalled();
  expect(draw).not.toHaveBeenCalled();
});
