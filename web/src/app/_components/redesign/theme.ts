// Bloodhound redesign — shared design tokens (light clay-monochrome).
//
// These mirror the Claude Design prototype (`Bloodhound Dashboard.dc.html`) 1:1.
// Every component in this folder pulls colors/fonts from here so the pixel-perfect
// values never drift. Only two hues carry meaning: CLAY (brand + attention +
// caught-bug) and GREEN (verified / healthy). Everything else is warm greyscale.

export const C = {
  // surfaces
  bg: "#F0EEE6", // page cream
  card: "#FBFAF7", // panel / card
  card2: "#F2EFE7", // inset, chips, code bg
  border: "#E4DFD3", // hairline
  border2: "#D8D2C4", // stronger divider / outline button
  hair: "#EFEBE0", // faint row divider inside the browser body

  // text
  ink: "#1A1915",
  muted: "#837F74",
  faint: "#B7AE9C",

  // signal — clay (brand + attention + caught bug)
  clay: "#CC785C",
  clayBg: "rgba(204,120,92,0.10)",
  clayBgSoft: "rgba(204,120,92,0.06)",
  clayBgStrong: "rgba(204,120,92,0.14)",
  clayBorder: "rgba(204,120,92,0.30)",
  clayBorder2: "rgba(204,120,92,0.40)",
  clayBorder3: "rgba(204,120,92,0.50)",
  clayRing: "rgba(204,120,92,0.12)",
  clayRingStrong: "rgba(204,120,92,0.16)",
  clayAuditBg: "rgba(204,120,92,0.08)",
  clayAuditBorder: "rgba(204,120,92,0.18)",

  // signal — green (verified / resolved / healthy)
  green: "#3F7D52",
  greenBg: "rgba(63,125,82,0.10)",
  greenBgSoft: "rgba(63,125,82,0.06)",
  greenBorder: "rgba(63,125,82,0.30)",
  greenBorder2: "rgba(63,125,82,0.40)",
  greenBorderSoft: "rgba(63,125,82,0.25)",
  greenRing: "rgba(63,125,82,0.12)",
} as const;

// next/font wires these CSS variables in layout.tsx. The prototype used the bare
// family names 'Geist' / 'Geist Mono'; we map to the optimized next/font vars.
export const SANS = "var(--font-geist-sans), system-ui, sans-serif";
export const MONO = "var(--font-geist-mono), ui-monospace, monospace";

/** Progressive reveal — matches the prototype's `reveal(shown, dim)`. */
export function reveal(shown: boolean, dim: boolean): React.CSSProperties {
  if (!shown) {
    return {
      transition: "opacity .5s ease, transform .5s ease",
      opacity: 0,
      transform: "translateY(10px)",
      pointerEvents: "none",
    };
  }
  return {
    transition: "opacity .5s ease, transform .5s ease",
    opacity: dim ? 0.6 : 1,
    transform: "none",
  };
}

/** Shared card shell used by every forensic panel. */
export const cardShell: React.CSSProperties = {
  background: C.card,
  border: `1px solid ${C.border}`,
  borderRadius: 14,
};

/** Eyebrow header row inside a card (dot + uppercase mono label). */
export const panelHeader: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  padding: "13px 18px",
  borderBottom: `1px solid ${C.border}`,
};

export const eyebrow: React.CSSProperties = {
  font: `600 11px/1 ${MONO}`,
  letterSpacing: "0.16em",
  textTransform: "uppercase",
  color: C.muted,
};
