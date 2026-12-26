/** Cria um elemento. Textos entram como texto puro, nunca como HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
