import { isJoker, rankOf, suitOf, type Card } from '../core/cards';
import { layMeld, type LaidMeld } from '../core/laidMelds';
import { facesOf, meldOrder, openings } from '../games/buraco/meldInfo';
import {
  canastaBonus,
  defaultConfig,
  isCanasta,
  meldPoints,
  meldRules,
  teamOf,
  type BuracoView,
  type Team,
} from '../games/buraco/rules';
import { h } from './dom';
import { cardName, cardText, createFront, SUIT_NAME, SUIT_SYMBOL } from './scene';

/** O que a mesa mostra agora. */
export interface Inspected {
  view: BuracoView;
  /** A mão de quem olha; vazia enquanto está escondida. */
  hand: readonly Card[];
  teamName(team: Team): string;
  /** Um aviso para quem está distraído olhando a mesa. */
  notice: string;
  lift(team: Team, meld: number): { label: string; run(): void } | null;
}

type Subject = { team: Team; meld: number } | 'pile';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Nome curto de um jogo: "4–10♥" ou "K K K". */
function shortName(meld: LaidMeld): string {
  const faces = facesOf(meld);
  if (!faces) return `Trinca de ${rankOf(meld.cards[0]!)}`;
  return `${rankOf(faces[0]!)}–${rankOf(faces.at(-1)!)}${SUIT_SYMBOL[suitOf(faces[0]!)]}`;
}

export function meldName(meld: LaidMeld): string {
  const faces = facesOf(meld);
  if (!faces) return `Trinca de ${rankOf(meld.cards[0]!)}`;
  return `${rankOf(faces[0]!)} a ${rankOf(faces.at(-1)!)} de ${SUIT_NAME[suitOf(faces[0]!)]}`;
}

/** Abre um jogo da mesa, ou o lixo, para ver carta por carta. */
export class BuracoInspector {
  readonly dialog = h('dialog', { className: 'inspect', ariaLabel: 'Jogos da mesa' });
  private subject: Subject | null = null;

  constructor(private readonly look: () => Inspected) {
    this.dialog.addEventListener('close', () => (this.subject = null));
    this.dialog.addEventListener('click', (event) => {
      if (event.target === this.dialog) this.dialog.close();
    });
  }

  open(subject: Subject): void {
    this.subject = subject;
    this.draw();
    if (!this.dialog.open) this.dialog.showModal();
    this.dialog.querySelector('.inspect-body')!.scrollTop = 0;
  }

  close(): void {
    this.dialog.close();
  }

  /** A mesa mudou: o que está aberto acompanha, ou fecha se deixou de existir. */
  refresh(): void {
    if (this.dialog.open && this.subject) this.draw();
  }

  private draw(): void {
    const { subject } = this;
    const table = this.look();
    if (subject === null) return;
    const meld = subject === 'pile' ? null : table.view.melds[subject.team]?.[subject.meld];
    if (meld === undefined) return this.close();
    const lift = subject === 'pile' ? null : table.lift(subject.team, subject.meld);
    const [title, about, body] =
      subject === 'pile' || meld === null
        ? ['Pilha de descarte', this.pileAbout(table.view), this.pile(table.view)]
        : [meldName(meld), `Jogo de ${table.teamName(subject.team)}`, this.meld(meld, subject.team, table)];
    // Redesenhar não pode mover a lista nem tirar o foco de quem está navegando por ela.
    const scrolled = this.dialog.querySelector('.inspect-body')?.scrollTop ?? 0;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.go;
    this.dialog.replaceChildren(
      h(
        'header',
        {},
        h('div', {}, h('h2', {}, title), h('p', {}, about)),
        h('button', { className: 'secondary', type: 'button', onclick: () => this.close() }, 'Fechar'),
      ),
      ...(table.notice ? [h('p', { className: 'inspect-notice', role: 'status' }, table.notice)] : []),
      h('div', { className: 'inspect-body' },
        ...(lift ? [h('button', { className: 'secondary', type: 'button', onclick: lift.run }, lift.label)] : []),
        ...body, this.index(table)),
    );
    this.dialog.querySelector('.inspect-body')!.scrollTop = scrolled;
    if (focused) this.dialog.querySelector<HTMLElement>(`[data-go="${focused}"]`)?.focus();
  }

  private pileAbout({ pile, pileCount }: BuracoView): string {
    const count = plural(pileCount, 'carta', 'cartas');
    return pile.length < pileCount ? `${count} na pilha. Só as cartas do topo estão visíveis.` : `${count} na pilha, da base ao topo.`;
  }

