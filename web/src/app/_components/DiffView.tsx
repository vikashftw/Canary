// Renders a unified-diff string (from Resolution.fixDiff) as colored lines.
// Per the artifact-location decision, the diff travels INLINE in the contract,
// so the dashboard renders it directly with no disk read.

function lineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---"))
    return "text-muted";
  if (line.startsWith("@@")) return "text-violet";
  if (line.startsWith("+"))
    return "bg-emerald/10 text-emerald";
  if (line.startsWith("-"))
    return "bg-accent/10 text-accent";
  return "text-foreground/70";
}

export function DiffView({ diff }: { diff: string }) {
  const lines = diff.replace(/\n$/, "").split("\n");
  return (
    <pre className="overflow-x-auto rounded-lg border border-border bg-[#0a0d13] py-2 font-mono text-[12px] leading-relaxed">
      <code>
        {lines.map((line, i) => (
          <div key={i} className={`px-3 ${lineClass(line)}`}>
            {line || " "}
          </div>
        ))}
      </code>
    </pre>
  );
}
