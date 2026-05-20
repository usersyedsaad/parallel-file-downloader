import { ProgressBar } from "./ProgressBar";
import type { ChunkState } from "@/lib/types";
import { formatBytes } from "@/lib/downloader";

const statusStyles: Record<ChunkState["status"], string> = {
  pending: "text-slate-400",
  downloading: "text-accent",
  done: "text-success",
  failed: "text-danger",
};

interface ChunkCardProps {
  chunk: ChunkState;
}

export function ChunkCard({ chunk }: ChunkCardProps) {
  const percent =
    chunk.total > 0 ? (chunk.loaded / chunk.total) * 100 : chunk.status === "done" ? 100 : 0;

  return (
    <div className="rounded-lg border border-slate-700/80 bg-panel/80 p-3">
      <div className="mb-2 flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">
          Chunk {chunk.index + 1}{" "}
          <span className="text-muted">
            (bytes {chunk.start}–{chunk.end})
          </span>
        </span>
        <span className={`capitalize ${statusStyles[chunk.status]}`}>
          {chunk.status}
        </span>
      </div>
      <ProgressBar
        value={percent}
        label={`${formatBytes(chunk.loaded)} / ${formatBytes(chunk.total)}`}
        variant="chunk"
      />
      {chunk.error ? (
        <p className="mt-2 text-xs text-danger">{chunk.error}</p>
      ) : null}
    </div>
  );
}
