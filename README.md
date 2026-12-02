# Đúng Quầy

Bản demo web theo proposal **Agent xác minh thanh toán đúng quầy**. Có ba quầy ở hai sảnh, hóa đơn thu ngân và sổ giao dịch mô phỏng.

## Bật Gemini cho agent

Đặt `GEMINI_API_KEY` trong môi trường của backend trước khi khởi động Python hoặc Node.js. Worker đọc cùng tên biến từ secret của môi trường triển khai. Mặc định agent dùng `gemini-3.1-flash-lite` qua Gemini REST API. Có thể đổi model bằng `GEMINI_MODEL`. [Hướng dẫn nhập khóa trên Windows](HUONG-DAN-CAI-DAT.md) · [Tạo khóa trong Google AI Studio](https://aistudio.google.com/apikey).

Khi tìm quầy theo vị trí, backend gửi độ sai số và khoảng cách tới các quầy mang nhãn tạm như `counter_1`. Gemini chọn một quầy hoặc yêu cầu thêm căn cứ. Backend chỉ đề xuất quầy khi kết quả đồng ý với xếp hạng cục bộ và vị trí đủ rõ. Khi API lỗi, khách có thể chọn quầy hoặc tra mã trên phiếu. Khi chạy demo thiếu khóa, hệ thống dùng xếp hạng cục bộ.

## Chạy backend Python

Dùng Python 3.11 trở lên. Từ thư mục này, chuẩn bị tài nguyên QR cho trình duyệt nếu chưa cài rồi chạy máy chủ.

```sh
npm ci
python -B -m python_backend.app
```

Mở [http://127.0.0.1:8788](http://127.0.0.1:8788). Python phục vụ giao diện có sẵn và xử lý toàn bộ API agent. SQLite lưu hóa đơn và giao dịch mô phỏng trong `.data/dung-quay-python.sqlite3`.

- `python_backend/app.py` chứa các route `/api/agent/suggest`, `/api/agent/check` và `/api/agent/confirm`.
- `python_backend/agent.py` xếp hạng quầy bằng logistic regression, đối chiếu QR và tạo bản duyệt giao dịch.
- `python_backend/gemini.py` gọi Gemini từ Python. Bản Node.js và Worker dùng hàm `geminiLocationChoice` trong `server/worker.mjs`.
- `python_backend/store.py` ghi hóa đơn và giao dịch trong phiên SQLite. Hai lượt xác nhận cùng bản duyệt dùng chung một biên nhận.

Chạy kiểm thử bằng `python -B -m unittest discover -s python_backend/tests`. Có thể chọn cổng và cơ sở dữ liệu qua `--port` và `--database`.

## Chạy bản Node.js

Yêu cầu Node.js 20.19 trở lên. Từ thư mục này, chạy:

```sh
npm ci
npm test
npm run dev
```

Mở `http://127.0.0.1:8787`. Dùng `npm run dev -- --port 8791` để đổi cổng. Dữ liệu local được lưu trong tiến trình cho đến khi dừng máy chủ. Bản Sites dùng D1 để lưu theo cookie của phiên demo.

## Thử các kịch bản

Demo có **16 kịch bản** chia thành 3 nhóm trong mục **Kịch bản demo** trên màn hình **Thanh toán** (xem hướng dẫn chi tiết tại [HUONG-DAN-SU-DUNG.md](HUONG-DAN-SU-DUNG.md)):

| Nhóm | Kịch bản tiêu biểu |
| --- | --- |
| **Tìm quầy và số tiền (4)** | Quầy quen QR tĩnh; Hai quầy cùng giá 35.000 ₫ (`B-3502`); Hóa đơn đổi thành 49.000 ₫ (`A-4901`); Tắt vị trí, tra phiếu cà phê (`C-2901`). |
| **Đối chiếu QR (8)** | QR ghi người nhận khác; QR sai số tiền hóa đơn; QR chứa liên kết ngoài; Quét hóa đơn khi chưa đưa phiếu; Cùng quầy, quét nhầm đơn bên cạnh; QR hóa đơn bị lỗi CRC; VietQR đúng giá, chưa rõ chủ tài khoản; QR MoMo cá nhân lệch số tiền (`2\|99\|...`). |
| **Kiểm soát giao dịch (4)** | Xác nhận hai lần (chống ghi trùng); Thu ngân phát hành QR có chữ ký (`ALLOW`); QR có chữ ký thuộc một hóa đơn khác (`HOLD`); QR có chữ ký bị sửa chữ ký (`HOLD` + TrustOps). |

Khung **Agent xử lý thế nào?** hiển thị quy trình 4 bước trực tiếp (`1. Xác định quầy` → `2. Hồ sơ & hóa đơn` → `3. Đọc & đối chiếu QR` → `4. Kiểm soát & duyệt`), căn cứ đã dùng, quyết định hiện tại và bước tiếp theo. **Nhật ký xử lý** mở sẵn từng lệnh tool thực tế do backend trả về (`lookup_invoice`, `rank_merchants`, `parse_qr`, `compare_evidence`, `payment_intent`, `policy_guardian`…).

Ở tab **Thu ngân**, lập hóa đơn mới, phát hành **Payment Intent** có chữ ký, tải QR hoặc chọn **Dùng**. Ở tab **TrustOps**, xem case audit trail, kết quả từng specialist agent trong **Agent Run** và quyết định giữ Safety Hold. **Phiên demo mới** tạo lại bộ hóa đơn và sổ giao dịch mới. **Quyền riêng tư** cho phép tắt vị trí mô phỏng hoặc lịch sử, và xóa lịch sử gợi ý của phiên.

## Agent và kiểm tra dữ liệu

- API agent chọn bước tiếp theo từ vị trí mô phỏng, quầy do khách chỉ định hoặc mã trên phiếu. Mô hình logistic regression xếp hạng quầy theo khoảng cách, tần suất và khung giờ, học từ 18 ví dụ tổng hợp trong mã. Hai quầy cùng nằm trong vùng sai số luôn cần thêm căn cứ.
- Trình duyệt đọc ảnh QR trên thiết bị. API kiểm tra cấu trúc và CRC của định dạng `QDEMO1` rồi so với hồ sơ quầy và hóa đơn đã lưu. Định dạng này chỉ dùng cho mã và người nhận mô phỏng.
- Sau khi khách bấm xác nhận, API kiểm tra bản duyệt còn hiệu lực và ghi giao dịch với cập nhật phiên theo phiên bản. Yêu cầu lặp cho cùng bản duyệt trả lại biên nhận cũ.
- Các ca `npm test` dùng dữ liệu tổng hợp. Điểm xếp hạng chỉ phục vụ demo.
