# app/core/config.py
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List

class Settings(BaseSettings):
    # Tell pydantic-settings where to read env vars from
    model_config = SettingsConfigDict(env_file=".env", extra="forbid")

    # --- App ---
    ENV: str = "dev"
    APP_NAME: str = "Resolution Bingo"
    DEBUG: bool = True

    # --- Database ---
    DATABASE_URL: str

    # --- Auth / Security ---
    JWT_SECRET_KEY: str = Field(min_length=16)
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 14

    # --- Cookies ---
    COOKIE_DOMAIN: str = "localhost"
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"  # keep string for now; we can restrict later

    # --- CSRF ---
    CSRF_SECRET_KEY: str = Field(min_length=16)
    CSRF_TOKEN_EXPIRE_MINUTES: int = 60

    # --- CORS ---
    # easiest: comma-separated list in .env, e.g. "http://localhost:5173"
    CORS_ORIGINS: str = "http://localhost:5173"

    @property
    def cors_origins_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

settings = Settings()
