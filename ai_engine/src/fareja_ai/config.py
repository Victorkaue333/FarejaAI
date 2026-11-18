"""Configuração lida do ambiente (ai_engine/.env). Sem valor padrão para endereço, modelo ou token."""

from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    ollama_base_url: str
    ollama_model: str = Field(min_length=1)
    ollama_embed_model: str = Field(min_length=1)
    txtai_index_path: Path
    ai_internal_token: SecretStr = Field(min_length=32)

    ollama_chat_timeout_s: float = 120.0
    ollama_embed_timeout_s: float = 60.0
    ollama_health_timeout_s: float = 3.0
    # Contexto fixo para o modelo de chat; o prompt é limitado bem abaixo disso.
    ollama_num_ctx: int = 8192
    low_confidence_threshold: float = Field(default=0.6, ge=0, le=1)
    # Prompt de sistema: "legacy" (SYSTEM fixo + políticas) até a medição ao vivo; "universal" = template
    # universal@N com o contexto da organização (prompting/). Toda execução carimba a versão em prompt_meta.
    prompt_template: Literal["legacy", "universal"] = "legacy"
    # Indexa os playbooks em segundo plano ao subir (senão só no 1º suggest-reply). Falha não impede o boot.
    index_playbooks_on_startup: bool = True
    log_level: str = "INFO"

    @field_validator("ollama_base_url")
    @classmethod
    def _http_url(cls, v: str) -> str:
        if not v.startswith(("http://", "https://")):
            raise ValueError("OLLAMA_BASE_URL deve começar com http:// ou https://")
        return v.rstrip("/")
