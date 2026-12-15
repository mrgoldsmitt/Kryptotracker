"""In-memory ring-buffer logging handler for Kryptotracker backend diagnostics."""

from __future__ import annotations

import logging
import os
import threading
import time
from collections import deque
from typing import Any, Deque, Dict, List, Optional

from backend.storage import get_base_dir


class MemoryLogHandler(logging.Handler):
    """Thread-safe ring buffer capturing backend log records for UI diagnostics."""

    def __init__(self, maxlen: int = 500):
        super().__init__()
        self._records: Deque[Dict[str, Any]] = deque(maxlen=maxlen)
        self._lock = threading.Lock()
        self._seq = 0

    def emit(self, record: logging.LogRecord) -> None:
        try:
            msg = self.format(record) if self.formatter else record.getMessage()
            if record.exc_info and not record.exc_text:
                formatter = self.formatter or logging.Formatter()
                exc_str = formatter.formatException(record.exc_info)
            else:
                exc_str = record.exc_text or ""

            with self._lock:
                self._seq += 1
                self._records.append(
                    {
                        "id": f"be-{self._seq}-{int(record.created * 1000)}",
                        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(record.created)),
                        "level": record.levelname,
                        "origin": "backend",
                        "source": record.name,
                        "message": record.getMessage() if not self.formatter else msg,
                        "details": exc_str or None,
                    }
                )
        except Exception:
            # Never raise from inside logging handler
            pass

    def get_entries(self, level: str = "ALL", limit: int = 200) -> List[Dict[str, Any]]:
        lvl = (level or "ALL").upper().strip()
        with self._lock:
            items = list(self._records)
        if lvl != "ALL":
            if lvl == "WARN_ERROR":
                items = [i for i in items if i["level"] in ("WARNING", "WARN", "ERROR", "CRITICAL")]
            else:
                items = [i for i in items if i["level"] == lvl]
        if limit > 0:
            items = items[-limit:]
        return list(reversed(items))

    def clear(self) -> None:
        with self._lock:
            self._records.clear()


_handler_instance: Optional[MemoryLogHandler] = None
_install_lock = threading.Lock()


def get_memory_log_handler() -> MemoryLogHandler:
    global _handler_instance
    with _install_lock:
        if _handler_instance is None:
            _handler_instance = MemoryLogHandler(maxlen=500)
        return _handler_instance


def install_backend_log_handler() -> MemoryLogHandler:
    handler = get_memory_log_handler()
    for logger_name in ("Kryptotracker", "uvicorn.error"):
        target = logging.getLogger(logger_name)
        if handler not in target.handlers:
            target.addHandler(handler)
        if target.level == logging.NOTSET or target.level > logging.INFO:
            target.setLevel(logging.INFO)
    return handler


def get_log_file_path() -> Optional[str]:
    candidate = os.path.join(get_base_dir(), "logs", "kryptotracker.log")
    return candidate if os.path.exists(candidate) else None
