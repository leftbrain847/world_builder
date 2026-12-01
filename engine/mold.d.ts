// Types for the parts of the engine the TypeScript side touches (tests only). The engine itself is plain JS.
/* eslint-disable @typescript-eslint/no-explicit-any */
export const TICKS_PER_DAY: number;
export function createWorld(lens: any, seed: string | number, tuning?: any): any;
export function step(st: any, lens: any): void;
