"""Cliente HTTP do Ollama local. Só fala com OLLAMA_BASE_URL; nunca baixa modelo (sem /api/pull)."""

import json
import re
from typing import Any, Protocol

import httpx

from fareja_ai.config import Settings


class OllamaUnavailable(Exception):
    """Ollama não respondeu (conexão recusada, timeout, erro 5xx)."""


class ModelUnavailable(Exception):
    """O modelo pedido não está instalado no Ollama."""


class InvalidModelOutput(Exception):
    """O modelo respondeu algo que não é o JSON pedido."""


_THINK = re.compile(r"<think>.*?</think>", re.DOTALL)


def has_model(installed: list[str], name: str) -> bool:
    return name in installed or (":" not in name and f"{name}:latest" in installed)


class LLM(Protocol):
    def list_models(self) -> list[str]: ...
    def chat_json(
        self, system: str, user: str, schema: dict[str, Any], temperature: float
    ) -> dict[str, Any]: ...
    def embed(self, texts: list[str]) -> list[list[float]]: ...


class OllamaClient:
    def __init__(self, settings: Settings) -> None:
        self.s = settings
        self.http = httpx.Client(base_url=settings.ollama_base_url, timeout=settings.ollama_chat_timeout_s)

    def _post(self, path: str, body: dict[str, Any], timeout: float) -> dict[str, Any]:
        try:
            r = self.http.post(path, json=body, timeout=timeout)
        except httpx.HTTPError as e:
            raise OllamaUnavailable(type(e).__name__) from None
        if r.status_code == 404:
            raise ModelUnavailable(str(body.get("model")))
        if r.status_code >= 400:
            raise OllamaUnavailable(f"HTTP {r.status_code}")
        try:
            data: dict[str, Any] = r.json()
        except ValueError:
            raise OllamaUnavailable("resposta não JSON") from None
        return data

    def list_models(self) -> list[str]:
        try:
            r = self.http.get("/api/tags", timeout=self.s.ollama_health_timeout_s)
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise OllamaUnavailable(type(e).__name__) from None
        try:
            return [m["name"] for m in r.json().get("models", [])]
        except (ValueError, KeyError, AttributeError):
            raise OllamaUnavailable("resposta não JSON") from None

    def chat_json(self, system: str, user: str, schema: dict[str, Any], temperature: float) -> dict[str, Any]:
        body = {
            "model": self.s.ollama_model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "format": schema,
            "stream": False,
            "think": False,  # qwen3: desliga o raciocínio; o <think> residual é removido abaixo
            "options": {"temperature": temperature, "num_ctx": self.s.ollama_num_ctx},
        }
        data = self._post("/api/chat", body, self.s.ollama_chat_timeout_s)
        content = _THINK.sub("", data.get("message", {}).get("content", "")).strip()
        try:
            parsed = json.loads(content)
        except json.JSONDecodeError:
            raise InvalidModelOutput("json") from None
        if not isinstance(parsed, dict):
            raise InvalidModelOutput("not an object")
        return parsed

    def embed(self, texts: list[str]) -> list[list[float]]:
        body = {"model": self.s.ollama_embed_model, "input": texts}
        data = self._post("/api/embed", body, self.s.ollama_embed_timeout_s)
        vectors: list[list[float]] = data.get("embeddings", [])
        if len(vectors) != len(texts):
            raise OllamaUnavailable("embeddings incompletos")
        return vectors
