/*
 * MotorOps — ESP8266 SoftAP Provisioning & Telemetry Node
 * GSV Electrical Enterprises
 *
 * Pairing flow:
 * 1. When unconfigured (or hold BOOT/FLASH GPIO0 low for 3s), ESP8266 starts AP:
 *      SSID: MotorOps-<4-HEX-CHIP-ID>
 *      HTTP: http://192.168.4.1/info       (GET: device metadata)
 *            http://192.168.4.1/provision  (POST JSON: saves router Wi-Fi + MotorOps server URL to EEPROM)
 * 2. After receiving /provision from the MotorOps app, ESP8266 connects to your router
 *    and streams telemetry / announces itself to the MotorOps backend.
 */

#include <ESP8266WiFi.h>
#include <ESP8266WebServer.h>
#include <ESP8266HTTPClient.h>
#include <ESP8266mDNS.h>
#include <WiFiClient.h>
#include <EEPROM.h>

#define EEPROM_SIZE 512
#define CONFIG_MAGIC 0x4D4F5032UL // "MOP2"
#define PIN_RESET_WIFI 0          // GPIO0 (FLASH button)

struct StoredWifiConfig {
  uint32_t magic;
  char routerSsid[40];
  char routerPass[64];
  char serverUrl[96];
  char systemId[32];
  char houseId[32];
  char pairingCode[20];
  char deviceKey[40];
  bool configured;
};

StoredWifiConfig cfg;
ESP8266WebServer apServer(80);
bool apModeActive = false;
String chipSuffix;
String apSsid;
String deviceId;
String mdnsName;
String mdnsHost;

static String extractJsonString(const String& body, const char* key) {
  String pat = String("\"") + key + "\"";
  int keyIdx = body.indexOf(pat);
  if (keyIdx < 0) return "";
  int colonIdx = body.indexOf(':', keyIdx + pat.length());
  if (colonIdx < 0) return "";
  int q1 = body.indexOf('"', colonIdx + 1);
  if (q1 < 0) return "";
  int q2 = q1 + 1;
  while (q2 < (int)body.length()) {
    if (body[q2] == '"' && body[q2 - 1] != '\\') break;
    q2++;
  }
  return body.substring(q1 + 1, q2);
}

void saveConfig() {
  cfg.magic = CONFIG_MAGIC;
  EEPROM.put(0, cfg);
  EEPROM.commit();
}

void loadConfig() {
  EEPROM.get(0, cfg);
  if (cfg.magic != CONFIG_MAGIC) {
    memset(&cfg, 0, sizeof(cfg));
    cfg.magic = CONFIG_MAGIC;
    String code = "GSV-" + chipSuffix;
    code.toCharArray(cfg.pairingCode, sizeof(cfg.pairingCode));
    cfg.configured = false;
  }
}

void startSoftApProvisioning() {
  apModeActive = true;
  WiFi.mode(WIFI_AP);
  WiFi.softAP(apSsid.c_str()); // Broadcasts "MotorOps-XXXX"

  apServer.on("/info", HTTP_GET, []() {
    String json = "{";
    json += "\"brand\":\"MotorOps\",";
    json += "\"deviceId\":\"" + deviceId + "\",";
    json += "\"pairingCode\":\"" + String(cfg.pairingCode) + "\",";
    json += "\"macAddress\":\"" + WiFi.macAddress() + "\",";
    json += "\"mdnsHost\":\"" + mdnsHost + "\",";
    json += "\"apSsid\":\"" + apSsid + "\",";
    json += "\"firmwareVersion\":\"ESP8266-1.0\"";
    json += "}";
    apServer.send(200, "application/json", json);
  });

  apServer.on("/provision", HTTP_POST, []() {
    String body = apServer.arg("plain");
    String ssid = extractJsonString(body, "ssid");
    String pass = extractJsonString(body, "password");
    String url = extractJsonString(body, "serverUrl");
    String sysId = extractJsonString(body, "systemId");
    String houseId = extractJsonString(body, "houseId");
    String pCode = extractJsonString(body, "pairingCode");
    String dKey = extractJsonString(body, "deviceKey");

    if (ssid.length() == 0 || url.length() == 0) {
      apServer.send(400, "application/json", "{\"ok\":false,\"error\":\"ssid and serverUrl required\"}");
      return;
    }

    ssid.toCharArray(cfg.routerSsid, sizeof(cfg.routerSsid));
    pass.toCharArray(cfg.routerPass, sizeof(cfg.routerPass));
    url.toCharArray(cfg.serverUrl, sizeof(cfg.serverUrl));
    sysId.toCharArray(cfg.systemId, sizeof(cfg.systemId));
    houseId.toCharArray(cfg.houseId, sizeof(cfg.houseId));
    if (pCode.length() > 0) pCode.toCharArray(cfg.pairingCode, sizeof(cfg.pairingCode));
    dKey.toCharArray(cfg.deviceKey, sizeof(cfg.deviceKey));
    cfg.configured = true;
    saveConfig();

    apServer.send(200, "application/json", "{\"ok\":true,\"message\":\"Saved router config; rebooting to STA\"}");
    delay(600);
    ESP.restart();
  });

  apServer.begin();
  Serial.println("[MotorOps ESP8266] AP Mode Ready -> " + apSsid);
}

