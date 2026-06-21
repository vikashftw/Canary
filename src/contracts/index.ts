/**
 * Bloodhound frozen contracts — the hand-off shapes that keep three people
 * building ONE project. Detection (Shashank/miner) → triage (Vikash) → dashboard
 * (Prajit). See team-brain `reference/api-contracts.md`.
 */
export type { Finding, FindingSource, SeverityHint } from "./finding";
export { isFinding } from "./finding";

export type { Resolution, ResolutionStatus } from "./resolution";
export { isResolution } from "./resolution";

export { signature } from "./signature";
export type { SeenStore } from "./seen";
export { InMemorySeenStore, checkSeen } from "./seen";
