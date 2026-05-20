interface ProgressBarProps {
  value: number;
  label?: string;
  variant?: "default" | "chunk" | "total";
}

export function ProgressBar({
  value,
  label,
  variant = "default",
}: ProgressBarProps) {
  const clamped = Math.min(100, Math.max(0, value));
  const barClass =
    variant === "total"
      ? "bg-accent"
      : variant === "chunk"
        ? "bg-emerald-500"
        : "bg-sky-500";

  return (
    <div className="w-full">
      {label ? (
        <div className="mb-1 flex justify-between text-xs text-muted">
          <span>{label}</span>
          <span>{clamped.toFixed(0)}%</span>
        </div>
      ) : null}
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barClass}`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}
