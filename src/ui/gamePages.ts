import { savedName } from '../net/client';
import { findGame } from '../games';
import { CPU_LEVELS, cpuLevel, type CpuLevels } from '../games/cpuDifficulty';
import { readSaved, writeSaved } from '../net/storage';
import { drawsSeats } from '../core/draw';
import { inPairs, loadChoice, saveChoice, type GameChoice } from './choices';
import { coverOf, fan } from './covers';
import { h } from './dom';
import type { Page } from './navigation';
import { describeRules, hasRulesScreen, ruleFields, seatsField, segments } from './rulesForm';
import { alwaysSkipsDeal, newSession, setAlwaysSkipDeal, type Session } from './session';
import { action, backButton, linkCard, screen } from './shell';
import { skipDealField } from './tableMenu';

interface GameOptions {
  onBack(): void;
  onRules(): void;
  onLocal(): void;
  onCpu(): void;
  /** Rejeita com uma mensagem para o jogador. */
  onRoom(choice: GameChoice): Promise<void> | void;
  /** Este aparelho hospeda a sala, em vez de só entrar na do PC. */
  canHost: boolean;
}

/** A página de um jogo: quantos jogam, as regras e onde jogar. */
export function gamePage(gameId: string, { onBack, onRules, onLocal, onCpu, onRoom, canHost }: GameOptions): Page {
  const game = findGame(gameId)!;
  const cover = coverOf(gameId);
  const choice = loadChoice(gameId);
  const save = () => saveChoice(choice);
  const status = h('p', { className: 'status', role: 'status' });
  const room = action(canHost ? 'Criar sala' : 'Jogar em rede', async () => {
    room.disabled = true;
    status.textContent = '';
    try {
      await onRoom(choice);
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      room.disabled = false;
    }
  });
  // Algumas regras só fazem diferença com a mesa cheia.
  const rules = h('div', { className: 'fields' });
  const showRules = () =>
    rules.replaceChildren(
      ...(hasRulesScreen(game)
        ? [linkCard('Regras da mesa', describeRules(choice), onRules)]
        : ruleFields(choice, save)),
    );
  showRules();
  const element = h(
    'div',
    { className: 'screen game' },
    h('div', { className: 'hero' }, backButton(onBack, 'Voltar aos jogos'), fan(cover), h('h1', {}, game.name)),
    h('p', { className: 'about' }, cover.about),
    linkCard('Jogar com a CPU', game.partners ? 'Contra a CPU ou em dupla com ela' : 'Contra jogadores controlados pela CPU', onCpu),
    ...seatsField(choice, () => {
      save();
      showRules();
    }),
    rules,
    h('footer', {}, status, room, action('Jogar só neste aparelho', onLocal, 'plain', 'phone')),
  );
  element.style.setProperty('--cover', cover.color);
  return { element };
}

export function rulesPage(gameId: string, onBack: () => void): Page {
  const choice = loadChoice(gameId);
  return {
    element: screen(
      'rules',
      `Regras: ${findGame(gameId)!.name}`,
      onBack,
      ...ruleFields(choice, () => saveChoice(choice)),
      h('footer', {}, action('Pronto', onBack)),
    ),
  };
}

const defaultName = (seat: number) => `Jogador ${seat + 1}`;
/** Os nomes da última vez, enquanto a página estiver aberta. */
const typed: string[] = [];

function localSkipDealField(): HTMLElement {
  const { field, input } = skipDealField(setAlwaysSkipDeal);
  input.checked = alwaysSkipsDeal();
  input.setAttribute('role', 'switch');
  field.className = 'switch';
  return field;
}

