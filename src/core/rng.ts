/**
 * Gerador sfc32. O estado é JSON puro e fica dentro do estado da partida:
 * uma partida salva continua exatamente igual, e os testes são reproduzíveis.
 */
export type RngState = [number, number, number, number];

export function randomSeed(): RngState {
  const [a, b, c, d] = crypto.getRandomValues(new Uint32Array(4));
  return [a!, b!, c!, d!];
}

export function seedFrom(n: number): RngState {
  const rng: RngState = [n >>> 0, 0x9e3779b9, 0x243f6a88, 1];
  for (let i = 0; i < 12; i++) nextUint32(rng);
  return rng;
}

function nextUint32(rng: RngState): number {
  const [a, b, c, d] = rng;
  const result = (a + b + d) >>> 0;
  rng[0] = (b ^ (b >>> 9)) >>> 0;
  rng[1] = (c + (c << 3)) >>> 0;
  rng[2] = (((c << 21) | (c >>> 11)) + result) >>> 0;
  rng[3] = (d + 1) >>> 0;
  return result;
}

/** Inteiro uniforme em [0, bound), avançando `rng`. */
export function nextInt(rng: RngState, bound: number): number {
  const limit = Math.floor(2 ** 32 / bound) * bound;
  let value = nextUint32(rng);
  while (value >= limit) value = nextUint32(rng);
  return value % bound;
}

/** Fisher-Yates; devolve uma nova lista. */
export function shuffle<T>(items: readonly T[], rng: RngState): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = nextInt(rng, i + 1);
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** Corta o baralho: as `position` cartas de cima vão para baixo. */
export function cut<T>(deck: readonly T[], position: number): T[] {
  return [...deck.slice(position), ...deck.slice(0, position)];
}
