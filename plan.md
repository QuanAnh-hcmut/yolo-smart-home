# YoloHome2 - Smart Home App Full Plan

## Phân tích YoloHome2.json (Yolobit firmware)

### MQTT Broker
- Server: `mqtt.ohstem.vn` (port 1883)
- Username: `YOLO_HOME_2`
- Password: (rỗng)

### Topics Publish (Yolobit → App) - Sensor data
| Topic | Dữ liệu | Mô tả |
|-------|---------|-------|
| `V1` | số (float) | Nhiệt độ (°C) |
| `V2` | số (float) | Độ ẩm (%) |
| `V3` | số (float) | Độ sáng (Lux, 0-100 scaled) |

### Topics Subscribe (App → Yolobit) - Control
| Topic | Dữ liệu | Mô tả |
|-------|---------|-------|
| `V10` | "1" / "0" | LED đèn (on/off) |
| `V11` | hex color "#rrggbb" | Màu LED |
| `V12` | số 0-100 | Tốc độ quạt (%) |
| `V14` | "A" | Mở cửa (servo) |

### Hardware Pins
- `pin0`: LED RGB (tiny_rgb, 4 leds)
- `pin1`: IR receiver (điều khiển từ xa)
- `pin2`: Light sensor (LDR)
- `pin3`: PIR motion sensor
- `pin4`: Servo motor (cửa/door)
- `pin10`: Fan motor

## Mapping vào App Dashboard

| App Device | MQTT Control | MQTT Sensor |
|-----------|-------------|------------|
| Main lights (lights) | V10 (on=1/off=0), V11 (color) | - |
| Fan/Climate | V12 (0-100%) | - |
| Front door | V14 (A=open) | - |
| Sensor (temperature) | - | V1 (°C) |
| Sensor (humidity) | - | V2 (%) |
| Sensor (light) | - | V3 (lux) |
| Motion sensor | - | PIR (thông báo alert) |

## Architecture

```
Yolobit ←→ MQTT (mqtt.ohstem.vn) ←→ Backend Supabase Edge Function ←→ Supabase DB
                                                                        ↕
                                               React App ←→ Supabase Realtime
```

### Vì browser không connect trực tiếp MQTT (no raw TCP), cần:
**Option A**: WebSocket MQTT (nếu broker hỗ trợ port 8883/9001 wss)
**Option B**: Supabase Edge Function làm MQTT bridge
**Option C**: Dùng MQTT over WebSocket qua thư viện `mqtt.js`

→ **Chọn Option C** với `mqtt.js` qua WebSocket (port 8083 hoặc 8084 ws/wss trên mqtt.ohstem.vn)

## Các thay đổi cần thực hiện

### 1. Database Schema (supabase/schema.sql)
- Thêm bảng `mqtt_config` để lưu cấu hình broker
- Thêm cột `mqtt_topic_pub` và `mqtt_topic_sub` vào bảng `devices`
- Thêm bảng `sensor_readings` để lưu lịch sử

### 2. Frontend (src/App.tsx)
- Thêm MQTT client hook (`useMqtt`)
- Kết nối WebSocket MQTT với ohstem broker
- Subscribe V1, V2, V3 để cập nhật sensor readings
- Publish V10, V11, V12, V14 khi user điều khiển device
- Hiển thị real-time temperature, humidity, light level

### 3. New files
- `src/hooks/useMqtt.ts` - MQTT WebSocket hook
- `src/hooks/useSensorData.ts` - Sensor data state

### 4. Package updates
- Thêm `mqtt` package (mqtt.js with WebSocket support)
