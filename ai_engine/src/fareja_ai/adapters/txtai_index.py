"""Índice txtai único (BM25 + denso), conteúdo em SQLite WAL, persistido em TXTAI_INDEX_PATH.

Embeddings: classe Vectors própria que chama o Ollama (/api/embed). Sem litellm e sem modelo
do Hugging Face: se a classe não resolver, o txtai falha em vez de cair no all-MiniLM padrão.
Isolamento: todo chunk carrega `org`; ids são prefixados pela organização; filtros sempre por
parâmetro SQL, nunca interpolação.
"""

import os

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

import logging  # noqa: E402
import threading  # noqa: E402
from collections.abc import Callable  # noqa: E402
from dataclasses import dataclass  # noqa: E402
from pathlib import Path  # noqa: E402
from typing import Any, Literal  # noqa: E402

import numpy as np  # noqa: E402
from txtai import Embeddings  # noqa: E402
from txtai.vectors import Vectors  # noqa: E402

log = logging.getLogger("fareja_ai.index")

GLOBAL_ORG = "00000000-0000-0000-0000-000000000000"  # escopo dos playbooks versionados do AI Engine
EmbedFn = Callable[[list[str]], list[list[float]]]

# Costura entre o txtai (que instancia a classe pelo nome salvo no config.json) e o adaptador Ollama.
_embed: EmbedFn | None = None


class OllamaVectors(Vectors):  # type: ignore[misc]
    def loadmodel(self, path: str) -> None:
        return None

    def encode(self, data: list[Any], category: str | None = None) -> Any:
        if _embed is None:
            raise RuntimeError("embedder não configurado")
        arr = np.asarray(_embed([str(d) for d in data]), dtype=np.float32)
        norms = np.linalg.norm(arr, axis=1, keepdims=True)
        norms[norms == 0] = 1
        return arr / norms


@dataclass
class Chunk:
    org: str
    document_id: str
    document_version: int
    chunk_id: str
    kind: str
    collection: str
    text: str
    triggers: str = ""  # "|INTENT|OBJ|", usado só pelos playbooks


@dataclass
class Hit:
    document_id: str
    document_version: int
    chunk_id: str
    collection: str
    text: str
    score: float


# Consultas constantes; valores só por parâmetro.
_SELECT = "select id, text, document_id, document_version, chunk_id, collection, score from txtai "
SQL_SEARCH = _SELECT + "where similar(:q, :c) and org = :o limit :n"
SQL_SEARCH_COLLECTION = _SELECT + "where similar(:q, :c) and org = :o and collection = :col limit :n"
SQL_HAS_DOC = _SELECT + "where org = :o and document_id = :d and document_version = :v limit 1"
SQL_DOC = _SELECT + "where org = :o and document_id = :d limit 50"


def chunk_text(text: str, max_chars: int = 900) -> list[str]:
    parts: list[str] = []
    cur = ""
    for para in (p.strip() for p in text.split("\n\n")):
        if not para:
            continue
        if cur and len(cur) + len(para) + 2 > max_chars:
            parts.append(cur)
            cur = ""
        cur = f"{cur}\n\n{para}" if cur else para
        while len(cur) > max_chars:
            parts.append(cur[:max_chars])
            cur = cur[max_chars:]
    if cur:
        parts.append(cur)
    return parts


