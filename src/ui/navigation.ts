/** As telas fora da mesa. `playing` é a sala ou a partida, que cuidam da própria tela. */
export type Screen =
  | { at: 'home' | 'join' | 'you' | 'playing' | 'scenarios' | 'history' }
  | { at: 'game' | 'rules' | 'local' | 'cpu'; game: string };

/** Uma tela pronta para entrar na página. */
export interface Page {
  element: HTMLElement;
  /** Chamado quando a tela sai: desliga a câmera, por exemplo. */
  close?: () => void;
}

/** O que fica guardado em cada passo do histórico do navegador. */
interface Entry {
  screen: Screen;
  /** Quantas telas há antes desta. */
  depth: number;
}

/**
 * Liga as telas ao histórico: o botão de voltar do celular anda pelas telas em vez de sair do
 * jogo. Na sala e na partida, quem decide se dá para voltar é `leave`.
 */
export class Navigation {
  private closePage: () => void = () => {};
  private leave: (() => boolean) | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly draw: (screen: Screen) => Page,
  ) {
    window.addEventListener('popstate', ({ state }) => this.travelled(state as Entry | null));
    window.addEventListener('opendeck:back', (event) => {
      if (this.closeTableMenu()) event.preventDefault();
    });
    // Outro link aberto nesta aba não tem o estado das nossas telas.
    window.addEventListener('hashchange', () => {
      if (history.state === null) location.reload();
    });
  }

  /** Ao abrir a página: retoma a tela em que ela estava, se foi recarregada. */
  start(): void {
    const { screen } = this.entry;
    this.replace(screen.at === 'playing' ? { at: 'home' } : screen);
  }

  go(screen: Screen): void {
    history.pushState({ screen, depth: this.entry.depth + 1 } satisfies Entry, '', cleanUrl());
    this.show(screen, 'forward');
  }

  back(): void {
    if (this.entry.depth > 0) history.back();
    else this.replace({ at: 'home' });
  }

  /** Volta para o início, sem deixar para trás as telas do caminho. */
  home(): void {
    this.leave = null;
    const { depth } = this.entry;
    if (depth > 0) history.go(-depth);
    else this.replace({ at: 'home' });
  }

  /**
   * A sala ou a partida toma a tela. `leave` é chamado quando a pessoa volta: true se ela
   * continua ali; false se já saiu.
   */
  play(leave: () => boolean): void {
    this.closePage();
    this.closePage = () => {};
    this.leave = leave;
    const { screen, depth } = this.entry;
    const playing: Screen = { at: 'playing' };
    if (screen.at === 'playing') return;
    if (location.hash) history.replaceState({ screen: playing, depth } satisfies Entry, '');
    else history.pushState({ screen: playing, depth: depth + 1 } satisfies Entry, '');
  }

  private get entry(): Entry {
    return (history.state as Entry | null) ?? { screen: { at: 'home' }, depth: 0 };
  }

  private replace(screen: Screen): void {
    history.replaceState({ screen, depth: this.entry.depth } satisfies Entry, '', cleanUrl());
    this.show(screen, 'back');
  }

  private travelled(entry: Entry | null): void {
    if (!entry) return;
    const playing = entry.screen.at === 'playing';
    if (this.leave) {
      if (playing) return;
      if (this.closeTableMenu() || this.leave()) return history.forward();
      this.leave = null;
    } else if (playing) {
      // Avançou para uma sala que já foi fechada: o endereço diz se dá para reabrir.
      return location.reload();
    }
    this.show(entry.screen, 'back');
  }

  private closeTableMenu(): boolean {
    const menu = this.root.querySelector<HTMLDialogElement>('dialog.menu[open]');
    if (!menu) return false;
    menu.close();
    return true;
  }

  private show(screen: Screen, direction: 'forward' | 'back'): void {
    this.closePage();
    const { element, close } = this.draw(screen);
    this.closePage = close ?? (() => {});
    element.dataset.from = direction;
    this.root.replaceChildren(element);
    window.scrollTo(0, 0);
    // Leitores de tela anunciam a tela nova.
    const title = element.querySelector('h1');
    if (title) {
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }
  }
}

const cleanUrl = () => location.pathname + location.search;
/** Troca só o endereço; a tela guardada no histórico continua a mesma. */
export const setHash = (hash: string) => history.replaceState(history.state, '', cleanUrl() + hash);
