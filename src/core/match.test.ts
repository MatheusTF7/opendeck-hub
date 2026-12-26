import { expect, test } from 'vitest';
import { Match, type GameModule } from './match';
import { seedFrom } from './rng';

const counter: GameModule<null, { count: number }, string, number> = {
  id: 'counter',
  name: 'Contador',
  setup: () => ({ count: 0 }),
  seatOptions: [2],
  partners: false,
  defaultTarget: 1,
  configure: () => null,
  isOver: () => false,
  seatCount: () => 2,
  apply(draft) {
    draft.count += 1;
    return ['counted'];
  },
  viewFor: (state) => state.count,
  eventFor: (event) => event,
};

test('quem se inscreve durante um aviso só recebe a partir da próxima ação', () => {
  const match = Match.create(counter, null, seedFrom(1));
  let calls = 0;
  let unsubscribe = () => {};
  const listen = () => {
    // Limite para o teste falhar, em vez de travar, se o laço infinito voltar.
    if (++calls > 10) throw new Error('laço infinito');
    unsubscribe();
    unsubscribe = match.subscribe(calls % 2, listen);
  };
  unsubscribe = match.subscribe(0, listen);
  match.dispatch(0, null);
  expect(calls).toBe(1);
  match.dispatch(0, null);
  expect(calls).toBe(2);
});
