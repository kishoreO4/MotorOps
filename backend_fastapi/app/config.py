from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List


def load_dotenv_file(env_path: Path) -> None:
    """Lightweight .env loader (avoids extra runtime dependency)."""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_ROOT_DIR = Path(__file__).resolve().parents[2]
load_dotenv_file(_ROOT_DIR / "backend_fastapi" / ".env")
load_dotenv_file(_ROOT_DIR / "backend" / ".env")


@dataclass
class Settings:
    port: int = int(os.getenv("FASTAPI_PORT", "8000"))
    cors_origins: List[str] = field(
        default_factory=lambda: [
            o.strip()
            for o in os.getenv(
                "CORS_ORIGIN",
                "http://localhost:5173,http://localhost:4000,http://127.0.0.1:5173",
            ).split(",")
            if o.strip()
        ]
    )
    jwt_secret: str = os.getenv("JWT_SECRET", "").strip() or "motorops-dev-local-jwt-secret-change-me"
    hardware_device_key: str = os.getenv("HARDWARE_DEVICE_KEY", "").strip()

    # Centralized Database & Cloud Provider Selection
    db_provider: str = os.getenv("DB_PROVIDER", "local").strip().lower()
    cloud_sync_providers: List[str] = field(
        default_factory=lambda: [
            p.strip().lower()
            for p in os.getenv("CLOUD_SYNC_PROVIDERS", "").split(",")
            if p.strip()
        ]
    )

    local_db_path: str = os.getenv(
        "LOCAL_DB_PATH",
        str(_ROOT_DIR / "backend_fastapi" / "data" / "motorops_fastapi.db"),
    )
    offline_queue_path: str = os.getenv(
        "OFFLINE_QUEUE_PATH",
        str(_ROOT_DIR / "backend_fastapi" / "data" / "offline_queue.json"),
    )
    ota_storage_dir: str = os.getenv(
        "OTA_STORAGE_DIR",
        str(_ROOT_DIR / "backend_fastapi" / "ota_releases"),
    )

    # MySQL
    mysql_host: str = os.getenv("MYSQL_HOST", "127.0.0.1")
    mysql_port: int = int(os.getenv("MYSQL_PORT", "3306"))
    mysql_user: str = os.getenv("MYSQL_USER", "motorops")
    mysql_password: str = os.getenv("MYSQL_PASSWORD", "")
    mysql_database: str = os.getenv("MYSQL_DATABASE", "motorops")

    # Supabase
    supabase_url: str = os.getenv("SUPABASE_URL", "").rstrip("/")
    supabase_service_role_key: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")

    # Firebase Realtime Database / Firestore REST
    firebase_database_url: str = os.getenv("FIREBASE_DATABASE_URL", "").rstrip("/")
    firebase_auth_token: str = os.getenv("FIREBASE_AUTH_SECRET", "")

    # Google Sheets
    google_sheets_spreadsheet_id: str = os.getenv("GOOGLE_SHEETS_SPREADSHEET_ID", "")
    google_service_account_json: str = os.getenv("GOOGLE_SERVICE_ACCOUNT_JSON", "")

    # MQTT & Serial
    mqtt_enabled: bool = os.getenv("MQTT_ENABLED", "false").lower() == "true"
    mqtt_broker_host: str = os.getenv("MQTT_BROKER_HOST", "127.0.0.1")
    mqtt_broker_port: int = int(os.getenv("MQTT_BROKER_PORT", "1883"))
    mqtt_username: str = os.getenv("MQTT_USERNAME", "")
    mqtt_password: str = os.getenv("MQTT_PASSWORD", "")
    mqtt_topic_prefix: str = os.getenv("MQTT_TOPIC_PREFIX", "motorops")

    serial_enabled: bool = os.getenv("SERIAL_ENABLED", "false").lower() == "true"
    serial_port: str = os.getenv("SERIAL_PORT", "")
    serial_baudrate: int = int(os.getenv("SERIAL_BAUDRATE", "115200"))

    def as_redacted_summary(self) -> Dict[str, object]:
        return {
            "db_provider": self.db_provider,
            "cloud_sync_providers": self.cloud_sync_providers,
            "mysql_configured": bool(self.mysql_host and self.mysql_database and self.mysql_user),
            "supabase_configured": bool(self.supabase_url and self.supabase_service_role_key),
            "firebase_configured": bool(self.firebase_database_url),
            "google_sheets_configured": bool(
                self.google_sheets_spreadsheet_id and self.google_service_account_json
            ),
            "mqtt_enabled": self.mqtt_enabled,
            "serial_enabled": self.serial_enabled,
        }


settings = Settings()
