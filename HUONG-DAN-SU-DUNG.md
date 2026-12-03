# Hướng dẫn sử dụng Đúng Quầy · TrustFlow

- **Bản chạy trực tuyến (không cần đăng nhập):** [https://dy6t5xgka2qr7.cloudfront.net/](https://dy6t5xgka2qr7.cloudfront.net/)
- **Chạy cục bộ:** Mở `http://127.0.0.1:8787` (Node.js) hoặc `http://127.0.0.1:8788` (Python). Xem [Hướng dẫn cài đặt](HUONG-DAN-CAI-DAT.md).

> Vị trí, hóa đơn, mã QR, Payment Intent và sổ giao dịch trong bản demo đều là dữ liệu mô phỏng (không kết nối ví MoMo thật). Mỗi trình duyệt có một phiên demo riêng; có thể bấm **Phiên demo mới** ở góc trên bên phải bất kỳ lúc nào để đặt lại dữ liệu.

## 1. Thử chế độ `Gemini Agent` / `Local Ranker` và gợi ý số tiền

1. Trên thanh công cụ phía trên, có nút chuyển giữa **`Local Ranker`** và **`Gemini Agent`**. Trên bản trực tuyến, **Gemini Agent** (`gemini-3.5-flash-lite`) đã được cấu hình sẵn.
2. Vào tab **Thanh toán**, chọn kịch bản **Quầy quen, QR tĩnh** (vị trí **Trước quầy cơm · ±7 m**).
3. Agent gợi ý **Cơm Góc Sân** và điền sẵn mức tiền tham khảo **`35.000 ₫`** dựa trên lịch sử từng trả vào khung giờ trưa, kèm lý do ngắn (khách có thể sửa lại số tiền hoặc chọn mức khác).
4. Chuyển qua lại giữa **`Gemini Agent`** và **`Local Ranker`**, sau đó xem khung **Agent xử lý thế nào?** và **Nhật ký xử lý** để đối chiếu cách giải thích của từng chế độ.
5. Chọn tiếp kịch bản **Hóa đơn đổi thành 49.000 ₫** để kiểm tra quy tắc: khi thu ngân có hóa đơn (`A-4901`), số tiền từ hóa đơn luôn được ưu tiên dùng thay cho mức gợi ý từ lịch sử.

## 2. Thử tình huống hai quầy cùng giá `35.000 ₫`

1. Chọn kịch bản **Hai quầy cùng giá 35.000 ₫** (vị trí **Giữa hai quầy sảnh A · ±18 m**). Vì *Cơm Góc Sân* và *Bún Quầy 02* cùng nằm trong vùng sai số, agent không tự chọn mà hỏi thêm mã trên phiếu hoặc lựa chọn của khách.
2. Bấm **Tra mã trên phiếu** để nhập phiếu mẫu `B-3502` (hoặc gõ `B-3502` vào ô **Mã trên phiếu** rồi bấm **Tra mã**). Agent xác định **Bún Quầy 02** và lấy **35.000 ₫** từ hóa đơn thu ngân.
3. Trong mục **Mã QR**, ở **QR mẫu trên cùng hóa đơn**, chọn **QR lệch người nhận (mẫu)** rồi bấm **Kiểm tra QR**. Màn hình báo **Không khớp**, đánh dấu chênh lệch ở dòng **Người nhận** và mở khung **Trợ lý gợi ý xử lý** (`advisory-only`) chẩn đoán lỗi, hỏi lại người dùng và cho phép chọn đổi sang QR hóa đơn hợp lệ để kiểm tra lại.
4. Bấm **Kiểm tra lại**, đổi sang **QR hóa đơn**, rồi bấm **Kiểm tra QR**. Khi thấy **Khớp**, đối chiếu thông tin trong **Bản xem trước** rồi bấm **Xác nhận giao dịch mô phỏng**, sau đó chọn **Xem sổ giao dịch** để xem bản ghi của `B-3502`.

## 3. Thử luồng TrustFlow (QR có chữ ký `QTF1` và `TrustOps`)

1. Chọn **Thu ngân phát hành QR có chữ ký** (`C-2901`): bấm **Lấy QR từ thu ngân** → **Kiểm tra QR**. Bảng đối chiếu kiểm tra **Hóa đơn**, **Chữ ký QR** (`Hợp lệ`), **Người nhận** và **Số tiền**; Policy Guardian trả **`ALLOW`** để mở bản xem trước cho khách tự xác nhận.
2. Chọn **QR có chữ ký bị sửa chữ ký** (`B-3502`): bấm **Lấy QR từ thu ngân** → **Kiểm tra QR**. Chữ ký mẫu bị sửa 1 ký tự khiến bảng đối chiếu báo **Chữ ký QR: Không hợp lệ**, Policy Guardian chuyển sang **`HOLD`** và không mở nút xác nhận.
3. Bấm **Mở hồ sơ TrustOps** (hoặc sang tab **TrustOps**) để xem:
   - Khung **Trợ lý gợi ý xử lý lỗi** (`advisory-only`, dùng **Gemini** hoặc **đề xuất cục bộ** theo nút chọn trên thanh công cụ): tự động tóm tắt **chẩn đoán lỗi**, **đề xuất cách xử lý** và **hỏi lại người dùng** xác nhận phương án an toàn (nhập ghi chú trả lời nếu muốn rồi chọn *Khóa mã lỗi & phát hành QR mới*, *Hỏi khách đối chiếu lại phiếu*, hoặc *Giữ nguyên Safety Hold*). Khi chọn phát hành QR mới, mã QR lỗi cũ vẫn bị khóa vĩnh viễn và có thể bấm **Mở luồng khách** để thanh toán bằng mã mới.
   - Kết quả từng vai trò xử lý trong **Agent Run** (`QR Forensics`, `Payment Intent`, `Policy Guardian`) kèm phạm vi quyền (`read-only`, `can-hold-never-release`).
   - Danh sách sự kiện **Audit Event Chain** (gồm `AI_REMEDIATION_PROPOSED`, `HOLD_REVIEWED`, `REMEDIATION_REISSUED`…).
   - Nếu bấm **Giữ Safety Hold** (hoặc giữ khóa mã cũ) và quay lại quét lại mã QR lỗi đó, hệ thống vẫn tiếp tục chặn (`POST_REVIEW_RETRY_BLOCKED`).

## 4. Theo dõi quá trình xử lý

Trong lúc thao tác, khung **Agent xử lý thế nào?** ở cột bên phải cập nhật theo từng bước:
- **4 bước xử lý:** `1. Xác định quầy` → `2. Hồ sơ & hóa đơn` → `3. Đọc & đối chiếu QR` → `4. Kiểm soát & duyệt`.
- **Căn cứ đã dùng**, **Quyết định hiện tại** và **Thao tác tiếp theo**.
- **Nhật ký xử lý** mở sẵn các lệnh tool backend vừa thực hiện (`lookup_invoice`, `rank_merchants`, `gemini`, `suggest_amount`, `parse_qr`, `compare_evidence`, `payment_intent`, `policy_guardian`…).

## 5. Danh sách 16 kịch bản demo

Chọn từng mục trong **Kịch bản demo** trên màn hình **Thanh toán**:

| Nhóm | Kịch bản | Thao tác và kết quả dự kiến |
| --- | --- | --- |
| Tìm quầy & số tiền | **Quầy quen, QR tĩnh** | Agent gợi ý Cơm Góc Sân và điền sẵn mức tham khảo `35.000 ₫` (có thể chuyển `Gemini Agent` / `Local Ranker` hoặc tự sửa số tiền), sau đó bấm **Kiểm tra QR**. |
| Tìm quầy & số tiền | **Hai quầy cùng giá 35.000 ₫** | Hai quầy cùng nằm trong vùng sai số ±18 m → agent hỏi thêm căn cứ. Tra phiếu `B-3502` để chốt **Bún Quầy 02** (`35.000 ₫`). |
| Tìm quầy & số tiền | **Hóa đơn đổi thành 49.000 ₫** | Hóa đơn `A-4901` (`49.000 ₫`) được dùng thay cho mức quen `35.000 ₫`. Bấm **Kiểm tra QR** để xem bản xem trước. |
| Tìm quầy & số tiền | **Tắt vị trí, tra phiếu cà phê** | Tắt vị trí mô phỏng → bấm **Tra mã trên phiếu** (`C-2901`) để xác định **Cà phê Hiên** và `29.000 ₫`. |
| Đối chiếu QR | **QR ghi người nhận khác** | Bấm **Kiểm tra QR** → trạng thái **Không khớp**, đánh dấu chênh lệch ở dòng **Người nhận**. |
| Đối chiếu QR | **QR sai số tiền hóa đơn** | Bấm **Kiểm tra QR** → bảng đối chiếu chỉ rõ `49.000 ₫` trong hóa đơn khác `35.000 ₫` đọc từ QR. |
| Đối chiếu QR | **QR chứa liên kết ngoài** | Bấm **Kiểm tra QR** → trạng thái **Cần xác minh**, không đi tiếp với đường dẫn ngoài. |
| Đối chiếu QR | **Quét hóa đơn khi chưa đưa phiếu** | Bấm **Kiểm tra QR** trước → agent yêu cầu nguồn độc lập cho số tiền. Tra phiếu `A-4901` rồi kiểm tra lại để mở bản xem trước. |
| Đối chiếu QR | **Cùng quầy, quét nhầm đơn bên cạnh** | Phiếu `A-4901` nhưng quét QR đơn `A-3501` → người nhận khớp nhưng **Mã đơn** và **Số tiền** khác nhau. |
| Đối chiếu QR | **QR hóa đơn bị lỗi CRC** | Bấm **Kiểm tra QR** → dừng ở bước đọc mã và đề nghị lấy lại QR tại quầy. |
| Đối chiếu QR | **VietQR đúng giá, chưa rõ chủ tài khoản** | Phân tích chuỗi VietQR mẫu khớp `49.000 ₫` nhưng vẫn yêu cầu xác minh chủ tài khoản do chưa có hồ sơ đối chiếu. |
| Đối chiếu QR | **QR MoMo cá nhân lệch số tiền** | Phân tích chuỗi mẫu `2\|99\|...` và dừng trước bước xác nhận vì số tiền `35.000 ₫` khác hóa đơn `49.000 ₫`. |
| Kiểm soát giao dịch | **Xác nhận hai lần** | Xác nhận giao dịch `C-2901` rồi bấm **Gửi lại xác nhận** → trả về cùng mã biên nhận và sổ chỉ ghi một bản ghi. |
| Kiểm soát giao dịch | **Thu ngân phát hành QR có chữ ký** | Bấm **Lấy QR từ thu ngân** → **Kiểm tra QR** → `ALLOW` mở bản xem trước để khách tự xác nhận. |
| Kiểm soát giao dịch | **QR có chữ ký thuộc một hóa đơn khác** | Phiếu `A-3501` nhưng quét QR đã ký cho `A-4901` → Policy Guardian giữ `HOLD` và ghi hồ sơ trên **TrustOps**. |
| Kiểm soát giao dịch | **QR có chữ ký bị sửa chữ ký** | Chữ ký mẫu bị sửa 1 ký tự → dòng **Chữ ký QR: Không hợp lệ**, Policy Guardian giữ `HOLD` (`INTENT_SIGNATURE_INVALID`) và ghi nhật ký vào **TrustOps**. |

## 6. Tạo hóa đơn mới và thử tải ảnh QR từ máy

1. Vào tab **Thu ngân**, chọn **Quầy**, nhập **Số tiền (₫)** rồi bấm **Lập hóa đơn** (hoặc phát hành **Payment Intent** có chữ ký).
2. Bấm **Tải QR** để lưu ảnh PNG về máy, sau đó bấm **Dùng** ở dòng hóa đơn vừa tạo để đưa thông tin sang màn **Thanh toán**.
3. Trong mục **Mã QR**, chọn **Tải ảnh QR** và mở ảnh vừa lưu (hỗ trợ PNG, JPEG, GIF, WebP, BMP tối đa 8 MB; giải mã trên trình duyệt bằng `jsQR`).
4. Bấm **Kiểm tra QR**, đối chiếu thông tin và xác nhận giao dịch mô phỏng, sau đó xem lại trong **Sổ giao dịch**.

## 7. Quyền riêng tư và làm mới phiên

- Trong mục **Quyền riêng tư**, có thể bật/tắt **Dùng vị trí mô phỏng trong phiên** và **Dùng lịch sử mẫu để gợi ý**, hoặc bấm **Xóa lịch sử mẫu** để xóa lịch sử gợi ý của phiên hiện tại.
- Bấm **Phiên demo mới** trên thanh công cụ để tạo lại bộ hóa đơn mẫu, Payment Intent, hồ sơ TrustOps và sổ giao dịch mới.
