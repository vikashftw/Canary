"use client";

// TabbedDashboard — two-tab wrapper for the Bloodhound hackathon dashboard.
//
// Tab 1 (default): Case 1 · UI-Invariant Test — the live Stagehand/Browserbase
//   agent flow (<Case1Invariant/>). Leads with the moat so judges see it first.
// Tab 2: Case 2 · Analytics Anomaly — the existing autonomy dashboard
//   (<Dashboard/>) rendered untouched.
//
// The tab bar is sticky (top:0, full-width, C.bg background, hairline bottom
// border). Active tab: clay accent text + 2px clay bottom underline inside the
// pill. Inactive: C.muted. Each case component owns its own page scaffold below.

import { useState } from "react";
import { C, SANS, MONO } from "./theme";
import { Case1Invariant } from "./Case1Invariant";
import { Dashboard } from "./Dashboard";

type TabId = "case1" | "case2";

interface Tab {
  id: TabId;
  label: string;
  sublabel: string;
}

const TABS: Tab[] = [
  {
    id: "case1",
    label: "Case 1",
    sublabel: "UI-invariant test",
  },
  {
    id: "case2",
    label: "Case 2",
    sublabel: "Analytics anomaly",
  },
];

export function TabbedDashboard() {
  // Default to case1 — the moat leads so judges see the checkout-invariant demo
  // first without any extra click.
  const [activeTab, setActiveTab] = useState<TabId>("case1");

  return (
    <div style={{ fontFamily: SANS }}>
      {/* ------------------------------------------------------------------ */}
      {/* STICKY TAB BAR                                                      */}
      {/* ------------------------------------------------------------------ */}
      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 40,
          background: C.bg,
          borderBottom: `1px solid ${C.border}`,
        }}
      >
        <div
          style={{
            maxWidth: 1180,
            margin: "0 auto",
            padding: "0 24px",
            display: "flex",
            alignItems: "stretch",
            gap: 2,
          }}
        >
          {TABS.map((tab) => {
            const active = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  position: "relative",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "14px 16px 13px",
                  background: "transparent",
                  border: "none",
                  borderBottom: active ? `2px solid ${C.clay}` : "2px solid transparent",
                  cursor: active ? "default" : "pointer",
                  outline: "none",
                  // Shift content up 1px so the 2px underline sits flush at container bottom
                  marginBottom: -1,
                }}
                aria-selected={active}
                role="tab"
              >
                {/* Active dot */}
                {active && (
                  <span
                    style={{
                      height: 6,
                      width: 6,
                      borderRadius: 999,
                      background: C.clay,
                      flexShrink: 0,
                    }}
                  />
                )}
                {/* Label */}
                <span
                  style={{
                    font: `700 11px/1 ${MONO}`,
                    letterSpacing: "0.14em",
                    textTransform: "uppercase",
                    color: active ? C.clay : C.muted,
                    transition: "color 0.15s ease",
                  }}
                >
                  {tab.label}
                </span>
                {/* Separator dot */}
                <span
                  style={{
                    font: `400 10px/1 ${MONO}`,
                    color: active ? C.clay : C.faint,
                    opacity: 0.6,
                  }}
                >
                  ·
                </span>
                {/* Sublabel */}
                <span
                  style={{
                    font: `400 11px/1 ${SANS}`,
                    color: active ? C.clay : C.muted,
                    transition: "color 0.15s ease",
                    opacity: active ? 0.85 : 0.7,
                  }}
                >
                  {tab.sublabel}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* ACTIVE VIEW                                                         */}
      {/* Each case renders its own full-page scaffold (minHeight 100vh, etc) */}
      {/* ------------------------------------------------------------------ */}
      {activeTab === "case1" ? <Case1Invariant /> : <Dashboard />}
    </div>
  );
}
