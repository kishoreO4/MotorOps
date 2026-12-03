from __future__ import annotations

import json
import threading
import time
from typing import Any, Callable, Dict, List, Optional

import serial
from serial.tools import list_ports


class SerialBridge:
    """
    Cross-platform USB Serial transport (Windows COM*, macOS /dev/cu.*, Linux /dev/ttyUSB*)
    for Arduino UNO, Mega, Nano, and wired ESP controllers.
    """

    def __init__(
        self,
        port: str = "",
        baudrate: int = 115200,
        on_telemetry: Optional[Callable[[Dict[str, Any]], None]] = None,
    ) -> None:
        self.port = port.strip()
        self.baudrate = baudrate
        self.on_telemetry = on_telemetry
        self._serial: Optional[serial.Serial] = None
        self._running = False
        self._thread: Optional[threading.Thread] = None
        self._lock = threading.RLock()
        self.last_error: Optional[str] = None

    @staticmethod
    def list_available_ports() -> List[Dict[str, str]]:
        return [
            {
                "device": p.device,
                "description": p.description or "",
                "hwid": p.hwid or "",
            }
            for p in list_ports.comports()
        ]

    def parse_line(self, raw_line: str) -> Optional[Dict[str, Any]]:
        text = raw_line.strip()
        if not text or not text.startswith("{"):
            return None
        try:
            pkt = json.loads(text)
            if isinstance(pkt, dict) and ("voltage_v" in pkt or "voltageV" in pkt):
                pkt.setdefault("transport", "SERIAL")
                return pkt
        except json.JSONDecodeError:
            return None
        return None

    def start(self, port_override: Optional[str] = None) -> bool:
        target_port = (port_override or self.port).strip()
        if not target_port:
            self.last_error = "No serial port configured."
            return False
        try:
            self._serial = serial.Serial(target_port, self.baudrate, timeout=1.0)
            self.port = target_port
            self._running = True
            self._thread = threading.Thread(target=self._read_loop, daemon=True)
            self._thread.start()
            return True
        except Exception as exc:
            self.last_error = str(exc)
            self._serial = None
            return False

    def stop(self) -> None:
        self._running = False
        with self._lock:
            if self._serial is not None:
                try:
                    self._serial.close()
                except Exception:
                    pass
                self._serial = None

    def _read_loop(self) -> None:
        while self._running and self._serial is not None:
            try:
                raw = self._serial.readline().decode("utf-8", errors="ignore")
                pkt = self.parse_line(raw)
                if pkt and self.on_telemetry:
                    self.on_telemetry(pkt)
            except Exception as exc:
                self.last_error = str(exc)
                time.sleep(0.5)

    def send_command(self, command: Dict[str, Any]) -> bool:
        with self._lock:
            if self._serial is None or not self._serial.is_open:
                return False
            line = (json.dumps(command, separators=(",", ":")) + "\n").encode("utf-8")
            self._serial.write(line)
            return True

    def status(self) -> Dict[str, Any]:
        return {
            "port": self.port or None,
            "baudrate": self.baudrate,
            "connected": bool(self._serial and self._serial.is_open),
            "available_ports": self.list_available_ports(),
            "last_error": self.last_error,
        }
