import type { Card } from '../core/cards';
import type { Seat } from '../core/table';
import type { BatidinhaEvent } from './batidinha/rules';
import type { BuracoEvent } from './buraco/rules';
import type { TresseteEvent } from './tressete/rules';

/** Uma jogada contada em texto. Só diz o que toda a mesa viu: o aparelho pode passar de mão em mão. */
export interface PlayNote {
  text: string;
  cards?: readonly { card: Card; by?: string }[];
  /** Começo ou fim de uma rodada. */
  mark?: true;
}

type NameOf = (seat: Seat) => string;
const faces = (cards: readonly Card[]) => cards.map((card) => ({ card }));

/** As cartas aparecem por vaza, e não uma a uma. */
export function tresseteNote(event: TresseteEvent, name: NameOf): PlayNote | null {
  switch (event.type) {
    case 'trickWon':
      return { text: `${name(event.seat)} levou a vaza`, cards: event.cards.map(({ seat, card }) => ({ card, by: name(seat) })) };
    case 'handEnded':
      return { text: `Fim da mão: ${event.result.points.join(' a ')}. Placar: ${event.score.join(' a ')}`, mark: true };
    default:
      return null;
  }
}

export function batidinhaNote(event: BatidinhaEvent, name: NameOf): PlayNote | null {
  switch (event.type) {
    case 'roundStarted':
      return { text: `Nova rodada. ${name(event.dealer)} deu as cartas`, mark: true };
    case 'stockRefilled':
      return { text: 'Os descartes voltaram para a pilha de compra' };
    case 'drew':
      // O que veio do lixo, todos viram; o que veio do monte, só quem comprou.
      return event.from === 'discard'
        ? { text: `${name(event.seat)} pegou o descarte`, ...(event.card && { cards: faces([event.card]) }) }
        : { text: `${name(event.seat)} comprou uma carta` };
    case 'discarded':
      return { text: `${name(event.seat)} descartou`, cards: faces([event.card]) };
    case 'ready':
      return { text: `${name(event.seat)} está na boa` };
    case 'knocked':
      return {
        text: `${name(event.result.winner)} bateu${event.result.cutIn ? ' com o descarte de outro' : ''}`,
        cards: faces(event.result.melds.flat()),
        mark: true,
      };
    default:
      return null;
  }
}

export function buracoNote(event: BuracoEvent, name: NameOf): PlayNote | null {
  switch (event.type) {
    case 'roundStarted':
      return { text: `Nova rodada. ${name(event.dealer)} deu as cartas`, mark: true };
    case 'drew':
      return { text: `${name(event.seat)} ${event.replaced ? 'trocou a primeira carta' : 'comprou uma carta'}` };
    case 'keptDraw':
      return { text: `${name(event.seat)} ficou com a primeira carta` };
    case 'tookPile':
      return { text: `${name(event.seat)} pegou ${event.cards.length === 1 ? 'o descarte' : `os ${event.cards.length} descartes`}`, cards: faces(event.cards) };
    case 'melded':
      return { text: `${name(event.seat)} baixou${event.canasta ? ' e fechou uma canastra' : ''}`, cards: faces(event.cards) };
    case 'opened':
      return { text: `${name(event.seat)} saiu do emburricado com ${event.points} pontos` };
    case 'pickedUp':
      return { text: `${name(event.seat)} ${event.failed ? 'não saiu e levantou as cartas' : 'levantou as cartas'}` };
    case 'asked':
      return { text: `${name(event.seat)} perguntou se pode bater` };
    case 'answered':
      return { text: `${name(event.seat)} respondeu que ${event.yes ? 'sim' : 'não'}` };
    case 'discarded':
      return { text: `${name(event.seat)} descartou`, cards: faces([event.card]) };
    case 'fino':
      return { text: `${name(event.seat)} ficou de fino` };
    case 'tookMorto':
      return { text: `${name(event.seat)} pegou o morto` };
    case 'mortoToStock':
      return { text: 'Uma mão de reserva virou pilha de compra' };
    case 'roundEnded': {
      const { winner, teams } = event.result;
      return {
        text: `${winner === null ? 'As cartas acabaram' : `${name(winner)} bateu`}. Pontos da rodada: ${teams.map(({ total }) => total).join(' a ')}`,
        mark: true,
      };
    }
    default:
      return null;
  }
}
