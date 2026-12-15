import type { DailyBlockId } from '../data/types';

export type BlockModuleMode = 'built' | 'placeholder' | 'not_built';

/**
 * Single source of truth for which training modules are built.
 * Each later phase updates entries from 'placeholder' or 'not_built' to 'built'.
 *
 * - 'built': real training module is active
 * - 'placeholder': Phase 1 placeholder screen with timer + "Mark done" for Day Engine verification
 * - 'not_built': counts as done for progression/completion and renders a grey "Not built" label
 */
export const ENABLED_BLOCKS: Record<DailyBlockId, BlockModuleMode> = {
  flow: 'placeholder',
  gym: 'placeholder',
  vocab: 'placeholder',
  main: 'placeholder',
  speaking_import: 'placeholder',
  close: 'placeholder',
  mock: 'not_built',
};

export function getBlockModuleMode(blockId: DailyBlockId): BlockModuleMode {
  return ENABLED_BLOCKS[blockId] ?? 'not_built';
}

export function isBlockNotBuilt(blockId: DailyBlockId): boolean {
  return getBlockModuleMode(blockId) === 'not_built';
}
