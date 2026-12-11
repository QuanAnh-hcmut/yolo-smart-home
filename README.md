# YoloHome 2 — Smart Home Dashboard

Ứng dụng web điều khiển và theo dõi thiết bị nhà thông minh YoloHome 2. Giao diện được xây dựng bằng React, TypeScript và Vite; Supabase lưu tài khoản, thiết bị và lịch sử cảm biến; MQTT over WebSocket giao tiếp với bo mạch YoloBit.

## Tính năng

- Đăng ký, đăng nhập và phân quyền admin/member bằng Supabase Auth.
- Theo dõi, điều khiển thiết bị và xem nhật ký hoạt động.
- Nhận dữ liệu nhiệt độ, độ ẩm và ánh sáng qua MQTT.
- Lưu và xem lịch sử dữ liệu cảm biến trong Supabase.
- Hỗ trợ cấu hình Supabase và MQTT qua biến môi trường.

## Công nghệ

- React 19, TypeScript, Vite 8
- Tailwind CSS 4
- Supabase (Auth, Database, Realtime)
- MQTT.js

## Yêu cầu

- Node.js 22
- pnpm 10 (phiên bản dự án khai báo trong `.mise.toml`)
- Một dự án Supabase
- Broker MQTT over WebSocket và thiết bị YoloHome 2 nếu muốn thử điều khiển phần cứng

## Chạy trên máy cá nhân

1. Nếu chưa cài pnpm, cài bằng npm; sau đó cài dependencies:

   ```bash
   npm install --global pnpm@10.34.3
   pnpm install
   ```

2. Tạo tệp `.env` tại thư mục gốc dự án và điền cấu hình:

   ```dotenv
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<your-anon-key>
   VITE_MQTT_URL=wss://mqtt.ohstem.vn:8084/mqtt
   VITE_MQTT_USERNAME=YOLO_HOME_2
   VITE_MQTT_PASSWORD=
   VITE_MQTT_TOPIC_PREFIX=YOLO_HOME_2/feeds/
   ```

   Lưu các dòng trên vào tệp `.env`; thay URL và key bằng thông tin Supabase của bạn. Có thể cập nhật cấu hình MQTT theo broker và thiết bị thực tế.

3. Tạo schema Supabase theo phần bên dưới, sau đó khởi động ứng dụng:

   ```bash
   pnpm dev
   ```

   Vite hiển thị địa chỉ local trong terminal (mặc định là `http://localhost:8443`).

## Cấu hình Supabase

