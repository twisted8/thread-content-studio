# Thread Content Studio

Công cụ viết và quản lý bài Threads chạy trên máy của bạn. Giao diện mở trong trình duyệt; AI dùng **Codex CLI với tài khoản ChatGPT của chính bạn**. Chọn đăng nhập ChatGPT để dùng quyền Codex trong gói của bạn, không cần OpenAI API key. Vẫn áp dụng hạn mức/quyền truy cập của tài khoản; không phải sử dụng AI không giới hạn.

## Có gì trong bản này?

- Viết từ nguyên liệu thật: tìm angle → viết bản liền mạch → chia thành posts, tối đa 500 ký tự/post.
- Sửa từng post, viết lại theo góp ý, copy/export TXT, lưu lịch sử và khôi phục phiên bản.
- Nhiều cây chiến lược nội dung, tuyến bài, content angle và nhánh triển khai.
- Giọng viết riêng: tự nhập quy tắc hoặc phân tích bài đã duyệt; đề xuất học phải được bạn chấp nhận.
- Production Log, thùng rác, so sánh phiên bản và ghi nhận kết quả bài đã đăng.
- Tùy chọn: upload ảnh/video qua Cloudinary, đăng chuỗi lên tài khoản Threads của bạn, theo dõi lần đăng và xử lý đăng dở/chưa xác định.

Mỗi bản cài bắt đầu với **kho bài trống và giọng viết tắt**. Hai ví dụ trong phần hướng dẫn là nguyên liệu giả định, không phải bài cá nhân của tác giả. Không kèm tài khoản, token hay kho bài của người khác.

## Cài lần đầu

### 1. Chuẩn bị

