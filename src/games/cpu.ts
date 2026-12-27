import { RuleError, type AnyMatch } from '../core/match';
import type { Seat } from '../core/table';
import { batidinhaAction } from './batidinha/cpu';
import { buracoActions } from './buraco/cpu';
import { NORMAL_CPU_LEVEL, type CpuLevel } from './cpuDifficulty';
import { tresseteAction } from './tressete/cpu';

/** Cada CPU decide com a mesma visão que receberia um jogador naquele lugar. */
export function playCpu(match: AnyMatch, seat: Seat, level: CpuLevel = NORMAL_CPU_LEVEL): boolean {
  const view = match.viewFor(seat);
  const actions = candidates(match.gameId, view, level);
  for (const action of actions) {
    if (!action) continue;
    try {
      match.dispatch(seat, action);
      return true;
    } catch (error) {
      // Combinações que parecem válidas podem impedir uma batida pelas regras da mesa.
      if (!(error instanceof RuleError)) throw error;
    }
  }
  return false;
}

function candidates(game: string, view: ReturnType<AnyMatch['viewFor']>, level: CpuLevel): Iterable<unknown> {
  switch (game) {
    case 'tressete': return [tresseteAction(view, level)];
    case 'batidinha': return [batidinhaAction(view, level)];
    case 'buraco': return buracoActions(view, level);
    default: return [];
  }
}
