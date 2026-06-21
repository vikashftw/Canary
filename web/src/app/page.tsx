// Bloodhound — dashboard (the screen judges see).
//
// Redesigned to the Claude Design spec (`Bloodhound Dashboard.dc.html`): a light
// clay-monochrome QA console with the live browser playback at center, an audit
// log rail, the loop spine, and the Triage / Regression / Memory / Recall panels.
//
// The choreographed loop is guaranteed (timed phases); the real Stagehand +
// Browserbase live view (via /api/agent/*) slots into the browser frame when a
// tunnel is configured — see useDashboardRun's live seam. Legacy components
// (RunController, LiveAgentPanel, TracePanel…) remain on disk for reference.
import { TabbedDashboard } from "./_components/redesign/TabbedDashboard";

export default function Page() {
  return <TabbedDashboard />;
}