- [Node.js 22 trở lên](https://nodejs.org/) (kèm npm).
- Git nếu muốn cập nhật bằng `git pull`; tải ZIP từ Releases cũng được.
- Tài khoản có quyền dùng Codex. Xem [Codex với gói ChatGPT](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan).

Cài Codex CLI và đăng nhập, chọn **ChatGPT** trong luồng đăng nhập:

```sh
npm install -g @openai/codex
codex login
```

App để Codex quản lý thông tin đăng nhập trên máy. Không cần copy file `auth.json` hoặc dán token ChatGPT vào app.

### 2. Tải tool

```sh
git clone https://github.com/twisted8/thread-content-studio.git
cd thread-content-studio
npm run setup
npm run open
```

Repo private cần được chủ repo cấp quyền và đăng nhập GitHub trước khi clone. Hoặc tải và giải nén ZIP của Release, mở Terminal trong thư mục đã giải nén rồi chạy hai lệnh npm cuối.

Giao diện mặc định: **http://localhost:4188**. Lần đầu `setup` cài dependency, build giao diện và kiểm tra đăng nhập. Các lần sau chỉ cần `npm run open`.

**macOS:** có thể double-click `Open Thread Content Studio.command`. Nếu Terminal báo không có quyền chạy, dùng `chmod +x "Open Thread Content Studio.command"`, hoặc dùng các lệnh npm phía trên.

**Windows:** có launcher `Open Thread Content Studio.cmd`. **Linux:** chạy `sh open-studio.sh`. Bản phát hành này đã kiểm thử trực tiếp trên macOS; launcher/đăng nhập/tích hợp thật trên Windows và Linux chưa được kiểm thử thủ công. CI kiểm tra logic ứng dụng trên cả ba hệ điều hành; trạng thái kiểm tra xem ở tab Actions.

## Dùng lần đầu

1. Vào **Giọng viết**, nhập vài nguyên tắc và bật nếu muốn. Có thể bỏ qua và viết trước.
2. Vào **Viết bài**, điền nguyên liệu và ý bắt buộc giữ; dùng **Tìm góc bài**.
3. Chỉnh angle, bổ sung câu hỏi nếu thiếu fact, rồi chọn **Viết bài & lưu vào Log**.
4. Đọc, sửa và lưu từng post. **Đánh dấu sẵn sàng** chỉ là duyệt nội dung; chưa đăng công khai.
5. Copy ra Threads, hoặc cấu hình đăng trực tiếp theo [hướng dẫn kết nối](docs/connections.md).

## Các lệnh thường dùng

| Lệnh | Tác dụng |
|---|---|
| `npm run setup` | Cài dependency, build và kiểm tra Codex |
| `npm run open` | Chạy nền và mở trình duyệt |
| `npm start` | Chạy server ở Terminal; Ctrl+C để dừng |
| `npm run stop` | Dừng đúng tiến trình server của kho hiện tại |
| `npm run doctor` | Kiểm tra Node, Codex và kiểu đăng nhập, không in token |
| `npm run configure -- threads` | Nhập token Threads của bạn, xác minh tài khoản; không đăng bài |
| `npm run configure -- cloudinary` | Nhập cấu hình Cloudinary riêng |
| `npm run backup` | Sao lưu toàn bộ Production Log, không kèm credential |
| `npm run update` | Yêu cầu app đã dừng, sao lưu, `git pull --ff-only`, cài dependency và build |

## Dữ liệu và cập nhật

Dữ liệu nằm ngoài thư mục code:

```text
~/.thread-content-studio/
  data/production-log.json      Bài, chiến lược, giọng viết, phiên bản, kết quả
  data/production-log.json.bak  Bản trước lần ghi gần nhất
  data/server.log               Log vận hành
  backups/                      Các snapshot tạo bằng npm run backup
  settings.json                 Metadata cấu hình, không chứa token
```

Trên macOS, credential Threads/Cloudinary nằm trong Keychain dưới namespace riêng `thread-content-studio.*`. Trên Windows/Linux, chúng nằm trong `credentials.json` của thư mục người dùng trên, dạng văn bản; Linux áp dụng quyền file 0600, Windows dùng quyền thư mục tài khoản hệ điều hành. Không đưa thư mục này lên GitHub hoặc dùng chung với người khác. Dữ liệu nguyên liệu cần cho tác vụ AI vẫn được gửi tới OpenAI qua Codex; chạy local không có nghĩa AI chạy offline.

Cập nhật bản git clone:

```sh
npm run stop
npm run update
npm run open
```

Nếu đã tải ZIP: dừng app, sao lưu, tải/giải nén Release mới, rồi chạy `npm run setup` và `npm run open` ở thư mục mới. Kho trong thư mục người dùng được dùng lại. Không cần chép hay thay file Production Log.

Khôi phục bản sao lưu: dừng tool, giữ lại bản hiện tại, rồi copy snapshot đã chọn đè lên `data/production-log.json`. Mở lại tool. Không nhập kho của tác giả mặc định và không tự chuyển dữ liệu từ bản cũ trên máy.

## Tùy chỉnh

| Biến môi trường | Ý nghĩa |
|---|---|
| `PORT` | Cổng giao diện; mặc định 4188 |
| `THREAD_STUDIO_HOME` | Thư mục cấu hình/dữ liệu; mặc định `~/.thread-content-studio` |
| `DATA_DIR` | Đổi riêng thư mục kho bài |
| `CODEX_BIN` | Đường dẫn Codex CLI nếu không nằm trong PATH |
| `CODEX_MODEL` | Model Codex mà tài khoản được phép dùng; mặc định theo CLI |

Các biến này được đọc từ môi trường shell, không tự đọc file `.env`. Dùng cùng cấu hình khi chạy open/stop/update. Một kho dữ liệu chỉ được mở bởi một server. App bind localhost; đây là bản một người dùng trên máy riêng, chưa phải SaaS hoặc hệ thống cộng tác nhiều người.

## Khi gặp lỗi

- **Chưa có Codex:** cài CLI, mở lại Terminal, chạy `npm run doctor`.
- **Chưa đăng nhập/hết phiên:** chạy `codex login`, chọn ChatGPT. Nếu đang dùng API key và muốn dùng subscription, chạy `codex logout` rồi đăng nhập lại.
- **Chạm hạn mức:** chờ hạn mức của tài khoản được mở lại; tool không tự chuyển sang API tính phí.
- **Cổng đã được dùng:** dừng đúng app, hoặc đặt `PORT` khác. App không tự dừng một server khác.
- **Không đọc được kho bài:** giữ file hiện tại, kiểm tra `.bak` hoặc snapshot. Không xóa kho để sửa lỗi.
- **Không đăng được Threads:** phần viết vẫn dùng được; xem [kết nối và phục hồi](docs/connections.md).

## Phát triển và kiểm thử

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

Unit/API tests và browser tests dùng AI, Threads và Cloudinary giả lập. Không cần tài khoản hoặc secret trong GitHub Actions; không đăng bài thật. Mỗi browser suite có kho thử và cổng riêng, không ghi vào kho thật.

Xem [changelog](CHANGELOG.md), [bảo mật](SECURITY.md) và [thành phần bên thứ ba](THIRD_PARTY_NOTICES.md). Chưa cấp giấy phép mã nguồn mở cho code ứng dụng; repo private dành cho người được chủ repo cấp quyền sử dụng.
