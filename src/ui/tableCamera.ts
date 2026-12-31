import {
  cameraOver,
  seenSide,
  START_ANGLE,
  tablePlan,
  TILT,
  turnPoint,
  type Camera,
  type CameraAngle,
} from './camera';
import { h } from './dom';
import type { Point } from './scene';
import type { Rect, Side } from './tableFrame';

/** `outside` gira e aproxima; `fixed` só inclina; null é a mesa plana. */
export type Tilted = 'outside' | 'fixed' | null;

/** Espaço dos botões da câmera: uma linha em cima da mesa ou, deitado, uma coluna ao lado dela. */
const CAMERA_ROOM = 50;
/** O que aparece da espessura do tampo, abaixo dele. */
const SLAB_ROOM = 12;
const MAX_ZOOM = 3;
const ZOOM_STEP = 1.25;
/** Quanto a mesa gira e inclina para cada px que o dedo anda, em graus. */
const YAW_SPEED = 0.45;
const TILT_SPEED = 0.2;
/** Quanto o dedo anda até deixar de ser um toque. */
const TURN_START = 8;
/** As cartas se viram para quem olha um pouco depois do meio do caminho, para não irem e voltarem. */
const FACE_AT = 52;
/** Fatias que formam a espessura do tampo, em px abaixo dele. */
const SLABS = [18, 15, 12, 9, 6, 3];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const turnIcon = (mirrored: boolean) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${mirrored ? ' style="scale: -1 1"' : ''}>` +
  '<path d="M4 9c2-3 5-4.5 8.5-4.5A8 8 0 1 1 5 16M4 4v5h5"/></svg>';
const RESET_VIEW_ICON =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
const zoomIcon = (closer: boolean) =>
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">' +
  `<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6${closer ? 'm-3-3v6' : ''}"/></svg>`;

interface CameraEvents {
  /** As cartas precisam se virar para o novo lado de quem olha. */
  onFace(): void;
  /** A mesa mudou de ângulo ou de tamanho na tela. */
  onAim(): void;
  /** A página rola: a roda do mouse só aproxima a mesa com Ctrl. */
  scrolls(): boolean;
}

export interface Stand {
  area: Rect;
  clip: Rect;
  plan: Rect;
  camera: Camera;
}

/** A mesa inclinada: o tampo, os gestos e os botões que giram e aproximam. Não conhece o jogo. */
export class TableCamera {
  /** Tudo o que se inclina em terceira pessoa. */
  readonly world = h('div', { className: 'world' });
  readonly frame = h('div', { className: 'camera-frame' });
  /** O que fica sob as cartas e sobre elas; em terceira pessoa, sempre de frente para quem olha. */
  readonly under = h('div', { className: 'facing' });
  readonly over = h('div', { className: 'facing over' });
  private readonly slabs = SLABS.map(() => h('div', { className: 'slab' }));
  readonly buttons = h(
    'div',
    { className: 'turns' },
    this.button('Girar a mesa para a esquerda', turnIcon(false), () => this.turnTo(-1)),
    this.button('Afastar a mesa', zoomIcon(false), () => this.zoomAt(this.zoom / ZOOM_STEP)),
    this.button('Restaurar posição inicial da mesa', RESET_VIEW_ICON, () => this.restore()),
    this.button('Aproximar a mesa', zoomIcon(true), () => this.zoomAt(this.zoom * ZOOM_STEP)),
    this.button('Girar a mesa para a direita', turnIcon(true), () => this.turnTo(1)),
  );
  /** null com a mesa plana. */
  stand: Stand | null = null;
  /** Para que lado as cartas estão viradas, em quartos de volta da mesa. */
  facing = 0;
  private tilted: Tilted = null;
  private angle: CameraAngle = START_ANGLE.outside;
  private zoom = 1;
  private pan: Point = { x: 0, y: 0 };
  /** A mesa está sendo girada com o dedo: o toque que termina o gesto não vale. */
  private turning = false;
  private spin = 0;
  private moving: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new AbortController();
  private readonly pointers = new Map<number, Point>();
  private board!: HTMLElement;

  constructor(private readonly events: CameraEvents) {
    this.frame.append(...this.slabs, this.world);
  }

  attach(board: HTMLElement): void {
    this.board = board;
    this.listen();
  }

  close(): void {
    this.listeners.abort();
    cancelAnimationFrame(this.spin);
    clearTimeout(this.moving);
  }

  get rotatable(): boolean {
    return this.tilted === 'outside';
  }

