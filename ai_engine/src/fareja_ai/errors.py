"""Erros como ProblemDetails (RFC 9457). Nunca expõe PII, segredo ou stack trace."""

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from fareja_ai.observability import request_id_var

PROBLEM_JSON = "application/problem+json"


class AIEngineError(Exception):
    def __init__(self, status: int, code: str, title: str, detail: str | None = None) -> None:
        super().__init__(code)
        self.status, self.code, self.title, self.detail = status, code, title, detail


def unavailable(code: str, detail: str) -> AIEngineError:
    return AIEngineError(503, code, "IA indisponível", detail)


def problem(
    status: int, code: str, title: str, detail: str | None = None, details: list[dict[str, Any]] | None = None
) -> JSONResponse:
    body: dict[str, Any] = {
        "type": f"https://fareja.ai/problems/{code.lower().replace('_', '-')}",
        "title": title,
        "status": status,
        "code": code,
        "requestId": request_id_var.get(),
    }
    if detail:
        body["detail"] = detail
    if details:
        body["details"] = details
    headers = {"WWW-Authenticate": "Bearer"} if status == 401 else None
    return JSONResponse(body, status_code=status, media_type=PROBLEM_JSON, headers=headers)


_HTTP_CODES = {401: "UNAUTHORIZED", 404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}


def install_handlers(app: FastAPI) -> None:
    @app.exception_handler(AIEngineError)
    async def _engine(_: Request, exc: AIEngineError) -> JSONResponse:
        return problem(exc.status, exc.code, exc.title, exc.detail)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Sem "input": ele carrega o texto da mensagem do contato.
        details = [
            {"loc": list(e.get("loc", ())), "type": e.get("type"), "msg": e.get("msg")} for e in exc.errors()
        ]
        return problem(422, "VALIDATION_ERROR", "Requisição inválida", details=details)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _HTTP_CODES.get(exc.status_code, f"HTTP_{exc.status_code}")
        return problem(exc.status_code, code, str(exc.detail))
