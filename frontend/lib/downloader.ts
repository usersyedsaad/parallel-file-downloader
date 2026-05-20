import type { ChunkState, DownloadMode, InspectResult } from "./types";

const API_BASE = "";

export async function inspectFile(
  url: string,
  numChunks: number,
): Promise<InspectResult> {
  const res = await fetch(`${API_BASE}/api/inspect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, num_chunks: numChunks }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { detail?: string }).detail || `Inspect failed (${res.status})`,
    );
  }
  return res.json();
}

function chunkByteLength(start: number, end: number): number {
  return end - start + 1;
}

export function initChunkStates(inspect: InspectResult): ChunkState[] {
  return inspect.chunks.map((c) => ({
    ...c,
    status: "pending",
    loaded: 0,
    total: chunkByteLength(c.start, c.end),
  }));
}

async function fetchChunkWithProgress(
  url: string,
  chunk: ChunkState,
  onProgress: (index: number, loaded: number) => void,
): Promise<Uint8Array> {
  const res = await fetch(`${API_BASE}/api/chunk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      start: chunk.start,
      end: chunk.end,
      chunk_index: chunk.index,
    }),
  });

  if (!res.ok) {
    throw new Error(`Chunk ${chunk.index} failed (${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress(chunk.index, buf.byteLength);
    return buf;
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(chunk.index, loaded);
    }
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const part of chunks) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface BatchResult {
  index: number;
  start: number;
  end: number;
  status: "done" | "failed";
  size: number;
  error: string | null;
  data_base64: string | null;
}

export async function downloadViaBackendBatch(
  url: string,
  chunks: ChunkState[],
  mode: DownloadMode,
  onChunkUpdate: (index: number, patch: Partial<ChunkState>) => void,
): Promise<void> {
  const skipIndices = chunks
    .filter((c) => c.status === "done")
    .map((c) => c.index);

  const pending = chunks.filter((c) => c.status !== "done");
  pending.forEach((c) => {
    onChunkUpdate(c.index, { status: "downloading", loaded: 0, error: undefined });
  });

  const res = await fetch(`${API_BASE}/api/chunks/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      chunks: pending.map((c) => ({
        index: c.index,
        start: c.start,
        end: c.end,
      })),
      mode,
      skip_indices: skipIndices,
    }),
  });

  if (!res.ok) {
    pending.forEach((c) =>
      onChunkUpdate(c.index, {
        status: "failed",
        error: `Batch download failed (${res.status})`,
      }),
    );
    throw new Error(`Batch download failed (${res.status})`);
  }

  const payload = (await res.json()) as { results: BatchResult[] };

  for (const result of payload.results) {
    if (result.status === "done" && result.data_base64) {
      const data = base64ToBytes(result.data_base64);
      onChunkUpdate(result.index, {
        status: "done",
        loaded: data.byteLength,
        total: data.byteLength,
        data,
        error: undefined,
      });
    } else {
      onChunkUpdate(result.index, {
        status: "failed",
        error: result.error || "Unknown error",
      });
    }
  }
}

export async function downloadSequentialClient(
  url: string,
  chunks: ChunkState[],
  onChunkUpdate: (index: number, patch: Partial<ChunkState>) => void,
): Promise<void> {
  const queue = chunks.filter((c) => c.status !== "done");

  for (const chunk of queue) {
    onChunkUpdate(chunk.index, {
      status: "downloading",
      loaded: 0,
      error: undefined,
    });
    try {
      const data = await fetchChunkWithProgress(url, chunk, (index, loaded) => {
        onChunkUpdate(index, { loaded });
      });
      onChunkUpdate(chunk.index, {
        status: "done",
        loaded: data.byteLength,
        total: data.byteLength,
        data,
      });
    } catch (err) {
      onChunkUpdate(chunk.index, {
        status: "failed",
        error: err instanceof Error ? err.message : "Download failed",
      });
    }
  }
}

export async function downloadParallelClient(
  url: string,
  chunks: ChunkState[],
  onChunkUpdate: (index: number, patch: Partial<ChunkState>) => void,
): Promise<void> {
  const queue = chunks.filter((c) => c.status !== "done");

  await Promise.all(
    queue.map(async (chunk) => {
      onChunkUpdate(chunk.index, {
        status: "downloading",
        loaded: 0,
        error: undefined,
      });
      try {
        const data = await fetchChunkWithProgress(url, chunk, (index, loaded) => {
          onChunkUpdate(index, { loaded });
        });
        onChunkUpdate(chunk.index, {
          status: "done",
          loaded: data.byteLength,
          total: data.byteLength,
          data,
        });
      } catch (err) {
        onChunkUpdate(chunk.index, {
          status: "failed",
          error: err instanceof Error ? err.message : "Download failed",
        });
      }
    }),
  );
}

export function mergeAndDownload(
  chunks: ChunkState[],
  filename: string,
  contentType: string | null,
): void {
  const ordered = [...chunks].sort((a, b) => a.index - b.index);
  const missing = ordered.find((c) => !c.data || c.status !== "done");
  if (missing) {
    throw new Error(`Chunk ${missing.index} is not ready`);
  }

  const totalSize = ordered.reduce((sum, c) => sum + (c.data?.byteLength ?? 0), 0);
  const merged = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of ordered) {
    merged.set(chunk.data!, offset);
    offset += chunk.data!.byteLength;
  }

  const blob = new Blob([merged], {
    type: contentType || "application/octet-stream",
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(objectUrl);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s`;
}