  /** Troca de visualização, voltando ao ângulo inicial. Devolve a duração do movimento. */
  show(tilted: Tilted, animate = true): number {
    const previous = this.tilted;
    this.tilted = tilted;
    if (!tilted && !previous) return 0;
    cancelAnimationFrame(this.spin);
    clearTimeout(this.moving);
    this.pointers.clear();
    this.turning = false;
    this.board.classList.remove('moving', 'turning');
    this.angle = tilted ? START_ANGLE[tilted] : START_ANGLE.outside;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.facing = 0;
    if (!animate || !tilted || reducedMotion.matches) return 0;
    this.board.classList.add('moving');
    this.moving = setTimeout(() => this.board.classList.remove('moving'), 550);
    return 500;
  }

  /** Enquadra a mesa inclinada no espaço que sobra dos botões. `width` e `height` são os da mesa com a mão. */
  frameTable(whole: Rect, width: number, height: number, wide: boolean): Stand | null {
    this.buttons.hidden = !this.rotatable;
    this.buttons.style.top = `${whole.y}px`;
    if (!this.tilted) {
      this.frame.style.clipPath = '';
      return (this.stand = null);
    }
    const [aside, above] = !this.rotatable ? [0, 0] : wide ? [CAMERA_ROOM, 0] : [0, CAMERA_ROOM];
    const area = {
      x: whole.x + aside, y: whole.y + above,
      width: whole.width - aside, height: Math.max(whole.height - above - SLAB_ROOM, 40),
    };
    const clip = { x: 0, y: whole.y - 4, width, height: whole.height + 8 };
    const plan = tablePlan(area, !this.rotatable);
    const right = this.board.clientWidth - width;
    this.frame.style.clipPath = `inset(${clip.y}px ${right}px ${Math.max(height - clip.y - clip.height, 0)}px 0)`;
    for (const { style } of this.slabs) {
      Object.assign(style, { translate: `${plan.x}px ${plan.y}px`, width: `${plan.width}px`, height: `${plan.height}px` });
    }
    return (this.stand = { area, clip, plan, camera: cameraOver(area, plan, this.angle) });
  }

  /** Põe a mesa no ângulo atual. */
  aim(): void {
    const { stand } = this;
    const { style } = this.world;
    if (stand) {
      stand.camera = cameraOver(stand.area, stand.plan, this.angle, this.zoom, this.pan);
      this.pan = stand.camera.pan;
      style.transformOrigin = stand.camera.origin;
      this.slabs.forEach((slab, i) => {
        // A origem conta a partir do canto da própria fatia.
        slab.style.transformOrigin = '50% 50%';
        slab.style.transform = stand.camera.transform(SLABS[i]!);
      });
    }
    style.transform = stand ? stand.camera.transform() : 'none';
    for (const layer of [this.under, this.over]) {
      layer.style.transform = stand ? `rotate(${-90 * this.facing}deg)` : 'none';
      if (stand) layer.style.transformOrigin = stand.camera.origin;
    }
    this.events.onAim();
  }

  /** De uma posição vista de frente para o lugar dela no tampo. */
  onTable(point: Point): Point {
    return this.stand ? turnPoint(point, this.stand.plan, -this.facing) : point;
  }

  /** De uma posição vista de frente para onde ela aparece na tela. */
  onScreen(point: Point): Point {
    const onTable = this.onTable(point);
    return this.stand ? this.stand.camera.project(onTable) : onTable;
  }

