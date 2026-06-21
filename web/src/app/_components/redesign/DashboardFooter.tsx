// Footer — mirrors the prototype's footer row.
import { C, SANS, MONO } from "./theme";

export function DashboardFooter() {
  return (
    <footer
      style={{
        marginTop: 26,
        paddingTop: 18,
        borderTop: `1px solid ${C.border}`,
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        font: `400 12px/1.5 ${SANS}`,
        color: C.muted,
      }}
    >
      <span>
        Sentry is the live oracle <em style={{ fontStyle: "normal" }}>and</em> the history DB the
        whole loop runs on.
      </span>
      <span style={{ marginLeft: "auto", fontFamily: MONO, fontSize: 11 }}>
        contracts: <span style={{ color: C.ink }}>@engine/contracts</span> · data:{" "}
        <span style={{ color: C.ink }}>21/fixtures</span>
      </span>
    </footer>
  );
}
