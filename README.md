# NuaXospt

**Trung tâm điều phối dự án trên Mac.** Bạn chỉ chat với NuaXospt; Điều phối viên (một AI chạy nền, dùng gói AI bạn đã đăng nhập) đọc dự án, tự làm phần code/viết trong thư mục dự án, và giao việc con cho công cụ khác (ví dụ ChatGPT vẽ ảnh, Gemini tạo video…), rồi dùng kết quả để làm tiếp tới sản phẩm cuối cùng. Hết token thì NuaXospt gợi ý công cụ thay thế và chờ bạn xác nhận.

## v0.6: Luồng song song (bố trí kiểu Claude)

- Mỗi dự án có nhiều **luồng** (cuộc trò chuyện) chạy **song song**, danh sách bên trái như Claude. Mỗi luồng giao cho một công cụ: CLI chạy nền (Antigravity CLI, Claude Code, Codex, Gemini CLI) hoặc dán vào app (ChatGPT, Gemini, Claude Desktop — dùng gói có sẵn, không tốn API).
- **Nhánh riêng (git worktree)** cho từng luồng: các luồng sửa code cùng lúc không giẫm chân nhau; xong bấm **Gộp vào thư mục chính** (dừng lại nếu có xung đột, không tự sửa).
- **🏁 Kết quả**: NuaXospt gom câu trả lời cuối (hoặc câu ghim 📌) của mọi luồng + file tài nguyên thành báo cáo `KET-QUA.md` — **bằng luật, 0 token**.
- **Tiết kiệm token**: NuaXospt không dùng AI để điều phối; lượt đầu của luồng chỉ gửi lời mở đầu ngắn (dưới 2.000 ký tự), các lượt sau chỉ gửi tin nhắn mới (tiếp tục phiên); AI tự đọc thêm qua cầu nối khi cần. Mỗi luồng hiện số token đã dùng.
- Việc con do một luồng giao sẽ báo kết quả về đúng luồng đó.
- **Định tuyến thông minh (0 token):** đang có luồng chạy mà bạn nhắn thêm: liên quan thì tự xếp hàng và **gộp thành 1 lượt** ngay khi xong (hoặc bấm **⚡ Ngắt & làm ngay**); không liên quan thì tự mở luồng mới chạy song song (chế độ **⚡ Nhanh**) hoặc dùng lại luồng rảnh (chế độ **💰 Tiết kiệm token**). Dán danh sách nhiều việc (`1. ... 2. ...`) sẽ tự tách thành nhiều luồng song song (giới hạn tối đa chỉnh được 2–8 luồng).
- **🤖 Chế độ rảnh tay (Tự động phê duyệt):** bật trên thanh tiêu đề hoặc trang **🔐 Quyền** để NuaXospt tự duyệt việc con, tự chuyển công cụ khi hết token, và tự bấm Allow/Accept trong các app AI bạn cho phép (`Claude`, `Antigravity`, `Cursor`) — mọi lần tự duyệt đều ghi vào `ACTIONS.md`, bấm **⏹ Dừng tất cả** để dừng ngay.

## Có gì trong v0.5

