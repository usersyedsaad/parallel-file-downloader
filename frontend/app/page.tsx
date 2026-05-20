"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChunkCard } from "@/components/ChunkCard";
import { ProgressBar } from "@/components/ProgressBar";
import {
  downloadParallelClient,
  downloadSequentialClient,
  downloadViaBackendBatch,
  formatBytes,
  formatDuration,
  initChunkStates,
  inspectFile,
  mergeAndDownload,
} from "@/lib/downloader";
import type { ChunkState, DownloadMode, InspectResult } from "@/lib/types";

type Phase = "idle" | "inspecting" | "ready" | "downloading" | "merging" | "done" | "error";

export default function HomePage() {
  const [url, setUrl] = useState("");
  const [numChunks, setNumChunks] = useState(4);
  const [mode, setMode] = useState<DownloadMode>("parallel");
  const [useBackendParallel, setUseBackendParallel] = useState(true);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [inspect, setInspect] = useState<InspectResult | null>(null);
  const [chunks, setChunks] = useState<ChunkState[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const updateChunk = useCallback((index: number, patch: Partial<ChunkState>) => {
    setChunks((prev) =>
      prev.map((c) => (c.index === index ? { ...c, ...patch } : c)),
    );
  }, []);

  useEffect(() => {
    if (phase === "downloading" && startedAt) {
      timerRef.current = setInterval(() => {
        setElapsed((Date.now() - startedAt) / 1000);
      }, 500);
      return () => {
        if (timerRef.current) clearInterval(timerRef.current);
      };
    }
    if (timerRef.current) clearInterval(timerRef.current);
    return undefined;
  }, [phase, startedAt]);

  const totals = useMemo(() => {
    const totalBytes = inspect?.size ?? 0;
    const loadedBytes = chunks.reduce((sum, c) => sum + c.loaded, 0);
    const percent = totalBytes > 0 ? (loadedBytes / totalBytes) * 100 : 0;
    const speed = elapsed > 0 ? loadedBytes / elapsed : 0;
    const remaining = Math.max(0, totalBytes - loadedBytes);
    const eta = speed > 0 ? remaining / speed : Infinity;
    const allDone = chunks.length > 0 && chunks.every((c) => c.status === "done");
    const anyFailed = chunks.some((c) => c.status === "failed");
    return { totalBytes, loadedBytes, percent, speed, eta, allDone, anyFailed };
  }, [chunks, inspect, elapsed]);

  const handleInspect = async () => {
    setError(null);
    setPhase("inspecting");
    try {
      const result = await inspectFile(url.trim(), numChunks);
      setInspect(result);
      setChunks(initChunkStates(result));
      setPhase("ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Inspect failed");
      setPhase("error");
    }
  };

  const runDownload = async (resume: boolean) => {
    if (!inspect) return;
    setError(null);
    setPhase("downloading");
    if (!resume) {
      setStartedAt(Date.now());
      setElapsed(0);
    } else if (!startedAt) {
      setStartedAt(Date.now());
    }

    try {
      if (mode === "sequential") {
        await downloadSequentialClient(inspect.url, chunks, updateChunk);
      } else if (useBackendParallel) {
        await downloadViaBackendBatch(
          inspect.url,
          chunks,
          "parallel",
          updateChunk,
        );
      } else {
        await downloadParallelClient(inspect.url, chunks, updateChunk);
      }

      setPhase("ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Download failed");
      setPhase("error");
    }
  };

  const handleStart = () => runDownload(false);

  const handleRetry = () => runDownload(true);

  const handleMerge = () => {
    if (!inspect) return;
    try {
      setPhase("merging");
      mergeAndDownload(chunks, inspect.filename, inspect.content_type);
      setPhase("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Merge failed");
      setPhase("error");
    }
  };

  const handleReset = () => {
    setInspect(null);
    setChunks([]);
    setPhase("idle");
    setError(null);
    setStartedAt(null);
    setElapsed(0);
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-8 px-4 py-10">
      <header className="space-y-2">
        <p className="text-sm uppercase tracking-widest text-accent">
          Parallel File Downloader
        </p>
        <h1 className="text-3xl font-bold tracking-tight">
          Range-based chunked downloads
        </h1>
        <p className="max-w-2xl text-muted">
          Inspect remote files via the FastAPI proxy, download byte-range chunks in
          parallel or sequential mode, resume failed chunks, and merge in your browser.
        </p>
      </header>

      <section className="space-y-4 rounded-xl border border-slate-700 bg-panel p-6 shadow-xl">
        <label className="block space-y-2">
          <span className="text-sm text-muted">File URL</span>
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/file.zip"
            className="w-full rounded-lg border border-slate-600 bg-surface px-4 py-3 outline-none ring-accent focus:ring-2"
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-2">
            <span className="text-sm text-muted">Number of chunks</span>
            <input
              type="number"
              min={1}
              max={64}
              value={numChunks}
              onChange={(e) => setNumChunks(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-600 bg-surface px-4 py-3"
            />
          </label>

          <label className="block space-y-2">
            <span className="text-sm text-muted">Download mode</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as DownloadMode)}
              className="w-full rounded-lg border border-slate-600 bg-surface px-4 py-3"
            >
              <option value="parallel">Parallel</option>
              <option value="sequential">Sequential</option>
            </select>
          </label>
        </div>

        {mode === "parallel" ? (
          <label className="flex items-center gap-2 text-sm text-muted">
            <input
              type="checkbox"
              checked={useBackendParallel}
              onChange={(e) => setUseBackendParallel(e.target.checked)}
              className="rounded"
            />
            Use backend asyncio batch (httpx parallel fetch)
          </label>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleInspect}
            disabled={!url.trim() || phase === "inspecting"}
            className="rounded-lg bg-accent px-5 py-2.5 font-medium text-white transition hover:bg-blue-600 disabled:opacity-50"
          >
            {phase === "inspecting" ? "Inspecting…" : "Inspect file"}
          </button>

          {inspect ? (
            <>
              <button
                type="button"
                onClick={handleStart}
                disabled={phase === "downloading"}
                className="rounded-lg bg-emerald-600 px-5 py-2.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Start download
              </button>
              {totals.anyFailed ? (
                <button
                  type="button"
                  onClick={handleRetry}
                  disabled={phase === "downloading"}
                  className="rounded-lg bg-amber-600 px-5 py-2.5 font-medium text-white hover:bg-amber-500 disabled:opacity-50"
                >
                  Resume failed chunks
                </button>
              ) : null}
              {totals.allDone ? (
                <button
                  type="button"
                  onClick={handleMerge}
                  className="rounded-lg border border-slate-500 px-5 py-2.5 font-medium hover:bg-slate-800"
                >
                  Merge &amp; save file
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleReset}
                className="rounded-lg border border-slate-600 px-5 py-2.5 text-muted hover:text-white"
              >
                Reset
              </button>
            </>
          ) : null}
        </div>

        {error ? (
          <p className="rounded-lg border border-danger/40 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        ) : null}

        {inspect &&
        inspect.chunks.length > 0 &&
        inspect.size / inspect.chunks.length > 4 * 1024 * 1024 ? (
          <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            Chunks may exceed Vercel&apos;s response limit (~4.5 MB each). Use more
            chunks or smaller files for reliable serverless downloads.
          </p>
        ) : null}

        {inspect ? (
          <div className="grid gap-2 rounded-lg border border-slate-700 bg-surface/60 p-4 text-sm">
            <p>
              <span className="text-muted">File:</span> {inspect.filename}
            </p>
            <p>
              <span className="text-muted">Size:</span> {formatBytes(inspect.size)}
            </p>
            <p>
              <span className="text-muted">Ranges:</span>{" "}
              {inspect.supports_ranges ? "supported" : "not supported"}
            </p>
            <p>
              <span className="text-muted">Chunks:</span> {inspect.chunks.length}
            </p>
          </div>
        ) : null}
      </section>

      {chunks.length > 0 ? (
        <section className="space-y-4 rounded-xl border border-slate-700 bg-panel p-6">
          <h2 className="text-lg font-semibold">Total progress</h2>
          <ProgressBar value={totals.percent} variant="total" />
          <div className="grid grid-cols-2 gap-3 text-sm text-muted sm:grid-cols-4">
            <div>
              <p className="text-xs uppercase">Downloaded</p>
              <p className="text-base text-white">
                {formatBytes(totals.loadedBytes)} / {formatBytes(totals.totalBytes)}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase">Speed</p>
              <p className="text-base text-white">{formatBytes(totals.speed)}/s</p>
            </div>
            <div>
              <p className="text-xs uppercase">ETA</p>
              <p className="text-base text-white">{formatDuration(totals.eta)}</p>
            </div>
            <div>
              <p className="text-xs uppercase">Elapsed</p>
              <p className="text-base text-white">{formatDuration(elapsed)}</p>
            </div>
          </div>

          <h2 className="pt-2 text-lg font-semibold">Per-chunk progress</h2>
          <div className="grid gap-3">
            {chunks.map((chunk) => (
              <ChunkCard key={chunk.index} chunk={chunk} />
            ))}
          </div>
        </section>
      ) : null}

      {phase === "done" ? (
        <p className="text-center text-success">Download complete — file saved.</p>
      ) : null}
    </main>
  );
}
