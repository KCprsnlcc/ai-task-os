"""Application configuration loaded from environment variables."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="TUSK_", env_file=".env", extra="ignore")

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_issuer: str = ""  # e.g. https://<ref>.supabase.co/auth/v1
    supabase_jwks_url: str = ""  # full JWKS URL; derived from issuer if empty

    openrouter_api_key: str = ""
    openrouter_model: str = "openai/gpt-4o-mini"
    openrouter_base_url: str = "https://openrouter.ai/api/v1"

    agent_trust_edge: bool = False  # if True and private network, skip JWT re-verify
    max_turns: int = 10

    @property
    def jwks_url(self) -> str:
        if self.supabase_jwks_url:
            return self.supabase_jwks_url
        base = self.supabase_jwt_issuer.rstrip("/")
        return f"{base}/.well-known/jwks.json"


settings = Settings()
