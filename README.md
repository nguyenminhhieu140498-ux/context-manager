# Context Manager (Context Meter for Antigravity)

Plugin theo dõi **live context window** cắm trực tiếp vào **Antigravity**, giúp bạn biết chính xác còn bao nhiêu `%` bộ nhớ ngữ cảnh trước khi AI model bị tràn context, quên ngữ cảnh hoặc phải tự động nén hội thoại.

## Tính năng chính

- **Live Remaining Context % Gauge:** Đồng hồ tròn hiển thị phần trăm context còn lại theo thời gian thực (tự động polling mỗi 2.5 giây, có nút **LIVE / PAUSED** và **Làm mới**).
- **Exact Token Telemetry:** Đọc trực tiếp số token thực tế từ API (`input_tokens + cache_read_tokens`), không chỉ ước lượng thô.
- **Cache Hit Rate & Projected Next Turn:** Hiển thị tỷ lệ tiết kiệm prompt cache (`%`) và dự kiến lượng token ở lượt tiếp theo.
- **Burn Rate & Est. Steps Left:** Tính tốc độ tăng token trung bình mỗi bước gọi API và ước lượng số bước còn lại trước khi đầy bộ nhớ.
- **Compaction Detection & Sparkline:** Biểu đồ lịch sử tăng trưởng context qua từng lượt gọi API và tự động đánh dấu các điểm nén ngữ cảnh (compaction).
- **Overflow Warnings:** Cảnh báo theo 3 mức (**Healthy** ≥ 40%, **Warning** 20–40%, **Critical** < 20%) kèm nút copy nhanh lệnh `/compact`.
- **Custom Model Limit:** Cho phép chọn nhanh hoặc lưu giới hạn context window riêng theo từng model (`Auto`, `128K`, `200K`, `400K`, `1M`, `2M`).
- **Conversation Switcher:** Theo dõi hội thoại đang chạy hoặc chuyển qua lại giữa 20 hội thoại gần nhất.

## Yêu cầu hệ thống

- **Antigravity** (IDE / App)
- **Python 3** (chỉ dùng thư viện chuẩn `stdlib`, không cần cài thêm `pip` package)
- *(Tùy chọn)* **Node.js ≥ 18** — chỉ cần nếu bạn muốn chỉnh sửa và build lại giao diện UI (`ui/dist/app.html` đã được build sẵn trong repo).

## Cài đặt nhanh (1 lệnh)

Clone repo này trực tiếp vào thư mục plugin của Antigravity:

```bash
git clone https://github.com/nguyenminhhieu140498-ux/context-manager.git ~/.gemini/config/plugins/context-meter
```

> **Lưu ý:**
> - Antigravity tự động nhận diện plugin trong `~/.gemini/config/plugins/` **không cần khởi động lại**.
> - File giao diện `ui/dist/app.html` đã được đóng gói sẵn, bạn không cần chạy `npm install`.

## Cách sử dụng

1. **Mở ở Side Pane (khuyên dùng để theo dõi live):**
   - Nhấn nút **`+`** trên thanh tab Side Pane → chọn **Context Meter**.
2. **Mở toàn màn hình (Sidebar):**
   - Chọn **Context Meter** ở thanh công cụ bên trái.
3. **Kiểm tra nhanh trong Chat:**
   - Gõ `/context-meter` hoặc hỏi AI: *"Kiểm tra context window còn lại của đoạn hội thoại hiện tại"*.

## Cập nhật & Gỡ cài đặt

- **Cập nhật phiên bản mới:**
  ```bash
  git -C ~/.gemini/config/plugins/context-meter pull
  ```
- **Gỡ cài đặt:**
  ```bash
  rm -rf ~/.gemini/config/plugins/context-meter
  ```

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
├── plugin.json                    # Khai báo metadata plugin cho Antigravity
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
        ├── app.ts                 # Logic giao diện & live polling
        └── template.html          # HTML & CSS template
```

## Cơ chế hoạt động

MCP server đọc file log chuẩn của Antigravity tại:
`~/.gemini/antigravity/brain/<conversation-id>/.system_generated/logs/transcript.jsonl`

- **Exact Used Tokens:** `input_tokens + cache_read_tokens` từ bước `PLANNER_RESPONSE` mới nhất.
- **Projected Next Turn:** Cộng thêm `output_tokens` và ước lượng ký tự của các bước `USER_INPUT` / `GENERIC` mới phát sinh sau lượt trả lời cuối.
- **Compaction Detection:** Tự động phát hiện khi `prompt_tokens` giảm > 30% so với bước liền trước.
