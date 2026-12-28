import { expect, test } from 'vitest';
import {
  FOOT, layPiles, cameraOver, flowMelds, overheadLayout, outsideLayout, packMelds, tableLayout, tablePlan, TAIL, TILT, turnPoint, type MeldStyle, type Rect, type TableLayout,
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

/** Tudo o que não pode se cobrir: as duas zonas de jogos, monte e lixo. */
const parts = ({ ours, opponents, piles }: TableLayout) => [ours.melds, opponents.melds, piles];

test.each(screens)('%s: a vista 2D cresce sem reduzir nem trocar o formato dos jogos', (_, size) => {
  const first = [7, 5];
  const many = [...first, 14, 11, 7, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5];
  for (const style of styles) {
    const content = { seats: 4, ours: first, opponents: [5], style };
    const initial = overheadLayout(size, content);
    const grown = overheadLayout(size, { ...content, ours: many });
    expect(initial.rim!.x).toBeLessThan(6);
    for (const side of [1, 3] as const) {
      const name = initial.pills[side]!;
      const hand = initial.hands[side]!;
      expect(name.y - name.maxWidth / 2).toBeGreaterThanOrEqual(initial.rim!.y);
      expect(name.y + name.maxWidth / 2).toBeLessThan(hand.y - (hand.spread + size.cardWidth * hand.scale) / 2);
    }
    expect(grown.rim!.height, style).toBeGreaterThan(initial.rim!.height);
    expect(overlap(grown.opponents.rect, grown.piles), style).toBe(false);
    expect(overlap(grown.ours.rect, grown.piles), style).toBe(false);
    const previous = flowMelds(first, initial.ours.melds, size.cardWidth, style);
    const packed = flowMelds(many, grown.ours.melds, size.cardWidth, style);
    expect(packed.scale, style).toBe(previous.scale);
    expect(packed.columns, style).toBe(style === 'columns');
    expect(packed.mini, style).toBe(style === 'compact' ? 'stack' : null);
    expect(packed.melds.slice(0, first.length).map(({ x, step }) => ({ x, step })))
      .toEqual(previous.melds.map(({ x, step }) => ({ x, step })));
    const width = size.cardWidth * packed.scale;
    const height = width * packed.ratio;
    packed.melds.forEach(({ x, y, step, ...meld }, i) => {
      const perLine = meld.perLine ?? many[i]!;
      const length = (perLine - 1) * step;
      expectInside(grown.ours.melds, {
        x: x - width / 2, y: y - height / 2,
        width: width + (packed.columns ? 0 : length),
        height: packed.columns ? height + length + FOOT : height * Math.ceil(many[i]! / perLine),
      }, style);
    });
  }
});

test('uma sequência de ás a ás quebra antes de esconder os índices', () => {
  const area = { x: 0, y: 0, width: 244, height: 0 };
  const packed = flowMelds([14], area, 63, 'compact', false);
  const meld = packed.melds[0]!;
  expect(meld.perLine).toBeLessThan(14);
  expect(meld.step).toBeGreaterThan(63 * packed.scale * 0.6);
  expect(packed.height).toBeGreaterThan(63 * packed.scale * packed.ratio);
});

test('a vista fixa ocupa mais altura em uma tela estreita', () => {
  const area = { x: 6, y: 68, width: 348, height: 540 };
  const visibleHeight = (fixed: boolean) => {
    const plan = tablePlan(area, fixed);
    const { project } = cameraOver(area, plan, { yaw: 0, tilt: TILT.start });
    const x = plan.x + plan.width / 2;
    return project({ x, y: plan.y + plan.height }).y - project({ x, y: plan.y }).y;
  };
  expect(visibleHeight(true)).toBeGreaterThan(visibleHeight(false));
  expect(visibleHeight(true)).toBeLessThanOrEqual(area.height + 0.1);
});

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
    expectMelds(theirs, table.opponents.melds, cardWidth, style, `${about}, ${style}`);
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

test.each(screens)('%s: nada se cobre e tudo cabe, com 2 ou 4 jogadores', (_, size) => {
  for (const seats of [2, 4]) {
    for (const opponents of deals) {
      for (const ours of deals) {
        const table = tableLayout(size, { seats, ours, opponents, style: 'auto' });
        expect(table.ours.sides).toEqual(seats === 4 ? [0, 2] : [0]);
        expect(table.opponents.sides).toEqual(seats === 2 ? [2] : [3, 1]);
        expectTable(table, size.cardWidth, ours, opponents, `${seats} jogadores, ${opponents} contra ${ours}`);
      }
    }
  }
});

test.each(screens)('%s: as mãos compactas ficam junto aos nomes e fora dos jogos', (_, size) => {
  for (const seats of [2, 4]) {
    const content = { seats, ours: [7], opponents: [3, 3], style: 'auto' as const };
    const compact = tableLayout(size, content);
    for (const side of [1, 2, 3] as const) {
      const hand = compact.hands[side];
      if (!hand) continue;
      const pill = compact.pills[side]!;
      const cardWidth = hand.scale * size.cardWidth;
      const width = cardWidth + hand.spread;
      const height = cardWidth * 1.4;
      const row = { x: hand.x - width / 2, y: hand.y - height / 2, width, height };
      expectInside({ x: pill.x, y: pill.y - compact.strip / 2, width: pill.inset, height: compact.strip }, row, `lugar ${side}`);
      for (const { melds } of [compact.ours, compact.opponents]) expect(overlap(row, melds)).toBe(false);
    }
  }
});

test.each(screens)('%s: a prévia acima da mão tem espaço fora dos jogos baixados', (_, size) => {
  const promptHeight = 135;
  const table = tableLayout({ ...size, promptHeight }, { seats: 4, ours: [7, 3], opponents: [4, 5], style: 'compact' });
  for (const part of parts(table)) {
    expect(part.y + part.height).toBeLessThanOrEqual(size.height - size.handHeight - promptHeight);
  }
});

const areaOf = ({ width, height, handHeight }: (typeof screens)[number][1]): Rect => {
  const lying = width > height;
  return { x: 6, y: lying ? 6 : 68, width: width - 12, height: height - handHeight - (lying ? 82 : 186) };
};

test.each(screens)('%s: em terceira pessoa, os lugares e as duas zonas giram com a mesa', (_, size) => {
  const plan = tablePlan(areaOf(size));
  for (const seats of [2, 4]) {
    for (const turn of [-1, 0, 1, 2, 3]) {
      const table = outsideLayout(plan, size.cardWidth, seats, turn);
      const about = `${seats} jogadores, ${turn} quartos`;
      expect(table.ours.sides, about).toEqual(seats === 4 ? [0, 2] : [0]);
      expect(table.opponents.sides, about).toEqual(seats === 2 ? [2] : [3, 1]);
      expect(Object.keys(table.hands), about).toEqual(seats === 2 ? ['2'] : ['1', '2', '3']);
      const all = [table.ours.rect, table.opponents.rect, table.piles];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlap(a, b), about).toBe(false)));
      const seen = turn % 2 === 0 ? plan : {
        x: plan.x + (plan.width - plan.height) / 2, y: plan.y + (plan.height - plan.width) / 2, width: plan.height, height: plan.width,
      };
      for (const rect of all) expectInside(seen, rect, about);
      // As mãos dos outros ficam sempre no mesmo ponto do tampo.
      const still = outsideLayout(plan, size.cardWidth, seats);
      expect(still.ours.rect.height, about).toBeGreaterThan(still.opponents.rect.height);
      for (const zone of ['ours', 'opponents'] as const) {
        const { x, y, width, height } = table[zone].rect;
        const point = turnPoint({ x: x + width / 2, y: y + height / 2 }, plan, -turn);
        const original = still[zone].rect;
        expect(point.x, about).toBeCloseTo(original.x + original.width / 2);
        expect(point.y, about).toBeCloseTo(original.y + original.height / 2);
      }
      for (const [side, hand] of Object.entries(table.hands)) {
        const spot = turnPoint(hand, plan, -turn);
        const { x, y } = still.hands[Number(side) as 0]!;
        expect(spot.x, about).toBeCloseTo(x);
        expect(spot.y, about).toBeCloseTo(y);
      }
    }
  }
});

