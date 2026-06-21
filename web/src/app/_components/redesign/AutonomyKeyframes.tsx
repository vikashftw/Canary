"use client";

// AutonomyKeyframes — one place that guarantees the CSS animations the autonomy
// view relies on exist, regardless of which leaf panel mounts first. Rendered
// once at the top of the autonomy Dashboard. (The legacy panels also inject
// these locally; duplicate @keyframes of identical names are harmless.)

const CSS = `
@keyframes bhPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50%      { opacity: 0.45; transform: scale(0.82); }
}
@keyframes bhRingPulse {
  0%   { box-shadow: 0 0 0 0 rgba(204,120,92,0.40); opacity: 1; }
  70%  { box-shadow: 0 0 0 7px rgba(204,120,92,0); opacity: 0; }
  100% { box-shadow: 0 0 0 0 rgba(204,120,92,0); opacity: 0; }
}
@keyframes bhAuditIn {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: translateY(0); }
}
@keyframes bhSpin {
  to { transform: rotate(360deg); }
}
@keyframes bhSweep {
  from { transform: translateX(-70%); }
  to   { transform: translateX(210%); }
}
`;

export function AutonomyKeyframes() {
  return <style>{CSS}</style>;
}
