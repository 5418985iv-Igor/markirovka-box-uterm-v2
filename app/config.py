from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Ю-Терм. Маркировка"
    secret_key: str = "change-this-secret-key-in-production"
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 12

    database_url: str = "postgresql+psycopg2://markirovka:markirovka@db:5432/markirovka"

    admin_username: str = "admin"
    admin_password: str = "admin"
    admin_full_name: str = "Администратор"


settings = Settings()
