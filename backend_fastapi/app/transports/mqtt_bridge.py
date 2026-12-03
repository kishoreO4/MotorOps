from __future__ import annotations

import json
import threading
from typing import Any, Callable, Dict, Optional

import paho.mqtt.client as mqtt


class MqttBridge:
    """Modular MQTT transport supporting telemetry ingestion and device command/OTA publishing."""

    def __init__(
        self,
        host: str,
        port: int = 1883,
        username: str = "",
        password: str = "",
        topic_prefix: str = "motorops",
        on_telemetry: Optional[Callable[[Dict[str, Any]], None]] = None,
        on_ota_progress: Optional[Callable[[str, Dict[str, Any]], None]] = None,
    ) -> None:
        self.host = host
        self.port = port
        self.username = username
        self.password = password
        self.topic_prefix = topic_prefix.strip("/")
        self.on_telemetry = on_telemetry
        self.on_ota_progress = on_ota_progress
        self._client: Optional[mqtt.Client] = None
        self.connected = False
        self.last_error: Optional[str] = None
        self._lock = threading.RLock()

    def start(self) -> bool:
        try:
            client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
            if self.username:
                client.username_pw_set(self.username, self.password)

            def _on_connect(cl: mqtt.Client, _ud: Any, _flags: Any, rc: Any, _props: Any = None) -> None:
                self.connected = rc == 0
                if self.connected:
                    cl.subscribe(f"{self.topic_prefix}/+/telemetry")
                    cl.subscribe(f"{self.topic_prefix}/+/ota/progress")

            def _on_disconnect(_cl: Any, _ud: Any, _flags: Any, _rc: Any, _props: Any = None) -> None:
                self.connected = False

            def _on_message(_cl: Any, _ud: Any, msg: mqtt.MQTTMessage) -> None:
                self.handle_incoming_message(msg.topic, msg.payload.decode("utf-8", errors="ignore"))

            client.on_connect = _on_connect
            client.on_disconnect = _on_disconnect
            client.on_message = _on_message
            client.connect_async(self.host, self.port, keepalive=30)
            client.loop_start()
            self._client = client
            return True
        except Exception as exc:
            self.last_error = str(exc)
            self.connected = False
            return False

    def stop(self) -> None:
        with self._lock:
            if self._client is not None:
                try:
                    self._client.loop_stop()
                    self._client.disconnect()
                except Exception:
                    pass
                self._client = None
            self.connected = False

    def handle_incoming_message(self, topic: str, raw_payload: str) -> Optional[str]:
        try:
            payload = json.loads(raw_payload)
        except json.JSONDecodeError:
            return None
        parts = topic.strip("/").split("/")
        if len(parts) >= 3 and parts[-1] == "telemetry" and self.on_telemetry:
            payload.setdefault("system_id", parts[1])
            payload.setdefault("transport", "MQTT")
            self.on_telemetry(payload)
            return "telemetry"
        if len(parts) >= 4 and parts[-2:] == ["ota", "progress"] and self.on_ota_progress:
            device_id = parts[1]
            self.on_ota_progress(device_id, payload)
            return "ota_progress"
        return None

    def publish_command(self, target_id: str, command: Dict[str, Any], channel: str = "commands") -> bool:
        topic = f"{self.topic_prefix}/{target_id}/{channel}"
        data = json.dumps(command)
        if self._client is not None and self.connected:
            info = self._client.publish(topic, data, qos=1)
            return info.rc == mqtt.MQTT_ERR_SUCCESS
        return False

    def status(self) -> Dict[str, Any]:
        return {
            "enabled": self._client is not None,
            "connected": self.connected,
            "broker": f"{self.host}:{self.port}",
            "topic_prefix": self.topic_prefix,
            "last_error": self.last_error,
        }
