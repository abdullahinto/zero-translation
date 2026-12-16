import type { DailyBlockId } from '../data/types';

export type BlockModuleMode = 'built' | 'placeholder' | 'not_built';

/**
 * Single source of truth for which training modules are built.
 * Phase 5: every training block ('flow', 'gym', 'vocab', 'main', 'speaking_import', 'close', 'mock') is built.
 *
 * - 'built': real training module is active
 * - 'placeholder': Phase 1 placeholder screen with timer + "Mark done"
 * - 'not_built': counts as done for progression/completion and renders a grey "Not built" label
 */
export const ENABLED_BLOCKS: Record<DailyBlockId, BlockModuleMode> = {
  flow: 'built',
  gym: 'built',
  vocab: 'built',
  main: 'built',
  speaking_import: 'built',
  close: 'built',
  mock: 'built',
};

export function getBlockModuleMode(blockId: DailyBlockId): BlockModuleMode {
  return ENABLED_BLOCKS[blockId] ?? 'not_built';
}

export function isBlockNotBuilt(blockId: DailyBlockId): boolean {
  return getBlockModuleMode(blockId) === 'not_built';
}

export function isBlockBuilt(blockId: DailyBlockId): boolean {
  return getBlockModuleMode(blockId) === 'built';
}