export function cpuPage(
  gameId: string,
  onBack: () => void,
  onRules: () => void,
  onStart: (session: Session, choice: GameChoice) => void,
): Page {
  const game = findGame(gameId)!;
  const choice = loadChoice(gameId);
  const levelKey = (role: keyof CpuLevels) => `cpu-level:${gameId}:${role}`;
  const savedLevel = (role: keyof CpuLevels) => cpuLevel(Number(readSaved(levelKey(role)) ?? NaN));
  const levels = { opponents: savedLevel('opponents'), partner: savedLevel('partner') };
  const levelField = (label: string, role: keyof CpuLevels) =>
    segments(label, CPU_LEVELS, levels[role], (value) => {
      levels[role] = cpuLevel(value);
      writeSaved(levelKey(role), String(value));
    });
  const partnerDifficulty = levelField('Dificuldade da CPU parceira', 'partner');
  const name = h('input', {
    type: 'text', name: 'player', placeholder: 'Você', maxLength: 12, autocomplete: 'off', value: typed[0] ?? savedName(),
  });
  name.oninput = () => (typed[0] = name.value);
  const summary = h('p', { className: 'about' });
  const rules = h('div', { className: 'fields' });
  const update = () => {
    const rivals = choice.seats - 1;
    const pairs = inPairs(game, choice.seats);
    partnerDifficulty.hidden = !pairs;
    summary.textContent = pairs
      ? 'Você e uma CPU contra duas CPUs.'
      : `Você contra ${rivals === 1 ? 'uma CPU' : `${rivals} CPUs`}.`;
    rules.replaceChildren(linkCard('Regras da mesa', describeRules(choice), onRules));
  };
  update();

  const form = h(
    'form',
    {},
    h('fieldset', { className: 'names' }, h('legend', {}, 'Jogador'), h('label', {}, 'Seu nome', name)),
    ...seatsField(choice, () => {
      saveChoice(choice);
      update();
    }, true),
    summary,
    levelField('Dificuldade dos adversários', 'opponents'),
    partnerDifficulty,
    rules,
    h('div', { className: 'switches' }, localSkipDealField()),
    h('footer', {}, h('button', { className: 'action main', type: 'submit' }, 'Começar')),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const names = [name.value.trim() || 'Você', ...Array.from({ length: choice.seats - 1 }, (_, i) => `CPU ${i + 1}`)];
    onStart(newSession(choice, names, false, { humanSeat: 0, cpuLevels: levels }), choice);
  });
  return { element: screen('local', `${game.name} com a CPU`, onBack, form) };
}

/** Um aparelho só, que passa de mão em mão: quem senta em cada lugar. */
export function localPage(gameId: string, onBack: () => void, onStart: (session: Session, choice: GameChoice) => void): Page {
  const choice = loadChoice(gameId);
  const drawn = drawsSeats(choice.settings, choice.seats);
  typed[0] ??= savedName();
  const hide = h('input', { type: 'checkbox', name: 'hide', checked: true });
  hide.setAttribute('role', 'switch');

  const nameField = (seat: number) => {
    const input = h('input', {
      type: 'text', name: `seat${seat}`, placeholder: defaultName(seat), maxLength: 12, autocomplete: 'off', value: typed[seat] ?? '',
    });
    input.oninput = () => (typed[seat] = input.value);
    return h('label', {}, drawn ? defaultName(seat) : `Lugar ${seat + 1}`, input);
  };
  const group = (title: string, seats: number[]) =>
    h('fieldset', { className: 'names' }, h('legend', {}, title), ...seats.map(nameField));
  const form = h(
    'form',
    {},
    ...(inPairs(findGame(gameId)!, choice.seats) && !drawn
      ? [group('Dupla 1', [0, 2]), group('Dupla 2', [1, 3])]
      : [group('Jogadores', Array.from({ length: choice.seats }, (_, seat) => seat))]),
    ...(drawn ? [h('p', { className: 'about' }, 'Os lugares são sorteados quando a partida começar.')] : []),
    h(
      'div',
      { className: 'switches' },
      h('label', { className: 'switch' }, 'Esconder as cartas ao passar o aparelho', hide),
      localSkipDealField(),
    ),
    h('footer', {}, h('button', { className: 'action main', type: 'submit' }, 'Começar')),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const names = Array.from({ length: choice.seats }, (_, seat) => typed[seat]?.trim() || defaultName(seat));
    onStart(newSession(choice, names, hide.checked), choice);
  });
  return { element: screen('local', 'Quem vai jogar?', onBack, form) };
}
