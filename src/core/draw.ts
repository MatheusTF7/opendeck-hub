import type { GameSetting, Settings } from './match';
import { nextInt, randomSeed, shuffle, type RngState } from './rng';
import type { Seat } from './table';

/** Com dois na mesa, sortear os lugares só mudaria quem começa, e para isso há outra regra. */
const MIN_SEATS = 3;

/** Os sorteios de antes da partida, iguais em todos os jogos. */
export const drawSettings = (partners: boolean): GameSetting[] => [
  {
    id: 'seating',
    label: 'Lugares',
    default: 0,
    minSeats: MIN_SEATS,
    choices: [
      { value: 1, label: 'Lugares sorteados' },
      { value: 0, label: 'Cada um escolhe o lugar' },
    ],
    toggle: {
      label: partners ? 'Sortear lugares e duplas' : 'Sortear lugares',
      about: 'De novo a cada partida, quando ela começa',
    },
  },
  {
    id: 'starter',
    label: 'Quem começa',
    default: 0,
    choices: [
      { value: 1, label: 'Sorteia quem começa' },
      { value: 0, label: 'Começa o lugar 2' },
    ],
    toggle: { label: 'Sortear quem começa', about: 'Sem o sorteio, começa o lugar 2' },
  },
];

export const isDraw = ({ id }: GameSetting) => id === 'seating' || id === 'starter';
export const drawsSeats = ({ seating }: Settings, seats: number) => seating === 1 && seats >= MIN_SEATS;
export const drawsStarter = ({ starter }: Settings) => starter === 1;

/** Quem está na mesa, já nos lugares em que vai jogar. */
export const seatPlayers = <T>(players: readonly T[], settings: Settings): T[] =>
  drawsSeats(settings, players.length) ? shuffle(players, randomSeed()) : [...players];

/** Quem dá as cartas na primeira rodada; quem começa vem logo depois. */
export const firstDealer = (rng: RngState, seats: number, drawn: boolean): Seat => (drawn ? nextInt(rng, seats) : 0);