  /** O retângulo da tela que contém uma área da mesa; null se ela está fora da vista. */
  areaOnScreen(area: Rect): Rect | null {
    if (!this.stand) return area;
    const { x, y, width, height } = area;
    const { clip } = this.stand;
    const corners = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]] as const;
    const seen = corners.map(([left, top]) => this.onScreen({ x: left, y: top }));
    const [xs, ys] = [seen.map((point) => point.x), seen.map((point) => point.y)];
    const left = Math.max(Math.min(...xs), clip.x);
    const top = Math.max(Math.min(...ys), clip.y);
    const right = Math.min(Math.max(...xs), clip.x + clip.width);
    const bottom = Math.min(Math.max(...ys), clip.y + clip.height);
    return left < right && top < bottom ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  }

  /** O lado em que alguém aparece, com a mesa girada. */
  seenSide(side: Side): Side {
    return seenSide(side, this.facing);
  }

  private button(label: string, icon: string, onclick: () => void): HTMLButtonElement {
    return h('button', { className: 'exit', type: 'button', ariaLabel: label, title: label, innerHTML: icon, onclick });
  }

  private boardPoint(event: MouseEvent): Point {
    const { left, top } = this.board.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  /** Um dedo gira e inclina; dois aproximam e deslocam. A mão tem o próprio arraste. */
  private listen(): void {
    const { signal } = this.listeners;
    const { pointers, board } = this;
    let start: (Point & CameraAngle) | null = null;
    let pinching = false;
    const onBackground = (target: Element) => target === board || this.frame.contains(target);
    board.addEventListener('pointerdown', (event) => {
      const target = event.target as Element;
      if (!this.rotatable || event.button !== 0 || pointers.size >= 2 || !onBackground(target)) return;
      if (target.closest('[data-tap], .meld, .see-pile, .pile-discard')) return;
      const point = this.boardPoint(event);
      if (pointers.size === 0) {
        cancelAnimationFrame(this.spin);
        this.turning = false;
        pinching = false;
        start = { ...point, ...this.angle };
      }
      pointers.set(event.pointerId, point);
      if (pointers.size === 2) {
        pinching = true;
        this.turning = true;
        board.classList.add('turning');
        board.classList.remove('moving');
      }
    }, { signal });
    window.addEventListener('pointermove', (event) => {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const point = this.boardPoint(event);
      pointers.set(event.pointerId, point);
      if (pointers.size === 2) {
        const other = [...pointers].find(([id]) => id !== event.pointerId)![1];
        const distance = Math.hypot(before.x - other.x, before.y - other.y);
        const nextDistance = Math.hypot(point.x - other.x, point.y - other.y);
        this.zoomAt(
          this.zoom * (nextDistance / Math.max(distance, 1)),
          { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 },
          { x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 },
        );
      } else if (start && !pinching) {
        const [dx, dy] = [point.x - start.x, point.y - start.y];
        this.turning ||= Math.hypot(dx, dy) > TURN_START;
        if (this.turning) this.look(start.yaw - dx * YAW_SPEED, start.tilt - dy * TILT_SPEED);
      }
    }, { signal });
    const end = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
      // O clique deste gesto ainda vem depois.
      setTimeout(() => {
        if (pointers.size > 0) return;
        this.turning = false;
        board.classList.remove('turning');
      });
    };
    window.addEventListener('pointerup', end, { signal });
    window.addEventListener('pointercancel', end, { signal });
    this.frame.addEventListener('wheel', (event) => {
      if (!this.rotatable || event.deltaY === 0 || (this.events.scrolls() && !event.ctrlKey)) return;
      event.preventDefault();
      cancelAnimationFrame(this.spin);
      board.classList.remove('turning', 'moving');
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      this.zoomAt(this.zoom * Math.exp(-Math.max(-80, Math.min(delta, 80)) * 0.008), this.boardPoint(event));
    }, { passive: false, signal });
    board.addEventListener('click', (event) => {
      if (this.turning && onBackground(event.target as Element)) event.stopPropagation();
    }, { capture: true, signal });
  }

  private zoomAt(value: number, from?: Point, to = from): void {
    if (!this.rotatable || !this.stand) return;
    const zoom = Math.min(Math.max(1, value), MAX_ZOOM);
    const { x, y, width, height } = this.stand.area;
    const center = { x: x + width / 2, y: y + height / 2 };
    const anchor = from ?? center;
    const next = to ?? anchor;
    const ratio = zoom / this.zoom;
    this.pan = {
      x: next.x - center.x - (anchor.x - center.x - this.pan.x) * ratio,
      y: next.y - center.y - (anchor.y - center.y - this.pan.y) * ratio,
    };
    this.zoom = zoom;
    this.aim();
  }

  /** Gira até o próximo lado da mesa. */
  private turnTo(quarters: number): void {
    const { yaw, tilt } = this.angle;
    this.move((Math.round(yaw / 90) + quarters) * 90, tilt);
  }

  private restore(): void {
    this.zoomAt(1);
    // Remove as voltas completas para o retorno seguir pelo caminho mais curto.
    const turns = Math.round(this.angle.yaw / 360);
    this.angle = { ...this.angle, yaw: this.angle.yaw - turns * 360 };
    this.facing -= turns * 4;
    this.move(0, TILT.start);
  }

  private move(yaw: number, tilt: number): void {
    cancelAnimationFrame(this.spin);
    const from = this.angle;
    if (reducedMotion.matches || (from.yaw === yaw && from.tilt === tilt)) {
      this.look(yaw, tilt);
      this.board.classList.remove('turning');
      return;
    }
    const began = performance.now();
    const step = (now: number) => {
      if (this.listeners.signal.aborted || !this.rotatable) return;
      const part = Math.min(Math.max((now - began) / 500, 0), 1);
      const ease = 1 - (1 - part) ** 3;
      this.look(from.yaw + (yaw - from.yaw) * ease, from.tilt + (tilt - from.tilt) * ease);
      if (part < 1) this.spin = requestAnimationFrame(step);
      else this.board.classList.remove('turning');
    };
    this.spin = requestAnimationFrame(step);
  }

  private look(yaw: number, tilt: number): void {
    if (!this.stand || !this.rotatable) return;
    this.angle = { yaw, tilt: Math.min(Math.max(tilt, TILT.min), TILT.max) };
    this.board.classList.add('turning');
    this.board.classList.remove('moving');
    if (Math.abs(yaw - this.facing * 90) > FACE_AT) {
      this.facing = Math.round(yaw / 90);
      this.events.onFace();
    } else this.aim();
  }
}