| Phần | Làm gì |
|---|---|
| **Dự án** | Nhiều thư mục trên máy (một thư mục chính), công việc theo mốc (`TASKS.md`) và % tiến độ, thống kê file/dung lượng/git, trạng thái tự động (🔵 Đang làm · 🟠 Chờ bạn · ✅ Đã xong · ⚪️ Không hoạt động) |
| **💬 Chat** | Nói chuyện với Điều phối viên của từng dự án (chọn theo dự án: Antigravity CLI `agy`, Claude Code, Codex, Gemini CLI). Nhớ cuộc trò chuyện qua nhiều lượt |
| **Việc con** | Giao việc cho công cụ khác: CLI/API chạy ngay; việc phải mở app (ChatGPT, Gemini, Claude Desktop…) chờ bạn duyệt, NuaXospt mở app, dán và gửi. Kết quả: AI có cầu nối tự nộp (`submit_result`), app khác thì bạn bấm Tải xuống (NuaXospt tự bắt file trong Downloads) hoặc kéo-thả vào thẻ việc |
| **Tài nguyên** | Ảnh, video, tài liệu do các công cụ tạo, lưu ở `<thư mục chính>/nuaxospt-assets/`, có xem trước |
| **🧰 Kho công cụ** | Năng lực từng công cụ, 3 cách kết nối (CLI chạy nền / API key / dán vào app — tự tick), trạng thái token, thứ tự ưu tiên, thêm công cụ mới (Midjourney, Kling, ElevenLabs…). API key mã hoá bằng Keychain macOS |
| **☁︎ Sao lưu** | `~/NuaXospt` là kho git: đẩy lên GitHub/GitLab (repo riêng tư) và/hoặc gói vào iCloud/Google Drive/Dropbox/ổ ngoài; tab **Lịch sử** xem dự án ở mọi thời điểm, khôi phục thành bản mới; **khôi phục toàn bộ trên máy mới**. Không bao giờ sao lưu API key |
| **🔐 Quyền** | Trang cấp quyền: Toàn bộ ổ đĩa, Trợ năng, Tự động hoá, Ghi màn hình. Lớp an toàn luôn bật + nút **⏹ Dừng tất cả** |

Cầu nối MCP `nuaxospt` có thêm: `get_tasks`, `add_task`, `update_task`, `list_tools`, `delegate`, `list_jobs`, `get_job`, `submit_result`, `report_limit`, `query_history`.

> Chạy thử: `./chay-thu.command` · Đóng gói vào /Applications: `./donggoi.command` · Kiểm thử: `npm test`

---

## Tính năng chuyển dự án giữa các tài khoản (từ v0.1)

Chuyển một dự án đang làm từ tài khoản AI này sang tài khoản hoặc ứng dụng AI khác (Claude, ChatGPT, Codex…) để làm tiếp mà không mất ngữ cảnh. Không cần API key.

Mỗi dự án có một **thư mục bộ nhớ trên máy bạn**. Khi bạn chuyển dự án, AI cũ viết bản bàn giao vào thư mục đó, và AI mới đọc lại để làm tiếp. AI không ghi liên tục trong lúc làm, nên công cụ gần như không tốn thêm lượt dùng.

## Cách dùng nhanh

1. **Cài app.** Tải file `NuaXospt-…-arm64.dmg` (máy Mac M1/M2/M3/M4) hoặc `…-x64.dmg` (Mac Intel) ở mục *Actions → Build macOS app → Artifacts*. Mở file rồi kéo **NuaXospt** vào thư mục **Applications**.
   - App chưa được Apple ký, nên lần đầu mở bạn bấm chuột phải vào app, chọn **Open**, rồi chọn **Open**.
   - Nếu máy báo "app bị hỏng", mở Terminal và chạy: `xattr -cr "/Applications/NuaXospt.app"`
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

## Bàn giao tự động

- **Claude Desktop, ChatGPT:** bấm **Bàn giao ngay** (hoặc kéo dự án sang tài khoản khác). NuaXospt tự mở app, dán lời nhắn vào cuộc trò chuyện đang mở rồi gửi. Claude ghi bàn giao qua cầu nối, và app tự đánh dấu ✓ khi nhận được. Khi bạn bấm **Hoàn tất** chuyển, app mở Claude ở tài khoản kia; bạn mở đúng chỗ muốn làm tiếp (chat mới ngoài mọi Project, hoặc đúng Project) rồi bấm **Gửi vào Claude Desktop**. Không tự bấm Cmd+N vì Cmd+N mở chat mới bên trong Project Claude đang mở (có thể bật lại trong Cài đặt). Thẻ dự án hiện dòng 💬 "Làm tiếp ở …" để biết chat làm tiếp nằm ở tài khoản nào, và "AI đã đọc" khi AI đã nạp dự án. Chat làm tiếp luôn mở đầu bằng "[NuaXospt] Tiếp tục dự án …".
  - Cần cấp quyền **Trợ năng** một lần: Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng, bật **NuaXospt**. Nếu macOS hỏi về "System Events", chọn **Cho phép**. Mỗi lần đóng gói lại bằng `donggoi.command`, macOS có thể đòi bật lại quyền này.
  - Trên Claude, cuộc trò chuyện của dự án phải đang được mở. Nếu sau 2 phút chưa thấy bàn giao, app sẽ báo để bạn dán tay. Lời nhắn luôn được sao chép sẵn.
