# Context Manager (Context Meter for Antigravity) — v1.1.0

Plugin theo dõi **live context window** và **kiểm soát usage tuần / phân bổ quota theo ngày** cắm trực tiếp vào **Antigravity**, giúp bạn biết chính xác còn bao nhiêu `%` bộ nhớ ngữ cảnh trước khi AI model bị tràn context và kiểm soát mức tiêu thụ quota mỗi ngày trong tuần.

## Tính năng chính

### 1. Live Context Window (`Live Context`)
- **Live Remaining Context % Gauge:** Đồng hồ tròn hiển thị phần trăm context còn lại theo thời gian thực (tự động polling mỗi 2.5 giây, có nút **LIVE / PAUSED** và **Làm mới**).
- **Exact Token Telemetry:** Đọc trực tiếp số token thực tế từ API (`input_tokens + cache_read_tokens`).
- **Cache Hit Rate & Projected Next Turn:** Hiển thị tỷ lệ tiết kiệm prompt cache (`%`) và dự kiến lượng token ở lượt tiếp theo.
- **Burn Rate & Est. Steps Left:** Tính tốc độ tăng token trung bình mỗi bước gọi API và ước lượng số bước còn lại trước khi đầy bộ nhớ.
- **Compaction Detection & Sparkline:** Biểu đồ lịch sử tăng trưởng context qua từng lượt gọi API và tự động đánh dấu các điểm nén ngữ cảnh (compaction).
- **Overflow Warnings:** Cảnh báo theo 3 mức (**Healthy** ≥ 40%, **Warning** 20–40%, **Critical** < 20%) kèm nút copy nhanh lệnh `/compact`.

### 2. Theo dõi Usage Tuần & Phân Bổ Ngày (`Weekly Quota`) — *Mới ở v1.1.0*
- **Tổng hợp Usage Tuần tự động:** Quét toàn bộ `transcript.jsonl` trong chu kỳ tuần hiện tại (hỗ trợ 3 đơn vị đo: **Effective Tokens** `in + out + 10% cache`, **Total Tokens**, hoặc **API Calls**).
- **Phân bổ Quota theo từng ngày:**
  - **Đều 7 ngày (`1/7` mỗi ngày)** hoặc **Ngày làm việc (`T2–T6` nặng hơn, `T7–CN` nhẹ hơn)**.
  - **Tùy chỉnh ngày reset tuần** (`Thứ 2` → `Chủ Nhật`).
  - **Rollover (Cộng dồn phần dư):** Tự động cộng dồn phần quota chưa dùng hết từ các ngày trước (hoặc trừ phần vượt) chia đều cho hôm nay và các ngày còn lại trong tuần.
- **Cảnh báo vượt mức phân bổ ngày (Daily Overflow Alert):**
  - Thanh mini-banner cảnh báo luôn hiển thị ở đầu panel trên **cả 2 tab** khi mức sử dụng hôm nay chạm **≥ 80% (Warning)** hoặc **≥ 100% (Exceeded)**.
- **Đồng bộ % Quota thực tế (Calibration):** Nhập `% quota tuần thực tế` bạn đang thấy trong tài khoản (ví dụ `35%`) và bấm **Đồng bộ** để plugin tự hiệu chỉnh hạn mức tuần khớp với thực tế.

## Yêu cầu hệ thống

- **Antigravity** (IDE / App)
- **Python 3** (chỉ dùng thư viện chuẩn `stdlib`, không cần cài thêm `pip` package)
- *(Tùy chọn)* **Node.js ≥ 18** — chỉ cần nếu bạn muốn chỉnh sửa và build lại giao diện UI (`ui/dist/app.html` đã được build sẵn trong repo).

## Cài đặt & Cập nhật vào Antigravity

### Cài mới (1 lệnh)
```bash
git clone https://github.com/nguyenminhhieu140498-ux/context-manager.git ~/.gemini/config/plugins/context-meter
```

### Cập nhật lên bản mới (v1.1.0)
Nếu bạn đã cài bản cũ trước đó:
```bash
git -C ~/.gemini/config/plugins/context-meter pull
```
Hoặc cài đè sạch hoàn toàn bằng 1 lệnh:
```bash
rm -rf ~/.gemini/config/plugins/context-meter && git clone https://github.com/nguyenminhhieu140498-ux/context-manager.git ~/.gemini/config/plugins/context-meter
```

> **Lưu ý:**
> - Antigravity tự động nhận diện plugin trong `~/.gemini/config/plugins/` **không cần khởi động lại**. Nếu vừa cập nhật khi Antigravity đang mở, bạn có thể nhấn **Refresh** trong **MCP Servers** settings để nạp lại server ngay.
> - File giao diện `ui/dist/app.html` đã được đóng gói sẵn, không cần chạy `npm install`.

### Gỡ cài đặt
```bash
rm -rf ~/.gemini/config/plugins/context-meter
```

## Cách sử dụng

1. **Mở ở Side Pane (khuyên dùng để theo dõi live):**
   - Nhấn nút **`+`** trên thanh tab Side Pane → chọn **Context Meter**.
2. **Mở toàn màn hình (Sidebar):**
   - Chọn **Context Meter** ở thanh công cụ bên trái.
3. **Kiểm tra nhanh trong Chat:**
   - Gõ `/context-meter` hoặc hỏi AI: *"Kiểm tra context window còn lại"* / *"Kiểm tra usage tuần và quota hôm nay"*.

## Phát triển & Build lại UI

Nếu bạn chỉnh sửa mã nguồn giao diện trong `ui/src/`:

```bash
cd ui
npm install
npm run build
```

Lệnh trên sẽ đóng gói toàn bộ TypeScript + CSS + `@modelcontextprotocol/ext-apps` thành 1 file HTML duy nhất tại `ui/dist/app.html` (tuân thủ CSP của MCP App).

## Cấu trúc thư mục

```text
context-manager/
├── plugin.json                    # Khai báo metadata plugin cho Antigravity (v1.1.0)
├── mcp_config.json                # Cấu hình chạy MCP server qua stdio
├── README.md
├── assets/
│   └── logo.svg                   # Icon plugin
├── bin/
│   └── context_meter_server.py    # MCP server (Python 3 stdlib)
├── skills/
│   └── context-meter/
│       └── SKILL.md               # Skill hỗ trợ lệnh /context-meter trong chat
└── ui/
    ├── package.json
    ├── build.mjs                  # Script bundle single-file HTML bằng esbuild
    ├── dist/
    │   └── app.html               # Giao diện MCP App đã build sẵn
    └── src/
        ├── app.ts                 # Logic giao diện (Live Context + Weekly Quota)
        └── template.html          # HTML & CSS template
```
