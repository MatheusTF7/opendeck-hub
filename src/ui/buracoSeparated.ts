import type { Card } from '../core/cards';
import type { LaidMeld } from '../core/laidMelds';
import type { Seat } from '../core/table';
import { isWild, meldPoints, type BuracoView, type Team } from '../games/buraco/rules';
import { meldName } from './buracoInspector';
import { h } from './dom';
import { cardName, createFront } from './scene';

/** A frente de uma carta fora da mesa: na prévia e nas batidas separadas. */
export function meldFace(card: Card, tag: 'figure' | 'span' = 'figure'): HTMLElement {
  return h(tag, { className: isWild(card) ? 'wild' : '' },
    h('span', { className: 'face', role: 'img', ariaLabel: cardName(card) }, createFront(card)),
  );
}

/** O que as batidas separadas precisam saber da mesa agora. */
interface SeparatedLook {
  view: BuracoView;
  team: Team;
  /** A rodada está em jogo e a mão está à vista. */
  available: boolean;
  /** Nenhuma animação ou resposta pendente. */
  idle: boolean;
  myTurn: boolean;
  /** Pontos já na mesa na tentativa de sair do emburricado. */
  attempt: number | null;
  countPoints: boolean;
}

interface SeparatedMoves {
  layDown(meld: LaidMeld): void;
  /** Uma batida foi escolhida ou solta: as outras escolhas da mesa não valem mais. */
  chosen(): void;
  refresh(): void;
}

/** Jogos que alguém separou da mão antes de baixar. Só existem neste aparelho. */
export class SeparatedMelds {
  readonly element = h('section', { className: 'counted-melds', ariaLabel: 'Batidas separadas', hidden: true });
  /** A batida escolhida para encaixar em um jogo da mesa. */
  selected: LaidMeld | null = null;
  private readonly bySeat = new Map<Seat, LaidMeld[]>();
  private round = 0;

  constructor(private readonly look: () => SeparatedLook, private readonly moves: SeparatedMoves) {}

  get melds(): readonly LaidMeld[] {
    const { available, view } = this.look();
    return available ? this.bySeat.get(view.seat) ?? [] : [];
  }

  /** Esquece o que não está mais na mão e, em outra rodada, tudo. */
  reconcile(roundOver: boolean): void {
    const { round, seat, hand } = this.look().view;
    if (this.round !== round || roundOver) {
      this.round = round;
      this.bySeat.clear();
      this.selected = null;
      return;
    }
    const melds = this.bySeat.get(seat);
    if (melds) this.bySeat.set(seat, melds.filter(({ cards }) => cards.every((card) => hand.includes(card))));
    if (this.selected && !this.melds.includes(this.selected)) this.selected = null;
  }

  add(meld: LaidMeld): void {
    this.bySeat.set(this.look().view.seat, [...this.melds, meld]);
    this.selected = null;
  }

  draw(): void {
    const { melds } = this;
    this.element.hidden = melds.length === 0;
    if (this.element.hidden) {
      this.element.replaceChildren();
      return;
    }
    const { view, team, attempt, myTurn, countPoints } = this.look();
    const showPoints = countPoints && view.buried[team]!;
    const canLayDown = myTurn && view.phase === 'play';
    this.element.replaceChildren(
      ...(showPoints ? [h('span', { className: 'counted-summary' },
        `${meldPoints(melds)} pontos separados${attempt === null ? '' : ` · ${attempt} na mesa`} · ${view.opening[team]} para abrir`,
      )] : []),
      h('div', { className: 'counted-row' }, ...melds.map((meld, index) =>
        this.drawMeld(meld, index, view.seat, showPoints ? meldPoints([meld]) : null, canLayDown))),
    );
  }

  private drawMeld(meld: LaidMeld, index: number, seat: Seat, points: number | null, canLayDown: boolean): HTMLElement {
    const name = meldName(meld);
    const button = (label: string, className: string, ariaLabel: string, onclick: () => void) =>
      h('button', { type: 'button', className, ariaLabel, onclick }, label);
    const lay = button('Baixar', 'primary', `Baixar ${name}`, () => {
      const { view, myTurn } = this.look();
      if (view.seat !== seat || !myTurn || view.phase !== 'play' || !this.melds.includes(meld)) return;
      // O jogo sai da faixa quando a atualização confirma que as cartas foram baixadas.
      this.moves.layDown(meld);
    });
    lay.disabled = !canLayDown;
    const restore = button(
      points === null ? 'Voltar' : `${points} pts · Voltar`,
      'secondary',
      `Devolver ${name} à mão${points === null ? '' : `, ${points} pontos`}`,
      () => {
        const { view, idle, available } = this.look();
        if (!idle || view.seat !== seat || !available) return;
        this.bySeat.set(seat, this.melds.filter((other) => other !== meld));
        if (this.selected === meld) this.selected = null;
        this.moves.refresh();
        this.element.querySelector('button')?.focus();
      },
    );
    const select = h('button', {
      type: 'button', className: 'counted-select',
      ariaLabel: `Selecionar ${name} para encaixar`, ariaPressed: String(this.selected === meld),
      onclick: () => {
        const { view, idle } = this.look();
        if (!idle || view.seat !== seat || !this.melds.includes(meld)) return;
        this.selected = this.selected === meld ? null : meld;
        this.moves.chosen();
        this.moves.refresh();
        this.element.querySelectorAll<HTMLButtonElement>('.counted-select')[index]?.focus();
      },
    }, h('span', { className: 'faces' }, ...meld.cards.map((card) => meldFace(card, 'span'))));
    return h('div', { className: 'counted-group' }, select, h('div', { className: 'counted-actions' }, lay, restore));
  }
}