class KnowledgeIndex:
    def __init__(self, path: Path, embed_model: str, embed: EmbedFn) -> None:
        global _embed
        _embed = embed
        self.path = path
        self.embed_model = embed_model
        self.emb: Any = None
        self.state: Literal["loaded", "empty", "error"] = "empty"
        self.lock = threading.Lock()  # escritor único; leituras também passam aqui (txtai não é thread-safe)

    def _config(self) -> dict[str, Any]:
        return {
            "method": f"{OllamaVectors.__module__}.OllamaVectors",
            "path": self.embed_model,
            "content": True,
            "hybrid": True,
            "sqlite": {"wal": True},
            "fareja_version": 0,
        }

    def load(self) -> None:
        with self.lock:
            self._load()

    def _load(self) -> None:
        self.emb = None
        if not (self.path / "config.json").exists():
            self.state = "empty"
            return
        try:
            emb = Embeddings()
            emb.load(str(self.path))
        except Exception:
            log.exception("index load failed")
            self.state = "error"
            return
        if emb.config.get("path") != self.embed_model or not isinstance(emb.model, OllamaVectors):
            # Vetores de outro modelo não são comparáveis: não buscar em silêncio.
            log.error("index built with a different embedding model")
            self.state = "error"
            return
        self.emb = emb
        self.state = "loaded" if emb.count() else "empty"

    @property
    def version(self) -> str:
        return str(self.emb.config.get("fareja_version", 0)) if self.emb is not None else "0"

    def replace_documents(self, chunks_by_doc: dict[tuple[str, str], list[Chunk]]) -> int:
        """Substitui todos os chunks de cada (org, document_id) e salva. Falha → recarrega do disco."""
        if self.state == "error":
            raise RuntimeError("index em estado de erro")
        with self.lock:
            if self.emb is None:
                self.emb = Embeddings(self._config())
            try:
                for org, doc_id in chunks_by_doc:
                    old = self.emb.search(
                        "select id from txtai where org = :o and document_id = :d limit 10000",
                        parameters={"o": org, "d": doc_id},
                    )
                    if old:
                        self.emb.delete([r["id"] for r in old])
                rows = [
                    (f"{c.org}:{c.document_id}:{c.chunk_id}", {**c.__dict__}, None)
                    for chunks in chunks_by_doc.values()
                    for c in chunks
                ]
                if rows:
                    self.emb.upsert(rows)
                self.emb.config["fareja_version"] = int(self.emb.config.get("fareja_version", 0)) + 1
                self.emb.save(str(self.path))
            except Exception:
                # Fecha a instância parcial (descarta a transação SQLite aberta) e volta ao que está no disco.
                self.emb.close()
                self._load()
                raise
            self.state = "loaded" if self.emb.count() else "empty"
            return len(rows)

    def _rows(self, sql: str, params: dict[str, Any]) -> list[Hit]:
        with self.lock:
            if self.emb is None:
                return []
            if "c" in params:  # candidatos contados sob o lock: o índice pode mudar entre chamadas
                params = {**params, "c": max(self.emb.count(), 1)}
            rows = self.emb.search(sql, parameters=params)
        # Consulta sem similar() não tem score: vale 1.0 (seleção determinística).
        return [
            Hit(
                r["document_id"],
                int(r["document_version"]),
                r["chunk_id"],
                r["collection"],
                r["text"],
                1.0 if r.get("score") is None else float(r["score"]),
            )
            for r in rows
        ]

    def search(self, org: str, query: str, limit: int, collection: str | None = None) -> list[Hit]:
        # shortcut: candidatos = índice inteiro para o filtro por org não esvaziar orgs pequenas;
        # trocar por subíndice/ANN filtrado quando o índice passar de dezenas de milhares de chunks.
        if collection:
            return self._rows(
                SQL_SEARCH_COLLECTION,
                {"q": query, "c": 0, "o": org, "n": limit, "col": collection},
            )
        return self._rows(
            SQL_SEARCH,
            {"q": query, "c": 0, "o": org, "n": limit},
        )

    def has_document(self, org: str, document_id: str, version: int) -> bool:
        return bool(
            self._rows(
                SQL_HAS_DOC,
                {"o": org, "d": document_id, "v": version},
            )
        )

    def playbook_chunks(self, document_ids: list[str]) -> list[Hit]:
        hits: list[Hit] = []
        for doc_id in document_ids:
            hits += self._rows(
                SQL_DOC,
                {"o": GLOBAL_ORG, "d": doc_id},
            )
        return hits
