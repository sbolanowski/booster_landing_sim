"""Bounded drop-oldest dual-format (MessagePack binary + JSON) WebSocket fan-out hub."""

from __future__ import annotations

import asyncio
import contextlib
import json
from typing import Final

import msgpack
import websockets

_RECONNECT_BACKOFF_S: Final[float] = 1.0


class StreamHub:
    """Subscribes to a single upstream WebSocket stream and fans out to browser clients.

    Supports both compact binary **MessagePack** subscribers (`binary=True`) and standard
    JSON text subscribers (`binary=False`), using bounded drop-oldest queues so slow
    clients never stall upstream physics or saturate CPU.
    """

    def __init__(self, upstream_ws_url: str, queue_size: int) -> None:
        """Initialize the dual-format fan-out hub."""
        self._upstream_ws_url = upstream_ws_url
        self._queue_size = queue_size
        self._text_subscribers: set[asyncio.Queue[str]] = set()
        self._binary_subscribers: set[asyncio.Queue[bytes]] = set()
        self._latest_text: str | None = None
        self._latest_binary: bytes | None = None
        self._last_json_bytes: int = 0
        self._last_msgpack_bytes: int = 0
        self._frames_relayed: int = 0
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    def start(self) -> None:
        """Start the background upstream relay coroutine."""
        if self._task is not None and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._relay_loop())

    async def stop(self) -> None:
        """Cancel and await the upstream relay coroutine."""
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task
            self._task = None

    def subscribe(self) -> asyncio.Queue[str]:
        """Register a JSON text WebSocket subscriber and seed with latest message."""
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=self._queue_size)
        if self._latest_text is not None:
            queue.put_nowait(self._latest_text)
        elif self._latest_binary is not None:
            decoded = msgpack.unpackb(self._latest_binary, raw=False)
            text = json.dumps(decoded)
            self._latest_text = text
            queue.put_nowait(text)
        self._text_subscribers.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue[str]) -> None:
        """Remove a disconnected JSON subscriber queue."""
        self._text_subscribers.discard(queue)

    def subscribe_binary(self) -> asyncio.Queue[bytes]:
        """Register a compact binary MessagePack subscriber and seed with latest frame."""
        queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=self._queue_size)
        if self._latest_binary is not None:
            queue.put_nowait(self._latest_binary)
        elif self._latest_text is not None:
            packed = msgpack.packb(json.loads(self._latest_text), use_bin_type=True)
            self._latest_binary = packed
            queue.put_nowait(packed)
        self._binary_subscribers.add(queue)
        return queue

    def unsubscribe_binary(self, queue: asyncio.Queue[bytes]) -> None:
        """Remove a disconnected binary MessagePack subscriber queue."""
        self._binary_subscribers.discard(queue)

    def stats(self) -> dict[str, object]:
        """Return live fan-out client counts and MessagePack compression ratio."""
        ratio = (
            round(self._last_msgpack_bytes / self._last_json_bytes, 3)
            if self._last_json_bytes > 0 and self._last_msgpack_bytes > 0
            else 0.0
        )
        return {
            "text_clients": len(self._text_subscribers),
            "binary_clients": len(self._binary_subscribers),
            "frames_relayed": self._frames_relayed,
            "last_json_bytes": self._last_json_bytes,
            "last_msgpack_bytes": self._last_msgpack_bytes,
            "msgpack_size_ratio": ratio,
        }

    def publish_local(self, payload: dict[str, object]) -> None:
        """Broadcast a locally produced dictionary (used in tests or in-process mode)."""
        raw_text = json.dumps(payload)
        raw_bin = msgpack.packb(payload, use_bin_type=True)
        self._last_json_bytes = len(raw_text.encode("utf-8"))
        self._last_msgpack_bytes = len(raw_bin)
        self._fan_out(raw_text=raw_text, raw_binary=raw_bin)

    def _broadcast_from_binary(self, raw_binary: bytes) -> None:
        """Fan out an upstream binary MessagePack payload, decoding JSON only if needed."""
        self._last_msgpack_bytes = len(raw_binary)
        raw_text: str | None = None
        if self._text_subscribers:
            obj = msgpack.unpackb(raw_binary, raw=False)
            raw_text = json.dumps(obj)
            self._last_json_bytes = len(raw_text.encode("utf-8"))
        self._fan_out(raw_text=raw_text, raw_binary=raw_binary)

    def _broadcast_from_text(self, raw_text: str) -> None:
        """Fan out an upstream JSON text payload, encoding MessagePack only if needed."""
        self._last_json_bytes = len(raw_text.encode("utf-8"))
        raw_binary: bytes | None = None
        if self._binary_subscribers:
            raw_binary = msgpack.packb(json.loads(raw_text), use_bin_type=True)
            self._last_msgpack_bytes = len(raw_binary)
        self._fan_out(raw_text=raw_text, raw_binary=raw_binary)

    def _fan_out(self, raw_text: str | None, raw_binary: bytes | None) -> None:
        """Push frames to active subscriber queues with drop-oldest backpressure."""
        self._frames_relayed += 1
        if raw_text is not None:
            self._latest_text = raw_text
            for queue in list(self._text_subscribers):
                if queue.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        queue.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    queue.put_nowait(raw_text)

        if raw_binary is not None:
            self._latest_binary = raw_binary
            for bq in list(self._binary_subscribers):
                if bq.full():
                    with contextlib.suppress(asyncio.QueueEmpty):
                        bq.get_nowait()
                with contextlib.suppress(asyncio.QueueFull):
                    bq.put_nowait(raw_binary)

    async def _relay_loop(self) -> None:
        """Maintain a resilient connection to the upstream `sim_core` WebSocket."""
        while not self._stop_event.is_set():
            try:
                async with websockets.connect(
                    self._upstream_ws_url,
                    max_size=None,
                    ping_interval=15.0,
                    ping_timeout=15.0,
                ) as ws:
                    async for message in ws:
                        if self._stop_event.is_set():
                            break
                        if isinstance(message, bytes):
                            self._broadcast_from_binary(message)
                        else:
                            self._broadcast_from_text(message)
            except asyncio.CancelledError:
                raise
            except Exception:
                await asyncio.sleep(_RECONNECT_BACKOFF_S)
