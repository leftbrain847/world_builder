/**
 * World Builder's GameModule. The game itself is a deterministic simulation in engine/ (the mold) and lens/
 * (Boomtown), driven entirely in the browser from a seed plus a log of the player's touches; nothing runs on the
 * server and nothing is scored there. This module only satisfies the platform contract so the friends Worker can
 * serve the client. There is no solo verifier: a city is not a ranked run.
 */
import type { GameModule } from '@app-builder/host';
import config from '../app.config.json';

/** Platform-facing settings. The game's own tuning lives in engine/mold.js (DEFAULT_TUNING) and web/app.js (CFG). */
export interface Rules {
  /** World Builder has no server-side rules; kept for the contract. */
  readonly serverRules: false;
}

export const DEFAULT_RULES: Rules = { serverRules: false };

export const app: GameModule<Rules, null, never, null> = {
  id: config.id,
  defaultConfig: DEFAULT_RULES,
  // No rooms: these limits are unused but required by the contract.
  limits: { tickHz: 0, snapshotHz: 0, minPlayers: 1, maxPlayers: 1, maxMsgBytes: 256, maxInputsPerSec: 5 },
  parseInput: () => null,
  init: () => null,
  onInput: () => undefined,
  viewFor: () => null,
  isOver: () => true,
};
