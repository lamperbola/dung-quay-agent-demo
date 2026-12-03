# Hướng dẫn cài đặt Đúng Quầy

Tài liệu này hướng dẫn chạy bản demo Python trên Windows bằng PowerShell. Máy chủ Python phục vụ cả giao diện và API agent trên cùng một địa chỉ.

## Chuẩn bị

- Python **3.11** trở lên để chạy máy chủ và SQLite. [Tải Python cho Windows](https://www.python.org/downloads/windows/).
- Node.js **20.19** trở lên và npm để tải hai thư viện tạo và đọc QR cho trình duyệt. [Tải Node.js](https://nodejs.org/en/download).
- Thư mục mã nguồn `demo-thanh-toan-dung-quay` và kết nối mạng trong lần cài thư viện đầu tiên.

Mở PowerShell và kiểm tra phiên bản.

```powershell
python --version
node --version
npm.cmd --version
```

## Cài và chạy

1. Từ thư mục chứa dự án, mở thư mục `demo-thanh-toan-dung-quay`. Đây là thư mục có `package.json` và `python_backend`.

   ```powershell
   Set-Location -LiteralPath '.\demo-thanh-toan-dung-quay'
   ```

2. Cài tài nguyên QR của giao diện từ lockfile trong lần thiết lập đầu tiên.

   ```powershell
   npm.cmd ci
   ```

3. Để bật Gemini, tạo khóa trong [Google AI Studio](https://aistudio.google.com/apikey). Chạy lệnh sau trong PowerShell và dán khóa khi được hỏi. Khóa có hiệu lực trong phiên PowerShell này. Máy chủ cần kết nối mạng khi gọi Gemini.

   ```powershell
   $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host 'Gemini API key' -AsSecureString)).Password
   ```

   Model mặc định là `gemini-3.5-flash-lite`. Để chọn model khác, đặt `$env:GEMINI_MODEL` trước khi chạy máy chủ. Khi model chính gặp lỗi `503`/`404` hoặc quá thời gian chờ, agent tự động thử lần lượt `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.1-flash-lite`; có thể ghi đè danh sách này bằng `$env:GEMINI_FALLBACK_MODELS` (phân tách bằng dấu phẩy). Có thể bỏ qua bước nhập khóa khi muốn thử xếp hạng cục bộ.

4. Khởi động máy chủ Python trong cùng cửa sổ.

   ```powershell
   python -B -m python_backend.app
   ```

5. Khi PowerShell hiện dòng `Đúng Quầy · Python · http://127.0.0.1:8788`, mở [bản demo Đúng Quầy](http://127.0.0.1:8788/) trong trình duyệt trên cùng máy. Giữ cửa sổ PowerShell mở trong lúc dùng.

Bấm **Ctrl+C** trong PowerShell để dừng máy chủ. Hóa đơn và giao dịch mô phỏng được ghi trong `.data/dung-quay-python.sqlite3` theo phiên trình duyệt.

## Kiểm tra và xử lý lỗi

Mở một cửa sổ PowerShell tại thư mục dự án để chạy các kiểm thử API. Bộ kiểm thử mô phỏng phản hồi Gemini và chạy được khi chưa có khóa.

```powershell
python -B -m unittest discover -s python_backend/tests -v
```

| Triệu chứng | Cách xử lý |
| --- | --- |
| PowerShell báo thiếu `python` | Mở lại PowerShell sau khi cài. Nếu máy dùng Python Launcher, kiểm tra bằng `py -3 --version` rồi dùng `py -3 -B -m python_backend.app` để chạy. |
| Báo thiếu module `python_backend` | Chuyển vào thư mục có `package.json` và `python_backend` rồi chạy lại lệnh. |
| Máy chủ báo thiếu tài nguyên QR | Chạy `npm.cmd ci` trong thư mục dự án rồi khởi động lại. |
| Cổng 8788 đang được sử dụng | Chạy `python -B -m python_backend.app --port 8792` và mở [demo ở cổng 8792](http://127.0.0.1:8792/). |
| Trình duyệt báo không kết nối được | Kiểm tra máy chủ còn chạy và mở đúng địa chỉ in trong PowerShell. |
| Agent báo chưa lấy được đề xuất từ Gemini | Kiểm tra kết nối, khóa API, quyền dùng model và hạn mức trong Google AI Studio. Khởi động lại máy chủ sau khi đổi biến môi trường. |

[Xem hướng dẫn sử dụng](HUONG-DAN-SU-DUNG.md).
