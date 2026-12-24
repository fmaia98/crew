export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <div className="muted small">Collecting CPU history.</div>;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 300).toFixed(1)},${(35 - (Math.min(100, v) / 100) * 34).toFixed(1)}`).join(" ");
  return (
    <svg role="img" aria-label="CPU over the last hour" viewBox="0 0 300 36" preserveAspectRatio="none" className="spark">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