- **Claude Code, Codex:** tự động hoàn toàn. App chạy lệnh chính thức (`claude -p --resume … --fork-session` và `codex exec resume …`) để AI của phiên gần nhất ghi bàn giao. Không cần mở cửa sổ nào. Khi tới ngưỡng 95%, app tự làm việc này, tối đa 30 phút một lần và chỉ khi phiên đang rảnh.
- Hai tính năng trên đều bật hoặc tắt được trong Cài đặt.

## Khi nào bản bàn giao được cập nhật

| Thời điểm | Cách làm | Tốn token |
|---|---|---|
| Từ 95% gói trở đi (chỉnh được) | **Tự động, không cần bấm.** Với Codex, app đọc % đã dùng trên máy; với Claude Code, app bật khi Claude Code báo sắp hết lượt. Từ lúc đó, cứ 2 phút app lưu lại các dự án có lời nhắn mới (dựng từ lịch sử trên máy, kèm danh sách file đã sửa). Với ChatGPT, app không đọc được mức dùng, bạn bấm **Bàn giao ngay** khi thấy cảnh báo | 0 |
| Claude (Desktop hoặc Code) tới 95% | Claude không ghi phần trăm đã dùng ra máy, nên khi thấy Claude báo 95% (Cài đặt → Usage), bạn bấm nút **Đã tới 95%?** trên cột tài khoản đó, chỉ một lần. Từ lúc đó, Claude tự ghi bản bàn giao ngắn sau mỗi bước lớn qua cầu nối. Với Claude Code, app còn tự lưu thêm từ lịch sử trên máy. Khi gói được làm mới, bấm lại nút để tắt | Vài trăm token mỗi bước, chỉ trong giai đoạn cuối gói |
| Giờ cố định mỗi ngày (mặc định 21:00) | App tự chụp lại thư mục dự án và lịch sử Claude Code/Codex trên máy. Không gọi AI | 0 |
| Khi bạn chuyển dự án | AI trên A viết bàn giao trước khi chuyển | Khoảng 1 đến 3 nghìn token |

**Nếu bị cắt đột ngột trước khi kịp bàn giao:**
- Với Claude Code và Codex, bấm **Dựng từ lịch sử trên máy**. App tự dựng tóm tắt từ log có sẵn trên máy, không tốn token.
- Với các AI khác, B làm tiếp từ bản bàn giao gần nhất.

## Dự án đọc thông tin của nhau

- **Liên kết dự án:** mở dự án A, bấm **Sửa** và tích dự án B ở mục "Liên kết với dự án". Từ đó, khi AI đọc dự án A, nó cũng nhận được bản tóm tắt của B (mục tiêu, việc đã xong, đang dở, quyết định, file). Liên kết có hai chiều, và AI cũng tự liên kết được bằng công cụ `link_projects`.
- **Tìm trong mọi dự án:** AI dùng `search_projects` để tìm thông tin ở bất kỳ dự án nào, không phân biệt dấu. Sau đó nó dùng `get_project_context` để đọc đầy đủ.
- **Ghi chú chung:** Cài đặt → **Sửa ghi chú chung**. Đây là chỗ ghi thông tin kênh, thương hiệu, phong cách… Nội dung này được đưa vào ngữ cảnh của mọi dự án.

## Dữ liệu nằm ở đâu

Mọi thứ nằm trong `~/NuaXospt/` trên máy bạn và là file chữ thường, nên bạn mở hay sửa bằng trình soạn thảo nào cũng được:

