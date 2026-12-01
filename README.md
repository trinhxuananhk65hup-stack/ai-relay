# AI Relay

Chuyển một dự án đang làm từ tài khoản AI này sang tài khoản hoặc ứng dụng AI khác (Claude, ChatGPT, Codex…) để làm tiếp mà không mất ngữ cảnh. Không cần API key.

Mỗi dự án có một **thư mục bộ nhớ trên máy bạn**. Khi bạn chuyển dự án, AI cũ viết bản bàn giao vào thư mục đó, và AI mới đọc lại để làm tiếp. AI không ghi liên tục trong lúc làm, nên công cụ gần như không tốn thêm lượt dùng.

## Cách dùng nhanh

1. **Cài app.** Tải file `AI-Relay-…-arm64.dmg` (máy Mac M1/M2/M3/M4) hoặc `…-x64.dmg` (Mac Intel) ở mục *Actions → Build macOS app → Artifacts*. Mở file rồi kéo **AI Relay** vào thư mục **Applications**.
   - App chưa được Apple ký, nên lần đầu mở bạn bấm chuột phải vào app, chọn **Open**, rồi chọn **Open**.
   - Nếu máy báo "app bị hỏng", mở Terminal và chạy: `xattr -cr "/Applications/AI Relay.app"`
2. **Thêm tài khoản.** Bấm **+ Tài khoản** và đặt tên cho từng tài khoản bạn dùng, ví dụ "Claude A", "Claude B", "ChatGPT", "Codex". Đây chỉ là nhãn để biết dự án đang ở đâu. App không đăng nhập hộ và không lưu mật khẩu.
3. **Cài cầu nối.** Vào **Cài đặt → Cài cầu nối** cho Claude Desktop, Claude Code và Codex. Sau đó thoát hẳn app AI (Cmd+Q) rồi mở lại.
4. **Tạo dự án.** Bấm **+ Dự án**, ghi mục tiêu, chọn tài khoản đang làm. Với dự án lập trình, chọn thêm thư mục code.

## Chuyển dự án từ tài khoản A sang B

1. Kéo thẻ dự án từ cột A sang cột B.
2. App tự sao chép một lời nhắn. Dán lời nhắn vào cuộc trò chuyện đang làm trên A.
   - Nếu A là Claude hoặc Codex, AI tự ghi bàn giao qua cầu nối và bước 1 tự chuyển sang ✓.
   - Nếu A là ChatGPT, AI trả lời bằng bản bàn giao. Bạn dán câu trả lời đó vào ô trong app.
3. Đăng xuất A, đăng nhập B. Cầu nối được cài theo máy chứ không theo tài khoản, nên vẫn còn sau khi bạn đổi tài khoản.
4. Bấm **Hoàn tất**. Lời nhắn "làm tiếp" được sao chép, bạn dán vào cuộc trò chuyện mới trên B.
   - Với Claude hoặc Codex, AI tự đọc bộ nhớ dự án.
   - Với ChatGPT, toàn bộ ngữ cảnh đã nằm trong lời nhắn. App cũng mở thư mục `files/` để bạn kéo các file vào.

## Khi nào bản bàn giao được cập nhật

| Thời điểm | Cách làm | Tốn token |
|---|---|---|
| Sắp hết lượt | Với Codex, app đọc mức đã dùng trên máy và nhắc bạn khi vượt ngưỡng (mặc định 85%). Với Claude Code, app nhắc khi thấy cảnh báo sắp hết lượt. Với Claude Desktop và ChatGPT, bạn bấm **Bàn giao ngay** khi thấy cảnh báo | Khoảng 1 đến 3 nghìn token |
| Giờ cố định mỗi ngày (mặc định 21:00) | App tự chụp lại thư mục dự án và lịch sử Claude Code/Codex trên máy. Không gọi AI | 0 |
| Khi bạn chuyển dự án | AI trên A viết bàn giao trước khi chuyển | Khoảng 1 đến 3 nghìn token |