  private pile({ pile }: BuracoView): HTMLElement[] {
    if (pile.length === 0) return [h('p', {}, 'A pilha de descarte está vazia.')];
    return [h('div', { className: 'faces' }, ...pile.map((card) => this.face(card)))];
  }

  private meld(meld: LaidMeld, team: Team, { view, hand }: Inspected): HTMLElement[] {
    const { cards, wilds } = meld;
    const faces = facesOf(meld);
    const bonus = canastaBonus(meld, { canastaSize: view.canastaSize, bonus: defaultConfig.bonus });
    const open = openings(meld, view);
    const rules = meldRules(view);
    const mine = hand.filter((card) => layMeld([...cards, card], rules));
    const own = team === teamOf(view.seat, view.handCounts.length);
    const fact = (label: string, value: string) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
    return [
      h(
        'div',
        { className: 'faces' },
        ...cards.map((card, i) =>
          this.face(card, !wilds.includes(i) ? null : faces ? `no lugar do ${cardText(faces[i]!)}` : 'curinga'),
        ),
      ),
      h(
        'dl',
        { className: 'rules-list' },
        fact('Canastra', this.canasta(meld, view, bonus)),
        fact('Pontos na mesa', bonus ? `${meldPoints([meld]) + bonus} (${meldPoints([meld])} das cartas)` : String(meldPoints([meld]))),
        fact('Ainda entram', this.openText(open)),
        ...(hand.length > 0
          ? [fact(own ? 'Da sua mão' : 'Da sua mão, serve a eles', mine.length > 0 ? mine.map(cardText).join(', ') : 'nenhuma carta')]
          : []),
      ),
    ];
  }

  private canasta(meld: LaidMeld, view: BuracoView, bonus: number): string {
    if (isCanasta(meld, view)) return `${meld.wilds.length === 0 ? 'Limpa' : 'Suja'}, vale ${bonus}`;
    if (meld.wilds.length > 1) return `Não vale: tem ${meld.wilds.length} curingas`;
    const missing = view.canastaSize - meld.cards.length;
    return `${missing === 1 ? 'Falta' : 'Faltam'} ${plural(missing, 'carta', 'cartas')}`;
  }

  private openText({ cards, wild }: ReturnType<typeof openings>): string {
    const text = cards.map(({ card, gone }) =>
      gone === 0 ? cardText(card) : `${cardText(card)} (${gone >= 2 ? 'as 2 já saíram' : '1 já saiu'})`,
    );
    return [...text, ...(wild ? ['curinga'] : [])].join(', ') || 'nada mais';
  }

  private face(card: Card, note: string | null = null): HTMLElement {
    const picture = h('span', { className: 'face', role: 'img', ariaLabel: cardName(card) }, createFront(card));
    if (note === null) return h('figure', {}, picture);
    return h('figure', { className: isJoker(card) ? '' : 'wild' }, picture, h('figcaption', {}, note));
  }

  /** Todos os jogos da mesa, por dono, para ir de um ao outro sem fechar. */
  private index({ view, teamName }: Inspected): HTMLElement {
    const go = (subject: Subject, label: string, count: number, className = '') => {
      const { subject: current } = this;
      const here =
        subject === 'pile' || current === 'pile' || current === null
          ? subject === current
          : subject.team === current.team && subject.meld === current.meld;
      const button = h(
        'button',
        { type: 'button', className, onclick: () => this.open(subject) },
        label,
        h('small', {}, String(count)),
      );
      button.ariaCurrent = String(here);
      button.dataset.go = subject === 'pile' ? 'pile' : `${subject.team}-${subject.meld}`;
      return button;
    };
    const own = teamOf(view.seat, view.handCounts.length);
    const teams = view.melds.map((_, team) => team).sort((a, b) => Number(b === own) - Number(a === own));
    return h(
      'nav',
      { ariaLabel: 'Todos os jogos da mesa' },
      ...teams.map((team) => {
        const melds = view.melds[team]!;
        return h(
          'section',
          { className: `team-${team}` },
          h('h3', {}, teamName(team)),
          ...(melds.length === 0 ? [h('p', {}, 'Nenhum jogo na mesa')] : []),
          ...meldOrder(melds).map((meld) =>
            go({ team, meld }, shortName(melds[meld]!), melds[meld]!.cards.length, isCanasta(melds[meld]!, view) ? 'canasta' : ''),
          ),
        );
      }),
      h('section', {}, h('h3', {}, 'Pilhas da mesa'), go('pile', 'Pilha de descarte', view.pileCount)),
    );
  }
}