test.each(screens)('%s: em terceira pessoa, os jogos cabem nas duas zonas', (_, size) => {
  const plan = tablePlan(areaOf(size));
  for (const seats of [2, 4]) {
    for (const turn of [0, 1]) {
      const { ours, opponents } = outsideLayout(plan, size.cardWidth, seats, turn);
      for (const { melds } of [ours, opponents]) {
        expectMelds([7, 4, 3], melds, size.cardWidth, 'compact', `${seats} jogadores, ${turn} quartos`);
      }
    }
  }
});

test.each(screens)('%s: girada e inclinada, a mesa inteira continua à vista', (_, size) => {
  const area = areaOf(size);
  const plan = tablePlan(area);
  for (let yaw = -180; yaw <= 360; yaw += 15) {
    for (const tilt of [TILT.min, TILT.start, TILT.max]) {
      const { project } = cameraOver(area, plan, { yaw, tilt });
      const { x, y, width, height } = plan;
      const edges = [[x, y + height / 2], [x + width, y + height / 2], [x + width / 2, y], [x + width / 2, y + height]];
      for (const [px, py] of edges) {
        expectInside(area, { ...project({ x: px!, y: py! }), width: 0, height: 0 }, `${yaw}°, ${tilt}°`);
      }
    }
  }
});

test('o zoom amplia a projeção e permite deslocar a mesa sem deixar espaço vazio nas bordas', () => {
  const area = { x: 8, y: 54, width: 500, height: 290 };
  const plan = tablePlan(area);
  const angle = { yaw: 12, tilt: TILT.start };
  const fit = cameraOver(area, plan, angle);
  const closer = cameraOver(area, plan, angle, 2);
  const point = { x: plan.x + 32, y: plan.y + 40 };
  const initial = fit.project(point);
  const centerX = area.x + area.width / 2;
  const centerY = area.y + area.height / 2;
  expect(closer.project(point).x).toBeCloseTo(centerX + (initial.x - centerX) * 2);
  expect(closer.project(point).y).toBeCloseTo(centerY + (initial.y - centerY) * 2);

  const moved = cameraOver(area, plan, angle, 2, { x: 20, y: -30 });
  expect(moved.project(point).x - closer.project(point).x).toBeCloseTo(20);
  expect(moved.project(point).y - closer.project(point).y).toBeCloseTo(-30);
  const limited = cameraOver(area, plan, angle, 2, { x: 4_000, y: -4_000 });
  expect(limited.pan.x).toBeLessThanOrEqual(area.width / 2);
  expect(limited.pan.y).toBeGreaterThanOrEqual(-area.height / 2);
  const reset = cameraOver(area, plan, angle, 1, limited.pan);
  expect(reset.pan).toEqual({ x: 0, y: 0 });
  expect(reset.project(point)).toEqual(initial);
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

test('quem tem jogos maiores ganha mais espaço no celular em pé', () => {
  const { ours, opponents } = tableLayout(screens[0][1], {
    seats: 4, opponents: [3], ours: [13, 12, 3], style: 'columns',
  });
  expect(ours.rect.height).toBeGreaterThan(opponents.rect.height);
});
