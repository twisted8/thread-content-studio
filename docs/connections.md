# Kết nối Threads và Cloudinary

Viết, quản lý bài, giọng viết và copy/export không cần các kết nối này. Subscription ChatGPT/Codex chỉ phục vụ phần AI, không thay token Threads hoặc tài khoản Cloudinary.

## Threads của bạn

1. Tạo Meta app với Threads use case và dùng công cụ tạo user token trong Meta App Dashboard.
2. Cấp quyền `threads_basic` và `threads_content_publish` cho tài khoản của bạn. Khi thử app ở chế độ development, tài khoản cần được thêm làm Threads tester và chấp nhận lời mời trong Website permissions.
3. Lấy long-lived **user** access token theo hướng dẫn Meta, ghi lại hạn token. Không dùng app secret thay cho user token.
4. Dừng tool và mở cấu hình:

```sh
npm run stop
npm run configure -- threads
```

Token được nhập ẩn trong Terminal. Tool gọi `/me` để xác minh ID và username của token trước khi lưu; không đăng bài. Nhập đúng hạn token từ Meta dưới dạng Unix giây hoặc ngày `YYYY-MM-DD` (ngày hiểu là 00:00 UTC, nên Unix giây chính xác hơn). Sau đó chạy `npm run open`.

Luồng này là cấu hình token thủ công của bản local; chưa có nút OAuth tự kết nối trong giao diện. Với người dùng ngoài vai trò của Meta app, quyền tương ứng cần qua App Review và app cần được xuất bản. Mỗi bên có thể tự tạo app để quản lý kết nối của mình.

Tài liệu chính thức: [Threads get started](https://developers.facebook.com/documentation/threads/get-started), [long-lived tokens](https://developers.facebook.com/documentation/threads/get-started/long-lived-tokens).

## Cloudinary của bạn

Trong Cloudinary Console, lấy cloud name, API key và API secret của cloud bạn sở hữu, rồi chạy:

```sh
npm run stop
npm run configure -- cloudinary
npm run open
```

API secret được nhập ẩn và không trả về browser. Ảnh/video được upload trực tiếp từ browser lên Cloudinary bằng chữ ký ngắn hạn. Media dùng để đăng phải có URL công khai truy cập được để Threads tải về. Chi phí/hạn mức Cloudinary phụ thuộc tài khoản của bạn, riêng với Codex.

Khi đổi cloud, con trỏ media mặc định cũ được bỏ để không gắn nhầm ảnh/video. Lần đầu chưa có media mặc định, thêm file trực tiếp trong popup đăng. JPEG/PNG tối đa 8 MiB, MP4/MOV tối đa 1 GiB và 5 phút; xem lại giới hạn Meta nếu nền tảng thay đổi.

## Trước và sau khi đăng

- Chỉ bài đã đánh dấu **Sẵn sàng** mới có luồng đăng. Đọc lại tài khoản, phiên bản, toàn bộ posts và media trong popup trước khi xác nhận **Đăng công khai**.
- Bản hiện tại đặt media ở **post gốc**; các replies là text. Chưa có giao diện đặt media ở từng reply, chưa có lịch đăng tự động. Nếu cần media ở reply, dùng copy/export và đăng thủ công đúng vị trí.
- File upload xong có thể vẫn tồn tại trong Cloudinary dù bạn hủy popup; tool không tự xóa tài nguyên đã upload.
- Thành công: kiểm tra permalink và bản snapshot được lưu ở **Kết quả**.
- **Partial:** dùng luồng đăng tiếp đúng phần chưa xác nhận, giữ nguyên tài khoản đã bắt đầu.
- **Uncertain:** kiểm tra trên Threads trước khi hòa giải trạng thái. Không retry mù, không tự dùng lại phiên bản khác để tiếp tục job cũ.
- Khi cần sửa hoặc xóa một lần đăng nhầm, duyệt lại nội dung mới và tạo phiên bản mới trước khi đăng lại.

Không dán token hoặc secret vào issue, chat, source code hay command line. Tool không đi kèm credential của tác giả. Không dùng chung credential/kho dữ liệu giữa nhiều khách hàng.
