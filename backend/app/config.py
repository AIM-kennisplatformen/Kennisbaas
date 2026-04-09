from functools import lru_cache
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    typedb_host: str = "typedb"
    typedb_port: int = 1729
    typedb_database_prefix: str = ""
    allowed_origins: str = "*"

    class Config:
        env_file = ".env"


@lru_cache()
def get_settings() -> Settings:
    return Settings()
