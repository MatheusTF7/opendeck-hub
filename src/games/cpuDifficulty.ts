export const CPU_LEVELS = [
  { value: 0, label: 'Fácil' },
  { value: 1, label: 'Normal' },
  { value: 2, label: 'Difícil' },
] as const;

export type CpuLevel = (typeof CPU_LEVELS)[number]['value'];

export interface CpuLevels {
  opponents: CpuLevel;
  partner: CpuLevel;
}

export const NORMAL_CPU_LEVEL: CpuLevel = 1;
export const cpuLevel = (value: unknown): CpuLevel => value === 0 || value === 2 ? value : NORMAL_CPU_LEVEL;
