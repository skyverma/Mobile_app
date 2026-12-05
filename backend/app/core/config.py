from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    shop_name: str = "DeZora Mobile"
    database_url: str = "sqlite:///./dezora.db"
    secret_key: str = "dezora-dev-secret-change-me"
    owner_username: str = "owner"
    owner_password: str = "dezora123"
    access_token_expire_minutes: int = 30
    max_login_attempts: int = 5
    lockout_minutes: int = 15
    openai_api_key: str = ""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