1. Tạo dự án tại [supabase.com](https://supabase.com/).
2. Sao chép Project URL và anon/public key từ phần API settings vào `.env`:

   ```dotenv
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<your-anon-key>
   ```

3. Trong Supabase Dashboard, mở **SQL Editor**, chạy nội dung [`supabase/schema.sql`](./supabase/schema.sql) **một lần** để tạo bảng, trigger, policy và dữ liệu mẫu.
4. Chạy tiếp [`supabase/door_security_settings.sql`](./supabase/door_security_settings.sql) để tạo cài đặt xác thực sinh trắc khi mở cửa. Chỉ admin có thể thay đổi cài đặt này.
5. Vì ứng dụng dùng tên người dùng và PIN thay vì địa chỉ email, hãy tắt xác nhận email trong **Authentication → Providers → Email** trước khi đăng ký tài khoản.
6. Tài khoản đầu tiên đăng ký sẽ được gán vai trò admin; các tài khoản tiếp theo là member.

Không đưa `service_role` key, mật khẩu MQTT hoặc tệp `.env` lên GitHub. Các biến có tiền tố `VITE_` được đóng gói vào mã frontend và người dùng có thể xem được. Supabase anon key được thiết kế để dùng ở client; hãy dựa vào Row Level Security (RLS) để bảo vệ dữ liệu.

## Cấu hình MQTT

Thiết lập các biến sau trong `.env` theo broker và thiết bị của bạn:

```dotenv
VITE_MQTT_URL=wss://mqtt.ohstem.vn:8084/mqtt
VITE_MQTT_USERNAME=YOLO_HOME_2
VITE_MQTT_PASSWORD=
VITE_MQTT_TOPIC_PREFIX=YOLO_HOME_2/feeds/
```

Ứng dụng nhận số đo từ `V1` (nhiệt độ), `V2` (độ ẩm), `V3` (ánh sáng); nhận trạng thái tự động đèn/quạt/cửa ở `V4`/`V5`/`V6` (`Auto` hoặc `Manual`); và nhận cảnh báo vượt ngưỡng/phục hồi ở `V18` (ánh sáng), `V19` (độ ẩm), `V20` (nhiệt độ) (`Vuot_nguong` hoặc `An_toan`). Firmware cũ gửi trạng thái chế độ qua `V13` vẫn được hỗ trợ. Ứng dụng gửi lệnh tới `V10`/`V11` (LED), `V12` (quạt), `V14` (cửa: `1` mở, `0` khóa thủ công), `V15` (tự động đèn), `V16` (tự động quạt) và `V17` (tự động đóng/mở cửa theo cảm biến). Khi bấm mở/khóa thủ công, ứng dụng chuyển cửa sang Manual trước; cửa tự khóa sau 1 phút hoặc có thể khóa sớm bằng cách bấm lại. Topic thực tế được ghép với `VITE_MQTT_TOPIC_PREFIX`. Nếu firmware dùng topic trần, đặt prefix rỗng:

```dotenv
VITE_MQTT_TOPIC_PREFIX=
```

Thông tin kết nối MQTT được dùng trong trình duyệt, vì vậy không dùng tài khoản broker có quyền vượt quá phạm vi cần thiết. Không đưa mật khẩu thật vào tài liệu hoặc mã nguồn.

Lịch bật/tắt được kiểm tra theo giờ địa phương trong tab trình duyệt khi app đang mở bằng tài khoản quản trị. Lịch được lưu trong Supabase; app gửi lệnh MQTT cho đèn/quạt được hỗ trợ và cập nhật trạng thái dashboard. Lịch không chạy khi app đã đóng; thiết bị cửa và cảm biến không hỗ trợ lịch bật/tắt.

## Lệnh

```bash
pnpm dev       # Chạy server phát triển
pnpm build     # Tạo bản build production
pnpm preview   # Chạy thử bản build production
pnpm format    # Định dạng mã nguồn bằng oxfmt
```

## Đưa dự án lên GitHub

Tệp `.gitignore` đã loại trừ `.env`, dependencies, thư mục build và `YoloHome2.json` (bản xuất firmware có thể chứa thông tin Wi-Fi/thiết bị riêng). Không bỏ các ngoại lệ này nếu chưa xóa thông tin xác thực khỏi tệp. Không thêm `.env` hoặc mật khẩu vào repository.

Nếu thư mục chưa được khởi tạo Git, chạy tại thư mục dự án:

```bash
git init
git add .
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repository>.git
git push -u origin main
```

Thay `<your-username>` và `<your-repository>` bằng thông tin repository của bạn. Khi triển khai trên dịch vụ hosting, khai báo các biến môi trường `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` và các biến MQTT cần thiết trong phần cài đặt của dịch vụ đó.

## Cấu trúc chính

```text
src/
  App.tsx                 # Giao diện và luồng chính
  hooks/useMqtt.ts        # Kết nối MQTT và điều khiển thiết bị
  hooks/useSensorData.ts  # Lịch sử dữ liệu cảm biến
  lib/supabase.ts         # Supabase client và thao tác dữ liệu
supabase/schema.sql       # Schema, RLS policies và dữ liệu khởi tạo
utils/supabase/info.tsx   # Cấu hình Supabase mặc định được sinh tự động
```

## Giấy phép

Chưa khai báo giấy phép. Hãy chọn và thêm tệp `LICENSE` phù hợp trước khi cho phép người khác sử dụng hoặc phân phối lại dự án.
