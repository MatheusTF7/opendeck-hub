import { drawsSeats, drawsStarter } from '../core/draw';
import { neighbor, type Direction, type Seat } from '../core/table';
import { findGame } from '../games';
import { inPairs, type GameChoice } from './choices';
import { h } from './dom';

const SHOW_MS = 7_000;

/** O que toda visão de jogo diz sobre quem dá as cartas. */
interface DealtView {
  dealer: Seat;
  direction: Direction;
}

/** Quem começa a primeira rodada. */
const starterOf = (view: unknown, seats: number): Seat => {
  const { dealer, direction } = view as DealtView;
  return neighbor(dealer, seats, direction);
};

/** O resultado dos sorteios, em uma frase; null se nada foi sorteado. */
export function describeDraw(
  { game, settings, seats }: GameChoice,
  names: readonly string[],
  starter: Seat,
): string | null {
  const drawn = drawsSeats(settings, seats);
  if (!drawn && !drawsStarter(settings)) return null;
  const starts = `${names[starter]} começa.`;
  if (!drawn) return `Sorteio: ${starts}`;
  const [a, b, c, d] = names;
  const table = inPairs(findGame(game)!, seats) ? `${a} e ${c} contra ${b} e ${d}` : names.join(', ');
  return `Sorteio: ${table}. ${starts}`;
}

/** Conta o resultado por cima da mesa que acabou de abrir em `root`, e some sozinho. */
export function showDraw(root: HTMLElement, choice: GameChoice, names: readonly string[], view: unknown): void {
  const text = describeDraw(choice, names, starterOf(view, choice.seats));
  if (!text) return;
  const notice: HTMLButtonElement = h('button', { className: 'banner draw', type: 'button', onclick: () => notice.remove() });
  notice.append(h('span', { role: 'status' }, text));
  root.append(notice);
  setTimeout(() => notice.remove(), SHOW_MS);
}
