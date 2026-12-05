import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

SCHOOL_ERP_ENV = Path(
    os.environ.get(
        "SCHOOL_ERP_ENV",
        r"C:\Users\ASUS\OneDrive - QuantMatrix AI Solutions\Desktop\School\School_Erp\.env",
    )
)
BEDROCK_KEYS = {
    "AWS_BEDROCK_ACCESS_KEY_ID",
    "AWS_BEDROCK_SECRET_ACCESS_KEY",
    "AWS_BEDROCK_SESSION_TOKEN",
    "AWS_BEDROCK_REGION",
    "AWS_BEDROCK_MODEL_ID",
}


def load_school_erp_bedrock() -> None:
    """Read only the Bedrock keys already used by School ERP. Do not copy them."""
    if not SCHOOL_ERP_ENV.is_file():
        return
    for line in SCHOOL_ERP_ENV.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        key = key.strip()
        if key in BEDROCK_KEYS and value.strip() and not os.environ.get(key):
            os.environ[key] = value.strip()


load_school_erp_bedrock()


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
    openai_model: str = "gpt-4o-mini"
    openai_base_url: str = "https://api.openai.com/v1"
    aws_bedrock_access_key_id: str = ""
    aws_bedrock_secret_access_key: str = ""
    aws_bedrock_session_token: str = ""
    aws_bedrock_region: str = "ap-south-1"
    aws_bedrock_model_id: str = "global.anthropic.claude-sonnet-4-5-20250929-v1:0"

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
