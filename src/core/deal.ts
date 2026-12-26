import type { GameSetting } from './match';
import { neighbor, type Direction, type Seat } from './table';

/** Quantas cartas cada um recebe por volta do carteador; `ALL` é a mão inteira. */
export const ALL = 0;

/** A regra "Dar as cartas", igual em todos os jogos; só o padrão muda. */
export const packetSetting = (standard: number): GameSetting => ({
  id: 'packet',
  label: 'Dar as cartas',
  default: standard,
  choices: [
    { value: ALL, label: 'Todas juntas' },
    ...[1, 3, 5].map((value) => ({ value, label: `De ${value} em ${value}` })),
  ],
});

/** O tamanho de cada volta até a mão ficar completa; a última pode ser menor. */
export function packetsOf(handSize: number, packet: number): number[] {
  const each = packet === ALL ? handSize : packet;
  return Array.from({ length: Math.ceil(handSize / each) }, (_, i) => Math.min(each, handSize - i * each));
}

/** Quem recebe quantas cartas, em ordem, começando por quem vem depois do carteador. */
export function dealOrder(
  counts: readonly number[],
  dealer: Seat,
  direction: Direction,
  packet: number,
): { seat: Seat; count: number }[] {
  const packets = counts.map((count) => (count > 0 ? packetsOf(count, packet) : []));
  const order: { seat: Seat; count: number }[] = [];
  for (let round = 0; packets.some((sizes) => round < sizes.length); round++) {
    let seat = dealer;
    for (let i = 0; i < counts.length; i++) {
      seat = neighbor(seat, counts.length, direction);
      const count = packets[seat]![round];
      if (count) order.push({ seat, count });
    }
  }
  return order;
}