**Nếu bị cắt đột ngột trước khi kịp bàn giao:**
- Với Claude Code và Codex, bấm **Dựng từ lịch sử trên máy**. App tự dựng tóm tắt từ log có sẵn trên máy, không tốn token.
- Với các AI khác, B làm tiếp từ bản bàn giao gần nhất.

## Dữ liệu nằm ở đâu

Mọi thứ nằm trong `~/AI-Relay/` trên máy bạn và là file chữ thường, nên bạn mở hay sửa bằng trình soạn thảo nào cũng được:

```
~/AI-Relay/
  config.json                 tài khoản, giờ chụp, ngưỡng nhắc
  projects/<tên-dự-án>/
    PROJECT.md                mục tiêu, yêu cầu, quy định cố định
    STATE.md                  bản bàn giao mới nhất
    DECISIONS.md              quyết định đã chốt, những cách đã thử thất bại
    LOG.md                    nhật ký
    AUTO-DIGEST.md            tóm tắt tự động từ lịch sử Claude Code/Codex
    files/                    kịch bản, prompt, code, ảnh… cần cho AI sau
    transcripts/              bản ghi phiên Claude Code/Codex
    snapshots/YYYY-MM-DD/     bản chụp hằng ngày
    relay.json                dự án đang ở tài khoản nào, lịch sử chuyển
```

App không gửi dữ liệu đi đâu, không đọc mật khẩu hay cookie, và không truy cập máy chủ của Claude hay ChatGPT.

## Cầu nối MCP

Cầu nối dùng chuẩn mở [Model Context Protocol](https://modelcontextprotocol.io). Nó cho AI các công cụ sau:

| Công cụ | Việc |
|---|---|
| `list_projects` | Liệt kê dự án |
| `get_project_context` | Đọc mục tiêu, bàn giao, quyết định, nhật ký, danh sách file |
| `write_handoff` | Ghi bản bàn giao (chỉ khi bạn yêu cầu hoặc sắp hết lượt) |
| `save_file` / `read_file` | Lưu và đọc file trong `files/` |
| `create_project` | Tạo dự án mới |
| `add_note` | Ghi nhanh một quyết định hoặc một cách đã thử thất bại |

Cầu nối do chính app AI Relay chạy ở chế độ Node, nên máy bạn **không cần cài Node.js**. Nếu chuyển app sang chỗ khác, hãy vào Cài đặt và bấm **Cài lại** cầu nối.

## Lưu ý về điều khoản sử dụng

Chuyển dự án giữa các AI khác hãng, ví dụ từ Claude sang ChatGPT hay Codex, là bình thường. Còn dùng nhiều tài khoản trả phí của **cùng một hãng** để lách giới hạn sử dụng thường vi phạm điều khoản của hãng đó và có thể khiến tài khoản bị khóa. AI Relay chỉ chuyển dữ liệu dự án trên máy bạn. Bạn tự chịu trách nhiệm về cách dùng tài khoản của mình.

## Phát triển

```bash
npm install
npm test          # kiểm thử lõi, cầu nối MCP, đọc phiên, cài cấu hình
npm start         # chạy app
npm run dist      # đóng gói .dmg (chạy trên macOS)
```

Cấu trúc mã:
- `core/`: kho dự án, bàn giao, đọc phiên Claude Code/Codex, cài cầu nối.
- `mcp/server.js`: cầu nối MCP.
- `app/`: giao diện Electron.

Ý tưởng được học từ [claude-handoff](https://github.com/REMvisual/claude-handoff), [dbk-handoff](https://github.com/DBinK/dbk-handoff), [claude-mem](https://github.com/thedotmack/claude-mem), [cc-switch](https://github.com/farion1231/cc-switch), [ccswap](https://github.com/errhythm/ccswap) và [claude-code-trace](https://github.com/delexw/claude-code-trace).
