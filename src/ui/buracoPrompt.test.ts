import { describe, expect, it, vi } from 'vitest';
import type { BuracoView } from '../games/buraco/rules';
import type { PromptState } from './buracoPrompt';

// As cartas, de onde vêm os nomes, perguntam ao navegador se ele reduz animações.
vi.stubGlobal('matchMedia', () => ({ matches: false }));
const { promptFor } = await import('./buracoPrompt');

const names = ['Ana', 'Bruno', 'Carla', 'Davi'];

function prompt(view: Partial<BuracoView>, state: Partial<PromptState> = {}) {
  const { text, buttons } = promptFor({
    view: {
      phase: 'play', turn: 0, seat: 0, asked: null, buried: [false, false], opening: [75, 75], nextOpening: 90,
      canTakePile: false, closedPile: true, pile: ['7H'], openingDraw: null, ...view,
    } as BuracoView,
    picked: [], separated: false, forms: false, accepted: false, suggested: false, marked: true,
    attempt: null, canLift: false, fino: false, name: (seat) => names[seat]!, ...state,
  });
  return { text, labels: buttons.map(({ label }) => label), actions: buttons.map(({ action }) => action) };
}

describe('textos e botões da vez no buraco', () => {
  it('só o parceiro responde se pode bater', () => {
    expect(prompt({ asked: 'waiting', seat: 2 })).toEqual({
      text: 'Ana pergunta: posso bater?',
      labels: ['Sim', 'Não'],
      actions: [{ type: 'answer', yes: true }, { type: 'answer', yes: false }],
    });
    expect(prompt({ asked: 'waiting' })).toMatchObject({ text: 'Esperando Carla responder se você pode bater', labels: [] });
    expect(prompt({ asked: 'waiting', seat: 1 })).toMatchObject({ text: 'Ana perguntou a Carla se pode bater', labels: [] });
  });

  it('quem espera não tem jogadas', () => {
    expect(prompt({ turn: 1, phase: 'draw' })).toMatchObject({ text: 'Esperando Bruno comprar', labels: [] });
    expect(prompt({ turn: 1 }, { picked: ['7H'] })).toMatchObject({ text: 'Esperando Bruno jogar', labels: [] });
  });

  it('decide a primeira carta', () => {
    expect(prompt({ phase: 'chooseDraw', openingDraw: '7H' }).actions).toEqual([{ type: 'keepDraw' }, { type: 'redraw' }]);
  });

  it('pega o descarte fechado só com um jogo', () => {
    expect(prompt({ phase: 'draw' }).labels).toEqual(['Comprar']);
    expect(prompt({ phase: 'draw', canTakePile: true }).labels).toEqual(['Comprar']);
    expect(prompt({ phase: 'draw', canTakePile: true }, { forms: true }).labels).toEqual(['Comprar', 'Pegar descartes']);
    expect(prompt({ phase: 'draw', canTakePile: true, closedPile: false }).labels).toEqual(['Comprar', 'Descarte']);
  });

  it('na tentativa de sair, descartar tem aviso', () => {
    expect(prompt({}, { picked: ['7H'] })).toMatchObject({ labels: ['Descartar'], actions: [{ type: 'discard', card: '7H' }] });
    const attempt = prompt({ buried: [true, false] }, { picked: ['7H'], attempt: 40, canLift: true });
    expect(attempt.labels).toEqual(['Levantar tudo', 'Encerrar sem sair']);
    expect(attempt.text).toContain('a saída sobe para 90');
  });
});
