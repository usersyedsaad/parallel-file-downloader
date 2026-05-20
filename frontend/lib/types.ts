export type ChunkStatus = "pending" | "downloading" | "done" | "failed";

export interface ChunkPlan {
  index: number;
  start: number;
  end: number;
}

export interface ChunkState extends ChunkPlan {
  status: ChunkStatus;
  loaded: number;
  total: number;
  data?: Uint8Array;
  error?: string;
}

export interface InspectResult {
  url: string;
  size: number;
  supports_ranges: boolean;
  content_type: string | null;
  filename: string;
  chunks: ChunkPlan[];
}

export type DownloadMode = "parallel" | "sequential";
