# Hướng dẫn cài đặt Đúng Quầy · TrustFlow

> **Dùng thử trực tuyến:** Có thể mở trực tiếp bản demo tại [https://dy6t5xgka2qr7.cloudfront.net/](https://dy6t5xgka2qr7.cloudfront.net/) mà không cần cài đặt hay đăng nhập (chế độ Gemini Agent đã được bật sẵn).

Tài liệu này hướng dẫn chạy mã nguồn cục bộ trên Windows bằng PowerShell (hỗ trợ cả **Node.js** và **Python**).

## Chuẩn bị

- **Node.js 20.19** trở lên và npm (cần để tải 2 thư viện QR cho trình duyệt và chạy bản Node.js). [Tải Node.js](https://nodejs.org/en/download).
- **Python 3.11** trở lên *(chỉ cần nếu muốn chạy bản backend Python + SQLite)*. [Tải Python cho Windows](https://www.python.org/downloads/windows/).
- Thư mục mã nguồn `demo-thanh-toan-dung-quay` và kết nối mạng cho lần chạy `npm ci` đầu tiên.

Mở PowerShell và kiểm tra phiên bản:

```powershell
node --version
npm.cmd --version
python --version
```

## Cài đặt chung

1. Chuyển vào thư mục mã nguồn (nơi chứa `package.json`, `server/` và `python_backend/`):

   ```powershell
   Set-Location -LiteralPath '.\demo-thanh-toan-dung-quay'
   ```

2. Cài 2 thư viện QR của giao diện từ `package-lock.json` (`jsqr@1.4.0` và `qrcode-generator@1.4.4`):

   ```powershell
   npm.cmd ci
   ```

3. *(Tùy chọn)* Nếu muốn thử chế độ **Gemini Agent**, tạo khóa tại [Google AI Studio](https://aistudio.google.com/apikey) rồi nhập vào biến môi trường của phiên PowerShell hiện tại:

   ```powershell
   $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'Gemini API key' -AsSecureString)).Password
   ```

   Model mặc định là `gemini-3.5-flash-lite`. Khi model chính gặp lỗi `404`/`500`/`502`/`503`/`504` hoặc quá thời gian chờ, backend sẽ tự thử lần lượt `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.1-flash-lite` (có thể chỉnh bằng `$env:GEMINI_MODEL` và `$env:GEMINI_FALLBACK_MODELS`). Có thể bỏ qua bước này nếu chỉ cần chạy với **Local Ranker**.

## Cách A: Chạy bản Node.js

```powershell
npm.cmd run dev
```

Mở [http://127.0.0.1:8787/](http://127.0.0.1:8787/) trong trình duyệt (đổi cổng bằng `npm.cmd run dev -- --port 8791`).

Để chạy theo cấu hình triển khai (`PORT=8080`, có endpoint `/health`):

```powershell
npm.cmd start
```

## Cách B: Chạy bản Python + SQLite

```powershell
python -B -m python_backend.app
```

Khi PowerShell hiện `Đúng Quầy · Python · http://127.0.0.1:8788`, mở [http://127.0.0.1:8788/](http://127.0.0.1:8788/) trong trình duyệt. Dữ liệu phiên demo được lưu trong `.data/dung-quay-python.sqlite3`. Bấm **Ctrl+C** để dừng máy chủ.

## Chạy bộ kiểm thử tự động

Cả hai bộ kiểm thử đều tự mô phỏng phản hồi Gemini nên chạy được cả khi chưa đặt `GEMINI_API_KEY`:

```powershell
npm.cmd test
python -B -m unittest discover -s python_backend/tests -v
```

## Xử lý một số lỗi thường gặp

| Triệu chứng | Cách xử lý |
| --- | --- |
| PowerShell báo thiếu `python` | Mở lại PowerShell sau khi cài. Nếu máy dùng Python Launcher, chạy `py -3 -B -m python_backend.app`. |
| Báo thiếu module `python_backend` | Kiểm tra lại thư mục hiện tại có chứa `package.json` và `python_backend`. |
| Máy chủ báo thiếu tài nguyên QR | Chạy `npm.cmd ci` trong thư mục dự án rồi khởi động lại. |
| Cổng `8787` hoặc `8788` đang được dùng | Node: `npm.cmd run dev -- --port 8791` · Python: `python -B -m python_backend.app --port 8792`. |
| Nút `Gemini Agent` bị mờ | Chưa đặt `$env:GEMINI_API_KEY` trong cửa sổ PowerShell đang chạy máy chủ. Đặt biến và khởi động lại. |
| Agent báo chưa lấy được đề xuất từ Gemini | Kiểm tra mạng, khóa API và hạn mức trong Google AI Studio; có thể chuyển sang nút **Local Ranker** ngay trên giao diện. |

[Xem hướng dẫn sử dụng](HUONG-DAN-SU-DUNG.md).
