"""Logs JSON estruturados e propagação de X-Request-ID. Nunca registra corpo de requisição ou texto de mensagem."""

import json
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from contextvars import ContextVar

from fastapi import Request, Response

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

_EXTRA_KEYS = ("method", "path", "status", "duration_ms", "code", "attempt", "model", "count")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data: dict[str, object] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            "request_id": request_id_var.get(),
        }
        for key in _EXTRA_KEYS:
            if hasattr(record, key):
                data[key] = getattr(record, key)
        if record.exc_info and record.exc_info[0]:
            data["exc_type"] = record.exc_info[0].__name__
        return json.dumps(data, ensure_ascii=False)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger("fareja_ai")
    root.handlers = [handler]
    root.setLevel(level.upper())
    root.propagate = False


async def request_id_middleware(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    incoming = request.headers.get("x-request-id", "")
    # Aceita o id do backend só se for curto e imprimível, para não poluir log.
    rid = incoming if 0 < len(incoming) <= 128 and incoming.isprintable() else str(uuid.uuid4())
    token = request_id_var.set(rid)
    start = time.perf_counter()
    try:
        try:
            response = await call_next(request)
        except Exception:
            # Aqui, e não num handler global, para o 500 sair com requestId e X-Request-ID.
            logging.getLogger("fareja_ai.http").exception("unhandled error")
            from fareja_ai.errors import problem

            response = problem(500, "INTERNAL_ERROR", "Erro interno")
        response.headers["X-Request-ID"] = rid
        logging.getLogger("fareja_ai.http").info(
            "request",
            extra={
                "method": request.method,
                "path": request.url.path,
                "status": response.status_code,
                "duration_ms": int((time.perf_counter() - start) * 1000),
            },
        )
        return response
    finally:
        request_id_var.reset(token)
