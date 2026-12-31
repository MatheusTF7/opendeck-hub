import { expect, test } from 'vitest';
import {
  fitMelds, flatLayout, flowMelds, FOOT, growingLayout, layPiles, outsideLayout, packMelds, TAIL, tailOf,
  type MeldStyle, type TableLayout,
} from './buracoLayout';
import { cameraOver, START_ANGLE, tablePlan, TILT, turnPoint } from './camera';
import type { Rect } from './tableFrame';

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

const surfaceOf = ({ width, height, handHeight }: (typeof screens)[number][1]): Rect => {
  const lying = width > height;
  return { x: 4, y: lying ? 4 : 84, width: width - (lying ? width * 0.2 : 0) - 8, height: height - handHeight - (lying ? 4 : 88) };
};

test.each(screens)('%s: a vista 2D cresce sem reduzir nem trocar o formato dos jogos', (_, size) => {
  const first = [7, 5];
  const many = [...first, 14, 11, 7, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 14, 14, 14, 14];
  const surface = surfaceOf(size);
  for (const style of styles) {
    const content = { seats: 4, ours: first, opponents: [5], style };
    const initial = growingLayout(surface, size.cardWidth, content, true);
    const grown = growingLayout(surface, size.cardWidth, { ...content, ours: many }, true);
    expect(grown.surface.height, style).toBeGreaterThan(initial.surface.height);
    const areas = parts(grown);
    areas.forEach((a, i) => areas.slice(i + 1).forEach((b) => expect(overlap(a, b), style).toBe(false)));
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

test.each([[348, 540], [382, 470], [675, 290], [1090, 600]])('a mesa 2.5D ocupa a área toda, nos dois sentidos (%i × %i)', (width, height) => {
  const area = { x: 6, y: 68, width, height };
  const { seen } = cameraOver(area, tablePlan(area, true), START_ANGLE.fixed);
  expect(seen.width).toBeGreaterThan(width * 0.97);
  expect(seen.width).toBeLessThanOrEqual(width);
  expect(seen.height).toBeGreaterThan(height * 0.97);
  expect(seen.height).toBeLessThanOrEqual(height);
});

test('o que falta para a canastra cabe ao lado do jogo, mesmo sem o selo', () => {
  const area = { x: 0, y: 0, width: 200, height: 400 };
  for (const size of [5, 6]) {
    const { scale, melds } = flowMelds([size], area, 63, 'compact', false);
    const { x, step, perLine } = melds[0]!;
    expect(x + (perLine! - 1) * step + (63 * scale) / 2 + tailOf(size, false)).toBeLessThanOrEqual(area.width + 0.1);
  }
});

test.each(styles)('em uma área que não cresce, quebrar jogos longos nunca diminui as cartas nem passa dela (%s)', (style) => {
  const area = { x: 10, y: 20, width: 290, height: 190 };
  for (const sizes of deals.slice(1)) {
    const packed = packMelds(sizes, area, 63, style);
    const fitted = fitMelds(sizes, area, 63, style, false);
    expect(fitted.scale).toBeGreaterThanOrEqual(packed.scale);
    if (fitted.scale === packed.scale) continue;
    const h = 63 * fitted.scale * fitted.ratio;
    fitted.melds.forEach(({ y, step, perLine }, i) => {
      const lines = fitted.columns ? h + (sizes[i]! - 1) * step : h * Math.ceil(sizes[i]! / perLine!);
      expect(y - h / 2 + lines).toBeLessThanOrEqual(area.y + area.height + 0.1);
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
    const { scale, stock, pile: cards, pileRect } = layPiles(table.piles, cardWidth, pile, true, false);
    const w = cardWidth * scale;
    for (const { x, y } of [stock, ...cards]) {
      expectInside(table.piles, { x: x - w / 2, y: y - w * 0.7, width: w, height: w * 1.4 }, `${about}, lixo ${pile}`);
    }
    const beside = pileRect.x >= stock.x + w / 2;
    const under = pileRect.y >= stock.y + w * 0.7;
    expect(beside || under, about).toBe(true);
  }
}

test.each(screens)('%s: nada se cobre e tudo cabe, com 2 ou 4 jogadores', (_, size) => {
  const surface = surfaceOf(size);
  for (const seats of [2, 4]) {
    for (const beside of size.width > size.height ? [true, false] : [false]) {
      for (const opponents of deals) {
        for (const ours of deals) {
          const table = flatLayout(surface, size.cardWidth, { seats, ours, opponents, style: 'auto' }, true, beside);
          const about = `${seats} jogadores, ${opponents} contra ${ours}, lado a lado: ${beside}`;
          expect(table.ours.sides).toEqual(seats === 4 ? [0, 2] : [0]);
          expect(table.opponents.sides).toEqual(seats === 2 ? [2] : [3, 1]);
          for (const { rect } of [table.ours, table.opponents]) expectInside(table.seats.inner, rect, about);
          // Com pouca altura, os nove jogos só cabem com as zonas lado a lado.
          if (beside || size.height > 500) expectTable(table, size.cardWidth, ours, opponents, about);
        }
      }
    }
  }
});

const contentFor = (seats: number) => ({ seats, ours: [], opponents: [], style: 'compact' as const });

const areaOf = ({ width, height, handHeight }: (typeof screens)[number][1]): Rect => {
  const lying = width > height;
  return { x: 6, y: lying ? 6 : 68, width: width - 12, height: height - handHeight - (lying ? 82 : 186) };
};

test.each(screens)('%s: em terceira pessoa, os lugares e as duas zonas giram com a mesa', (_, size) => {
  const plan = tablePlan(areaOf(size));
  for (const seats of [2, 4]) {
    for (const turn of [-1, 0, 1, 2, 3]) {
      const table = outsideLayout(plan, size.cardWidth, contentFor(seats), true, turn);
      const about = `${seats} jogadores, ${turn} quartos`;
      expect(table.ours.sides, about).toEqual(seats === 4 ? [0, 2] : [0]);
      expect(table.opponents.sides, about).toEqual(seats === 2 ? [2] : [3, 1]);
      expect(Object.keys(table.seats.hands), about).toEqual(seats === 2 ? ['2'] : ['1', '2', '3']);
      const all = [table.ours.rect, table.opponents.rect, table.piles];
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlap(a, b), about).toBe(false)));
      const seen = turn % 2 === 0 ? plan : {
        x: plan.x + (plan.width - plan.height) / 2, y: plan.y + (plan.height - plan.width) / 2, width: plan.height, height: plan.width,
      };
      for (const rect of all) expectInside(seen, rect, about);
      // As mãos dos outros ficam sempre no mesmo ponto do tampo.
      const still = outsideLayout(plan, size.cardWidth, contentFor(seats), true);
      for (const zone of ['ours', 'opponents'] as const) {
        const { x, y, width, height } = table[zone].rect;
        const point = turnPoint({ x: x + width / 2, y: y + height / 2 }, plan, -turn);
        const original = still[zone].rect;
        expect(point.x, about).toBeCloseTo(original.x + original.width / 2);
        expect(point.y, about).toBeCloseTo(original.y + original.height / 2);
      }
      for (const [side, hand] of Object.entries(table.seats.hands)) {
        const spot = turnPoint(hand, plan, -turn);
        const { x, y } = still.seats.hands[Number(side) as 0]!;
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
      const { ours, opponents } = outsideLayout(plan, size.cardWidth, contentFor(seats), true, turn);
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
  const { ours, opponents } = flatLayout(surfaceOf(screens[0][1]), screens[0][1].cardWidth, {
    seats: 4, opponents: [3], ours: [13, 12, 3], style: 'columns',
  }, true, false);
  expect(ours.rect.height).toBeGreaterThan(opponents.rect.height);
});