void announceOnRouter() {
  if (WiFi.status() != WL_CONNECTED || strlen(cfg.serverUrl) == 0) return;
  WiFiClient client;
  HTTPClient http;
  String endpoint = String(cfg.serverUrl) + "/api/hardware/announce";
  if (http.begin(client, endpoint)) {
    http.addHeader("Content-Type", "application/json");
    if (strlen(cfg.deviceKey) > 0) {
      http.addHeader("x-device-key", cfg.deviceKey);
    }
    String payload = "{";
    payload += "\"deviceId\":\"" + deviceId + "\",";
    payload += "\"pairingCode\":\"" + String(cfg.pairingCode) + "\",";
    payload += "\"macAddress\":\"" + WiFi.macAddress() + "\",";
    payload += "\"mdnsHost\":\"" + mdnsHost + "\",";
    payload += "\"ipAddress\":\"" + WiFi.localIP().toString() + "\",";
    payload += "\"firmwareVersion\":\"ESP8266-1.0\"";
    payload += "}";
    http.POST(payload);
    http.end();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_RESET_WIFI, INPUT_PULLUP);
  EEPROM.begin(EEPROM_SIZE);

  uint32_t chip = ESP.getChipId();
  char hexBuf[5];
  snprintf(hexBuf, sizeof(hexBuf), "%04X", (uint16_t)(chip & 0xFFFF));
  chipSuffix = String(hexBuf);
  apSsid = "MotorOps-" + chipSuffix;
  deviceId = "ESP8266-" + chipSuffix;
  mdnsName = "motorops-" + chipSuffix;
  mdnsName.toLowerCase();
  mdnsHost = mdnsName + ".local";

  loadConfig();

  if (!cfg.configured || strlen(cfg.routerSsid) == 0) {
    startSoftApProvisioning();
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.begin(cfg.routerSsid, cfg.routerPass);
  unsigned long startWait = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startWait < 15000) {
    delay(300);
  }
  if (WiFi.status() != WL_CONNECTED) {
    // Fallback to SoftAP so user can re-provision
    startSoftApProvisioning();
    return;
  }
  if (MDNS.begin(mdnsName.c_str())) {
    MDNS.addService("motorops", "tcp", 80);
    Serial.println("[MotorOps ESP8266] mDNS active at http://" + mdnsHost);
  }
  announceOnRouter();
}

unsigned long lastBtnLow = 0;
unsigned long lastTelemetry = 0;

void loop() {
  MDNS.update();
  if (digitalRead(PIN_RESET_WIFI) == LOW) {
    if (lastBtnLow == 0) lastBtnLow = millis();
    if (millis() - lastBtnLow > 3000) {
      cfg.configured = false;
      saveConfig();
      ESP.restart();
    }
  } else {
    lastBtnLow = 0;
  }

  if (apModeActive) {
    apServer.handleClient();
    return;
  }

  if (WiFi.status() == WL_CONNECTED && millis() - lastTelemetry >= 4000) {
    lastTelemetry = millis();
    // Periodically send telemetry/heartbeat (wire sensors/Serial bridge from Arduino Uno here)
    WiFiClient client;
    HTTPClient http;
    String endpoint = String(cfg.serverUrl) + "/api/hardware/heartbeat";
    if (http.begin(client, endpoint)) {
      http.addHeader("Content-Type", "application/json");
      if (strlen(cfg.deviceKey) > 0) http.addHeader("x-device-key", cfg.deviceKey);
      String body = "{\"systemId\":\"" + String(cfg.systemId) + "\",\"deviceId\":\"" + deviceId + "\"}";
      http.POST(body);
      http.end();
    }
  }
}
