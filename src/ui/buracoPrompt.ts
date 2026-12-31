import type { Card } from '../core/cards';
import type { Seat } from '../core/table';
import { partnerOf, teamOf, type BuracoAction, type BuracoView } from '../games/buraco/rules';
import { cardText } from './scene';

/** O que a vez de agora permite, para dizer o que fazer e com que botões. */
export interface PromptState {
  view: BuracoView;
  picked: readonly Card[];
  /** Uma batida separada está escolhida para encaixar. */
  separated: boolean;
  /** As cartas escolhidas formam um jogo novo. */
  forms: boolean;
  /** As cartas escolhidas encaixam em algum jogo da dupla. */
  accepted: boolean;
  /** Uma carta recém-obtida encaixa em algum jogo da dupla. */
  suggested: boolean;
  /** Os jogos que servem estão marcados na mesa. */
  marked: boolean;
  /** Pontos na mesa na tentativa de sair do emburricado; null se não há uma em andamento. */
  attempt: number | null;
  canLift: boolean;
  /** Só tem uma carta. */
  fino: boolean;
  name(seat: Seat): string;
}

export interface PromptButton {
  label: string;
  /** `layDown` baixa as cartas escolhidas como um jogo novo. */
  action: BuracoAction | 'layDown';
  secondary?: boolean;
}

export interface Prompt {
  text: string;
  buttons: PromptButton[];
}

/** O texto e os botões de jogada, com a mão à vista e a rodada em jogo. */
export function promptFor(state: PromptState): Prompt {
  const { view, name } = state;
  const { phase, turn, seat, asked } = view;
  if (asked === 'waiting') return question(state);
  if (seat !== turn) {
    const doing = phase === 'draw' ? 'comprar' : phase === 'chooseDraw' ? 'decidir se fica com a carta' : 'jogar';
    return { text: `Esperando ${name(turn)} ${doing}`, buttons: [] };
  }
  if (phase === 'chooseDraw') return openingDraw(view);
  return phase === 'draw' ? draw(state) : play(state);
}

function question({ view: { turn, seat }, name }: PromptState): Prompt {
  const partner = partnerOf(turn);
  if (seat === partner) {
    return {
      text: `${name(turn)} pergunta: posso bater?`,
      buttons: [
        { label: 'Sim', action: { type: 'answer', yes: true } },
        { label: 'Não', action: { type: 'answer', yes: false }, secondary: true },
      ],
    };
  }
  return {
    text: seat === turn
      ? `Esperando ${name(partner)} responder se você pode bater`
      : `${name(turn)} perguntou a ${name(partner)} se pode bater`,
    buttons: [],
  };
}

function openingDraw({ openingDraw: card }: BuracoView): Prompt {
  return {
    text: card ? `Ficar com ${cardText(card)}?` : 'Ficar com a primeira carta?',
    buttons: [
      { label: 'Ficar', action: { type: 'keepDraw' } },
      { label: 'Puxar outra', action: { type: 'redraw' }, secondary: true },
    ],
  };
}

function draw({ view, fino, forms, accepted, marked }: PromptState): Prompt {
  const { canTakePile, closedPile, pile } = view;
  const you = fino ? 'Você tem uma carta' : 'Sua vez';
  const buttons: PromptButton[] = [{ label: 'Comprar', action: { type: 'draw' } }];
  if (!canTakePile) return { text: `${you}: compre uma carta`, buttons };
  if (!closedPile) {
    buttons.push({ label: 'Descarte', action: { type: 'take' } });
    return { text: `${you}: compre ou pegue os descartes`, buttons };
  }
  const top = cardText(pile.at(-1)!);
  if (forms) {
    buttons.push({ label: 'Pegar descartes', action: 'layDown' });
    return { text: `Baixar um jogo com ${top} e pegar os descartes?`, buttons };
  }
  return {
    text: accepted
      ? `Compre ou use ${top} em ${marked ? 'um jogo marcado' : 'um jogo compatível'} para pegar os descartes`
      : `Compre ou selecione cartas para usar com ${top}`,
    buttons,
  };
}

function play(state: PromptState): Prompt {
  const { picked, forms, attempt, canLift } = state;
  const [only] = picked;
  const buttons: PromptButton[] = [];
  if (forms) buttons.push({ label: 'Baixar jogo', action: 'layDown' });
  if (canLift) buttons.push({ label: 'Levantar tudo', action: { type: 'pickUp' }, secondary: true });
  if (only && picked.length === 1) {
    const action: BuracoAction = { type: 'discard', card: only };
    buttons.push(attempt === null
      ? { label: 'Descartar', action }
      : { label: 'Encerrar sem sair', action, secondary: true });
  }
  return { text: playText(state), buttons };
}

function playText({ view, picked, separated, forms, accepted, suggested, attempt }: PromptState): string {
  const { buried, opening, nextOpening, asked, seat } = view;
  const team = teamOf(seat);
  const [only] = picked;
  if (separated) {
    return accepted ? 'Toque no jogo marcado para encaixar a batida' : 'A batida selecionada não encaixa nos seus jogos';
  }
  if (!only) {
    if (attempt !== null) return `Saída: ${attempt} de ${opening[team]} pontos. Baixe mais ou levante as cartas`;
    if (buried[team]) return `Emburricado: baixe ${opening[team]} pontos em jogos, ou descarte`;
    if (asked === 'no') return 'Sem bater nesta vez: baixe jogos ou descarte';
    return suggested
      ? 'Selecione uma carta pontilhada para ver seu encaixe'
      : 'Selecione cartas para baixar ou arraste uma para descartar';
  }
  if (accepted) return 'Arraste as cartas para um jogo compatível ou toque nele';
  if (forms) return 'Arraste as cartas para a sua área ou use Baixar jogo';
  if (picked.length > 1) return 'Ainda não formam um jogo';
  return attempt === null
    ? `Descartar ${cardText(only)}?`
    : `Se descartar ${cardText(only)} sem sair, a saída sobe para ${nextOpening}`;
}
