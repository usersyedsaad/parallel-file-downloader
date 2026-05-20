from __future__ import annotations

import asyncio
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field, HttpUrl

app = FastAPI(title="Parallel File Downloader API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DEFAULT_TIMEOUT = httpx.Timeout(120.0, connect=30.0)


class InspectRequest(BaseModel):
    url: HttpUrl
    num_chunks: int = Field(ge=1, le=64)


class ChunkSpec(BaseModel):
    index: int
    start: int
    end: int


class InspectResponse(BaseModel):
    url: str
    size: int
    supports_ranges: bool
    content_type: str | None
    filename: str
    chunks: list[ChunkSpec]


class ChunkDownloadRequest(BaseModel):
    url: HttpUrl
    start: int
    end: int
    chunk_index: int = Field(ge=0)


class ParallelDownloadRequest(BaseModel):
    url: HttpUrl
    chunks: list[ChunkSpec]
    mode: Literal["parallel", "sequential"] = "parallel"
    skip_indices: list[int] = Field(default_factory=list)


class ChunkResult(BaseModel):
    index: int
    start: int
    end: int
    status: Literal["done", "failed"]
    size: int = 0
    error: str | None = None
    data_base64: str | None = None


class ParallelDownloadResponse(BaseModel):
    results: list[ChunkResult]


def _filename_from_headers(url: str, content_disposition: str | None) -> str:
    if content_disposition and "filename=" in content_disposition:
        part = content_disposition.split("filename=", 1)[1].strip()
        return part.strip('"').strip("'") or "download.bin"
    path = str(url).split("?")[0].rstrip("/").split("/")[-1]
    return path if path and "." in path else "download.bin"


def _build_chunks(size: int, num_chunks: int) -> list[ChunkSpec]:
    if size <= 0:
        return [ChunkSpec(index=0, start=0, end=0)]
    chunk_size = max(1, (size + num_chunks - 1) // num_chunks)
    chunks: list[ChunkSpec] = []
    start = 0
    index = 0
    while start < size:
        end = min(start + chunk_size - 1, size - 1)
        chunks.append(ChunkSpec(index=index, start=start, end=end))
        start = end + 1
        index += 1
    return chunks


async def _head_metadata(client: httpx.AsyncClient, url: str) -> tuple[int, bool, str | None, str | None]:
    response = await client.head(url, follow_redirects=True)
    if response.status_code >= 400:
        response = await client.get(url, headers={"Range": "bytes=0-0"}, follow_redirects=True)

    if response.status_code >= 400:
        raise HTTPException(status_code=response.status_code, detail="Unable to access remote file")

    content_length = response.headers.get("content-length")
    accept_ranges = response.headers.get("accept-ranges", "").lower() == "bytes"
    content_type = response.headers.get("content-type")
    content_disposition = response.headers.get("content-disposition")

    size = int(content_length) if content_length and content_length.isdigit() else 0

    if size == 0:
        range_probe = await client.get(url, headers={"Range": "bytes=0-0"}, follow_redirects=True)
        cr = range_probe.headers.get("content-range", "")
        if "/" in cr:
            total = cr.split("/")[-1].strip()
            if total.isdigit():
                size = int(total)
        if size == 0 and range_probe.headers.get("content-length"):
            size = int(range_probe.headers["content-length"])
        accept_ranges = accept_ranges or range_probe.status_code == 206

    return size, accept_ranges, content_type, content_disposition


async def _fetch_range(url: str, start: int, end: int) -> bytes:
    headers = {"Range": f"bytes={start}-{end}"}
    async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT, follow_redirects=True) as client:
        response = await client.get(url, headers=headers)
        if response.status_code not in (200, 206):
            raise HTTPException(
                status_code=502,
                detail=f"Chunk fetch failed with status {response.status_code}",
            )
        return response.content


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/inspect", response_model=InspectResponse)
async def inspect_file(body: InspectRequest) -> InspectResponse:
    url = str(body.url)
    async with httpx.AsyncClient(timeout=DEFAULT_TIMEOUT, follow_redirects=True) as client:
        size, supports_ranges, content_type, content_disposition = await _head_metadata(client, url)

    if size <= 0:
        raise HTTPException(status_code=400, detail="Could not determine file size")

    if not supports_ranges:
        raise HTTPException(status_code=400, detail="Remote server does not support byte ranges (Accept-Ranges: bytes)")

    filename = _filename_from_headers(url, content_disposition)
    chunks = _build_chunks(size, body.num_chunks)

    return InspectResponse(
        url=url,
        size=size,
        supports_ranges=supports_ranges,
        content_type=content_type,
        filename=filename,
        chunks=chunks,
    )


@app.post("/api/chunk")
async def download_chunk(body: ChunkDownloadRequest) -> Response:
    data = await _fetch_range(str(body.url), body.start, body.end)
    return Response(
        content=data,
        media_type="application/octet-stream",
        headers={
            "X-Chunk-Index": str(body.chunk_index),
            "X-Chunk-Size": str(len(data)),
        },
    )


async def _download_one(url: str, chunk: ChunkSpec) -> ChunkResult:
    import base64

    try:
        data = await _fetch_range(url, chunk.start, chunk.end)
        encoded = base64.b64encode(data).decode("ascii")
        return ChunkResult(
            index=chunk.index,
            start=chunk.start,
            end=chunk.end,
            status="done",
            size=len(data),
            data_base64=encoded,
        )
    except Exception as exc:  # noqa: BLE001
        return ChunkResult(
            index=chunk.index,
            start=chunk.start,
            end=chunk.end,
            status="failed",
            error=str(exc),
        )


@app.post("/api/chunks/download", response_model=ParallelDownloadResponse)
async def download_chunks(body: ParallelDownloadRequest) -> ParallelDownloadResponse:
    url = str(body.url)
    skip = set(body.skip_indices)
    pending = [c for c in body.chunks if c.index not in skip]

    if not pending:
        return ParallelDownloadResponse(results=[])

    if body.mode == "parallel":
        tasks = [_download_one(url, chunk) for chunk in pending]
        results = await asyncio.gather(*tasks)
    else:
        results = []
        for chunk in pending:
            results.append(await _download_one(url, chunk))

    return ParallelDownloadResponse(results=list(results))