```
~/NuaXospt/
  config.json                 tài khoản, giờ chụp, ngưỡng tự lưu
  shared/COMMON.md            ghi chú chung cho mọi dự án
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
| `search_projects` | Tìm thông tin trong mọi dự án |
| `link_projects` | Liên kết hoặc bỏ liên kết hai dự án |
| `add_shared_note` | Ghi vào ghi chú chung |

Cầu nối do chính app NuaXospt chạy ở chế độ Node, nên máy bạn **không cần cài Node.js**. Nếu chuyển app sang chỗ khác, hãy vào Cài đặt và bấm **Cài lại** cầu nối.

## Lưu ý về điều khoản sử dụng

Chuyển dự án giữa các AI khác hãng, ví dụ từ Claude sang ChatGPT hay Codex, là bình thường. Còn dùng nhiều tài khoản trả phí của **cùng một hãng** để lách giới hạn sử dụng thường vi phạm điều khoản của hãng đó và có thể khiến tài khoản bị khóa. NuaXospt chỉ chuyển dữ liệu dự án trên máy bạn. Bạn tự chịu trách nhiệm về cách dùng tài khoản của mình.

## Sửa và đóng gói trên máy

- Bấm đúp **chay-thu.command** để chạy thử app ngay từ mã nguồn. Lần đầu, lệnh này tự cài thư viện.
- Bấm đúp **donggoi.command** để đóng gói thành app hoàn chỉnh. Lệnh này cài thư viện, chạy kiểm thử, tạo `NuaXospt.app`, cài vào Applications rồi mở app. Chạy `./donggoi.command dmg` nếu cần thêm file .dmg.
- Cần có Node.js, bản LTS tải tại [nodejs.org](https://nodejs.org). Nếu máy chưa có, hai lệnh trên sẽ báo và mở trang tải.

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

### Một email, nhiều con AI
Bấm **+ Tài khoản**, nhập email đăng nhập và tự đặt **tên con AI** (ví dụ "Claude Ultra", "ChatGPT Plus", "Gemini"). Cùng một email có thể thêm nhiều lần, mỗi lần một con AI; mỗi con là một cột riêng, đặt cạnh nhau. NuaXospt tự chọn cách kết nối theo tên (Claude, ChatGPT, Codex…), bạn có thể đổi. Tài khoản cũ vẫn giữ nguyên, bấm ✎ để đặt tên con AI.

### Kéo dự án sang con AI khác
Khi thả dự án vào cột khác, NuaXospt hỏi: **Viết bàn giao mới** (nhờ AI cũ viết lại, tốn một ít lượt dùng) hay **Dùng bàn giao gần nhất** (chuyển ngay, hiện rõ bàn giao đó cách đây bao lâu và xem trước được).

### Danh mục app AI và app tự thêm
Có sẵn: Claude Desktop, Claude Code, Codex, Cursor (có cầu nối), ChatGPT, Gemini, Microsoft Copilot, Grok, Perplexity, DeepSeek, Mistral Le Chat, Poe. Vào **Cài đặt → Ứng dụng AI** để sửa (tên app trên Mac, địa chỉ web, phím mở chat mới, phím gửi, thời gian chờ app mở, từ khoá nhận diện, dấu hiệu sắp hết lượt) hoặc **+ Thêm app AI**. Nút **Dán thử** kiểm tra ngay.

Với app không có cầu nối (ChatGPT, Gemini…), NuaXospt dán **toàn bộ ngữ cảnh kèm nội dung các file chữ** của dự án, nói rõ AI không cần truy cập máy, và yêu cầu AI tóm tắt rồi làm tiếp ngay. Ảnh/video/file lớn thì kéo vào tay. Mọi ô lời nhắn/lệnh đều có nút **📋 Sao chép**.

Trước khi gửi, NuaXospt kiểm tra chữ đã nằm đúng trong ô chat (dán, chọn hết ô chat, so nội dung). Nếu con trỏ không ở ô chat, app tự tìm ô chat bằng Trợ năng và thử lại một lần; nếu vẫn không chắc thì **không gửi**, báo rõ và cho nút **Dán lại** / **Ô chat đã có nội dung, gửi ngay**.
