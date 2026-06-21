// Bloodhound redesign — the view-model the state machine hands to every panel.
// Semantic only (booleans / text / status enums); each component derives its own
// pixel-exact inline styles from these, using tokens in `theme.ts`.

export type PhaseKey =
  | "green"
  | "explore"
  | "caught"
  | "trace"
  | "triage"
  | "test"
  | "regressed";

export type RunState = "idle" | "running" | "complete" | "error";
export type StepStatus = "done" | "active" | "alert" | "pending";
export type AuditTone = "muted" | "ink" | "clay" | "green";
export type IssueState = "unresolved" | "resolved" | "regressed";

export interface StepVM {
  key: PhaseKey;
  num: number;
  title: string;
  caption: string;
  status: StepStatus;
  notLast: boolean;
}

export interface AuditVM {
  id: string;
  lead: string;
  detail: string;
  tone: AuditTone;
  caught: boolean;
}

export interface TickerVM {
  lead: string;
  body: string;
  /** Drives the lead color: idle=ink, running=clay, complete=green, error=clay. */
  state: RunState;
}

export interface MiniStateVM {
  label: string;
  on: boolean;
}

export interface TimelineStageVM {
  state: IssueState;
  title: string;
  caption: string;
  reached: boolean;
  current: boolean;
}

export interface SimilarMatchVM {
  percent: string;
  observed: string;
  state: IssueState;
  barWidth: string;
}

export interface RevealVM {
  shown: boolean;
  dim: boolean;
}

export interface DashboardView {
  // lifecycle
  runState: RunState;
  phaseIndex: number;
  idle: boolean;
  done: boolean;
  running: boolean;

  // top bar
  runLabel: string;
  showTrigger: boolean;

  // browser playback
  browserStatus: "IDLE" | "LIVE";
  liveDotIdle: boolean; // idle → faint + no pulse; else green + pulse
  caught: boolean; // reached("caught") → invariant-broken alert + clay total
  flash: boolean; // caught-beat flash overlay
  /** Real Browserbase live-view URL once an agent run connects; null → choreographed checkout. */
  liveViewUrl: string | null;

  // audit log
  audit: AuditVM[];

  // loop spine
  steps: StepVM[];
  ticker: TickerVM;

  // reveals
  revealTriage: RevealVM;
  revealTest: RevealVM;
  revealMemory: RevealVM;
  revealRecall: RevealVM;

  // regression panel
  testPassing: boolean;
  miniStates: MiniStateVM[];

  // memory timeline
  memoryRegressed: boolean;
  memoryArmed: boolean;
  timelineStages: TimelineStageVM[];
  memoryBadgeLabel: string;
  memoryNarrative: string;
  memoryAccentClay: boolean; // accent dot + badge clay when regressed, else muted
  refireEnabled: boolean;
  refireDone: boolean;
  refireLabel: string;

  // redis recall
  similarMatches: SimilarMatchVM[];
}

export interface DashboardActions {
  run: () => void;
  sentryRun: () => void;
  refire: () => void;
}
