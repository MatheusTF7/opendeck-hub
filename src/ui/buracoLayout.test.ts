import { expect, test } from 'vitest';
import {
  FOOT, layPiles, outsideLayout, outsideView, packMelds, tableLayout, TAIL, type MeldStyle, type Rect, type TableLayout,
} from './buracoLayout';

const expectInside = (area: Rect, { x, y, width, height }: Rect, about: string) => {
  expect(x, about).toBeGreaterThanOrEqual(area.x - 0.1);
  expect(x + width, about).toBeLessThanOrEqual(area.x + area.width + 0.1);
  expect(y, about).toBeGreaterThanOrEqual(area.y - 0.1);
  expect(y + height, about).toBeLessThanOrEqual(area.y + area.height + 0.1);
};
const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width - 0.1 && b.x < a.x + a.width - 0.1 && a.y < b.y + b.height - 0.1 && b.y < a.y + a.height - 0.1;

const deals = [[], [3], [14, 13], [7, 3, 4, 3, 5, 3], [7, 8, 3, 3, 4, 7, 3, 5, 3]];
const styles: MeldStyle[] = ['compact', 'auto', 'columns', 'rows'];
const screens = [
  ['celular em pé', { width: 375, height: 812, cardWidth: 71, handHeight: 131 }],
  ['celular pequeno', { width: 320, height: 568, cardWidth: 61, handHeight: 114 }],
  ['celular deitado', { width: 740, height: 360, cardWidth: 47, handHeight: 85 }],
  ['tablet em pé', { width: 768, height: 1024, cardWidth: 96, handHeight: 173 }],
  ['computador', { width: 1366, height: 768, cardWidth: 88, handHeight: 160 }],
] as const;

/** Tudo o que não pode se cobrir: jogos de cada um, monte e lixo. */
const parts = ({ ours, rivals, piles }: TableLayout) => [ours.melds, ...rivals.map(({ melds }) => melds), piles];

function expectMelds(sizes: readonly number[], area: Rect, cardWidth: number, style: MeldStyle, about: string): void {
  const { scale, columns, melds, ratio } = packMelds(sizes, area, cardWidth, style);
  const w = cardWidth * scale;
  sizes.forEach((count, i) => {
    const { x, y, step } = melds[i]!;
    const length = (count - 1) * step;
    expectInside(area, {
      x: x - w / 2,
      y: y - (w * ratio) / 2,
      width: w + (columns ? 0 : length),
      height: w * ratio + (columns ? length + FOOT : 0),
    }, about);
  });
}

function expectTable(table: TableLayout, cardWidth: number, ours: readonly number[], theirs: readonly number[], about: string) {
  const all = parts(table);
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlap(a, b), about).toBe(false)));
  for (const style of styles) {
    expectMelds(ours, table.ours.melds, cardWidth, style, `${about}, ${style}`);
    for (const { melds } of table.rivals) expectMelds(theirs, melds, cardWidth, style, `${about}, ${style}`);
  }
  for (const pile of [0, 1, 12, 40]) {
    const { scale, stock, pile: cards, pileRect } = layPiles(table.piles, cardWidth, pile, true, false, table.pilesGap);
    const w = cardWidth * scale;
    for (const { x, y } of [stock, ...cards]) {
      expectInside(table.piles, { x: x - w / 2, y: y - w * 0.7, width: w, height: w * 1.4 }, `${about}, lixo ${pile}`);
    }
    // O nome do parceiro cabe entre os dois, no centro.
    const middle = table.piles.x + table.piles.width / 2;
    expect(pileRect.x, about).toBeGreaterThanOrEqual(table.pilesGap ? middle + table.pilesGap / 2 : stock.x + w / 2);
  }
}

test.each(screens)('%s: nada se cobre e tudo cabe, com 2, 3 ou 4 jogadores', (_, size) => {
  for (const seats of [2, 3, 4]) {
    for (const theirs of deals) {
      for (const ours of deals) {
        const rivals = seats === 3 ? [theirs, theirs] : [theirs];
        const table = tableLayout(size, { seats, ours, rivals, style: 'auto' });
        expectTable(table, size.cardWidth, ours, theirs, `${seats} jogadores, ${theirs} contra ${ours}`);
      }
    }
  }
});

test.each(screens)('%s: na visão de fora também', (_, { width, height, cardWidth }) => {
  for (const seats of [2, 3, 4]) {
    const { plan } = outsideView({ x: 8, y: 68, width: width - 16, height: height - (width > height ? 74 : 184) });
    for (const melds of deals) {
      expectTable(outsideLayout(plan, cardWidth, seats), cardWidth, melds, melds, `${seats} jogadores, ${melds}`);
    }
  }
});

test('reduzidas, as cartas de um jogo não se cobrem e deixam lugar para o selo', () => {
  const area = { x: 10, y: 20, width: 350, height: 170 };
  const { scale, columns, mini, melds } = packMelds([13, 7, 5, 4, 3], area, 71, 'compact');
  expect(mini).toBe('stack');
  expect(columns).toBe(false);
  for (const { step } of melds) expect(step).toBeGreaterThan(71 * scale);
  const seventh = melds[1]!;
  expect(seventh.x + 6 * seventh.step + (71 * scale) / 2 + TAIL).toBeLessThanOrEqual(area.x + area.width + 0.1);
});

test('reduzidas, em uma parte estreita da mesa os jogos ficam em colunas', () => {
  expect(packMelds([7, 5, 3], { x: 0, y: 0, width: 100, height: 400 }, 71, 'compact').mini).toBe('strip');
});

test('inclinada, a mesa ocupa exatamente a área visível', () => {
  const area = { x: 10, y: 60, width: 400, height: 300 };
  const { plan, transform } = outsideView(area);
  const [, distance, degrees] = /perspective\((.+)px\) rotateX\((.+)deg\)/.exec(transform)!.map(Number);
  const angle = (degrees! * Math.PI) / 180;
  const far = distance! / (distance! + plan.height * Math.sin(angle));
  expect(plan.height * Math.cos(angle) * far).toBeCloseTo(area.height);
  expect(plan.y + plan.height).toBeCloseTo(area.y + area.height);
});

test('quem tem jogos maiores ganha mais espaço no celular em pé', () => {
  const { ours, rivals } = tableLayout(screens[0][1], {
    seats: 4, rivals: [[3]], ours: [13, 12, 3], style: 'columns',
  });
  expect(ours.rect.height).toBeGreaterThan(rivals[0]!.rect.height);
});
