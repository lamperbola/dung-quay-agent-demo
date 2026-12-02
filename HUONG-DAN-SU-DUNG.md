# Hướng dẫn sử dụng Đúng Quầy

Sau khi khởi động máy chủ, mở [bản demo](http://127.0.0.1:8788/) trên trình duyệt. Vị trí, hóa đơn, QR và giao dịch trong tài liệu đều dùng dữ liệu mô phỏng. [Hướng dẫn cài đặt](HUONG-DAN-CAI-DAT.md).

## Thử ca hai quầy cùng giá 35.000 ₫

1. Vào **Thanh toán** và chọn **Hai quầy cùng giá 35.000 ₫** trong **Kịch bản demo**. Trong **Vị trí mô phỏng**, chọn **Giữa hai quầy sảnh A · ±18 m** nếu cần. Cơm Góc Sân và Bún Quầy 02 cùng nằm trong vùng sai số nên agent yêu cầu thêm mã trên phiếu hoặc lựa chọn của bạn.
2. Bấm **Tra mã trên phiếu** để dùng phiếu mẫu `B-3502`. Bạn cũng có thể nhập `B-3502` vào **Mã trên phiếu** rồi bấm **Tra mã**. Agent xác định **Bún Quầy 02** và lấy **35.000 ₫** từ hóa đơn thu ngân.
3. Trong **Mã QR**, giữ chế độ **Mã mẫu**. Ở **QR mẫu trên cùng hóa đơn**, chọn **QR lệch người nhận (mẫu)** rồi bấm **Kiểm tra QR**. Màn hình hiện **Không khớp** và bảng cho thấy người nhận đọc từ QR khác hồ sơ quầy.
4. Bấm **Kiểm tra lại**, chọn **QR hóa đơn**, rồi bấm **Kiểm tra QR** lần nữa. Khi thấy **Khớp**, kiểm tra quầy, người nhận và nguồn số tiền trong **Bản xem trước**.
5. Bấm **Xác nhận giao dịch mô phỏng** rồi chọn **Xem sổ giao dịch** để kiểm tra bản ghi cùng mã đơn `B-3502`.

Khung **Agent xử lý thế nào?** cho biết căn cứ vừa dùng, quyết định hiện tại và thao tác tiếp theo. Mở **Nhật ký xử lý** để đọc từng bước backend đã thực hiện.

Để thử riêng bước dùng Gemini, chọn **Quầy quen, QR tĩnh** và bật vị trí mô phỏng. Trong **Nhật ký xử lý**, dòng **Tham khảo Gemini** cho biết quầy model đề xuất hoặc lý do cần hỏi thêm. Dòng **Đề xuất cục bộ** cho biết máy chủ đang chạy demo bằng bộ xếp hạng cục bộ. Khi bạn chọn quầy thủ công hoặc tra mã trên phiếu, agent dùng trực tiếp hồ sơ quầy và hóa đơn.

## Các kịch bản khác

Chọn từng mục trong **Kịch bản demo** trên màn hình **Thanh toán**.

| Kịch bản | Thao tác và kết quả cần thấy |
| --- | --- |
| **Quầy quen, QR tĩnh** | Chọn vị trí **Trước quầy cơm · ±7 m** nếu cần. Agent gợi ý Cơm Góc Sân và chọn QR của quầy. Chọn một mức từng trả hoặc nhập số tiền, sau đó bấm **Kiểm tra QR**. |
| **Hóa đơn đổi thành 49.000 ₫** | Bấm **Kiểm tra QR** và xem bản xem trước. Số tiền là 49.000 ₫ từ hóa đơn `A-4901`. |
| **QR ghi người nhận khác** | Bấm **Kiểm tra QR**. Trạng thái **Không khớp** đánh dấu chênh lệch ở dòng người nhận. |
| **QR sai số tiền hóa đơn** | Bấm **Kiểm tra QR**. Bảng hiển thị 49.000 ₫ trong hóa đơn và 35.000 ₫ đọc từ QR. |
| **QR chứa liên kết ngoài** | Bấm **Kiểm tra QR** để xem trạng thái **Cần xác minh**. |
| **Xác nhận hai lần** | Kiểm tra QR, xác nhận rồi bấm **Gửi lại xác nhận**. Hai lượt trả cùng mã giao dịch và sổ chỉ tăng một bản ghi. |
| **Tắt vị trí, tra phiếu cà phê** | Khi agent hỏi quầy, bấm **Tra mã trên phiếu**. Phiếu C-2901 xác định Cà phê Hiên và số tiền 29.000 ₫. |
| **Quét hóa đơn khi chưa đưa phiếu** | Bấm **Kiểm tra QR**. Agent cần nguồn độc lập cho số tiền. Bấm **Tra mã trên phiếu** và kiểm tra lại với A-4901 để mở bản xem trước. |
| **Cùng quầy, quét nhầm đơn bên cạnh** | Kiểm tra QR A-3501 với phiếu A-4901. Người nhận khớp, mã đơn và số tiền khác nhau. |
| **QR hóa đơn bị lỗi CRC** | Bấm **Kiểm tra QR**. Nhật ký dừng ở bước đọc mã và yêu cầu lấy lại QR tại quầy. |
| **VietQR đúng giá, chưa rõ chủ tài khoản** | Bấm **Kiểm tra QR** với chuỗi mẫu điền sẵn. Số tiền 49.000 ₫ khớp nhưng chủ tài khoản vẫn cần được xác minh. |
| **QR MoMo cá nhân lệch số tiền** | Bấm **Kiểm tra QR** với chuỗi MoMo `2\|99\|...` điền sẵn. Agent giải mã định dạng MoMo và chặn giao dịch do số tiền 35.000 ₫ khác hóa đơn 49.000 ₫. |
| **Thu ngân phát hành QR có chữ ký** | Bấm **Lấy QR từ thu ngân** rồi **Kiểm tra QR**. Xem kết quả của từng agent, sau đó tự xác nhận giao dịch mô phỏng. |
| **QR có chữ ký thuộc một hóa đơn khác** | Bấm **Lấy QR từ thu ngân** rồi **Kiểm tra QR**. Yêu cầu đã ký của A-4901 được kiểm tra với phiếu A-3501. Mở hồ sơ TrustOps để xem lý do giữ giao dịch. |
| **QR có chữ ký bị sửa chữ ký** | Bấm **Lấy QR từ thu ngân** rồi **Kiểm tra QR**. Chữ ký bị sửa 1 ký tự khiến Policy Guardian chuyển sang **HOLD** (`INTENT_SIGNATURE_INVALID`) và ghi sự kiện vào TrustOps. |

## Tạo hóa đơn và thử tải ảnh QR

1. Vào **Thu ngân**, chọn **Quầy**, nhập **Số tiền (₫)** bằng chữ số rồi bấm **Lập hóa đơn**.
2. Bấm **Tải QR** ở hóa đơn vừa tạo để lưu ảnh. Ở dòng hóa đơn đó trong **Hóa đơn trong phiên**, bấm **Dùng** để đưa đúng quầy và mã đơn vào màn thanh toán.
3. Chọn **Tải ảnh QR** trong **Mã QR** và mở ảnh vừa lưu. Khi thấy **Đã đọc QR mô phỏng từ ảnh**, bấm **Kiểm tra QR**.
4. Đối chiếu quầy, mã đơn và số tiền. Nếu kết quả **Khớp**, xác nhận rồi xem bản ghi trong **Sổ giao dịch**.

Trình duyệt đọc ảnh ngay trên thiết bị. Demo nhận ảnh PNG, JPEG, GIF, WebP và BMP tối đa 8 MB.

## Quyền riêng tư và thử lại

- Trong **Quyền riêng tư**, bật hoặc tắt **Dùng vị trí mô phỏng trong phiên** và **Dùng lịch sử mẫu để gợi ý**, rồi bấm **Áp dụng**. Khi tắt vị trí, chọn quầy thủ công hoặc tra mã trên phiếu.
- **Xóa lịch sử mẫu** xóa dữ liệu gợi ý của phiên hiện tại.
- Nếu hóa đơn mẫu đã được xác nhận và bạn muốn chạy lại, bấm **Phiên demo mới** để mở một bộ hóa đơn mẫu và sổ giao dịch mới.
