# Đúng Quầy · TrustFlow

**Đúng Quầy** là bản demo web cho ý tưởng **Agent hỗ trợ xác minh thanh toán đúng quầy và kiểm tra mã QR (TrustFlow)** gửi tham dự **MoMo Tech Contest 2026**. Bản mẫu thử nghiệm cách tách phần **gợi ý theo ngữ cảnh** (dùng vị trí mô phỏng, khung giờ và lịch sử để gợi ý quầy và số tiền) khỏi phần **đối chiếu dữ liệu xác định** (hồ sơ quầy, hóa đơn thu ngân, cấu trúc mã QR và chữ ký HMAC-SHA256), đồng thời giữ quyền xác nhận cuối cùng ở phía người dùng.

- **Bản chạy trực tuyến:** [https://dy6t5xgka2qr7.cloudfront.net/](https://dy6t5xgka2qr7.cloudfront.net/)
- **Tài khoản dùng thử:** Không cần đăng nhập — mỗi trình duyệt được tạo một phiên demo riêng qua cookie `dq_demo` (có thể bấm **Phiên demo mới** để đặt lại dữ liệu).
- **Tài liệu khác:** [Hướng dẫn sử dụng](HUONG-DAN-SU-DUNG.md) · [Hướng dẫn cài đặt trên Windows](HUONG-DAN-CAI-DAT.md)

> **Phạm vi mô phỏng:** Toàn bộ danh sách quầy, vị trí mô phỏng, hóa đơn thu ngân, mã QR mẫu, Payment Intent (`QTF1`) và sổ giao dịch đều là dữ liệu giả lập trong phạm vi demo. Ứng dụng không kết nối ví MoMo thật và không thực hiện giao dịch chuyển tiền thật.

---

## Các phần chính trong bản demo

1. **Chuyển đổi giữa `Local Ranker` và `Gemini Agent`:** Thanh công cụ phía trên có nút chuyển trực tiếp giữa bộ xếp hạng cục bộ (logistic regression) và gọi Google Gemini API (mặc định `gemini-3.5-flash-lite`, dự phòng lần lượt `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.1-flash-lite`).
2. **Gợi ý quầy và số tiền theo lịch sử:** Khi quét QR tĩnh tại quầy quen mà chưa có hóa đơn thu ngân, agent gợi ý quầy và điền sẵn một mức tiền tham khảo dựa trên lịch sử từng trả theo khung giờ kèm giải thích tiếng Việt. Khách hàng có thể sửa lại số tiền, và khi thu ngân có hóa đơn thì số tiền trên hóa đơn luôn được ưu tiên dùng thay cho gợi ý.
3. **Đọc và đối chiếu một số định dạng QR mẫu:** Hỗ trợ quét ảnh QR trên trình duyệt (PNG/JPEG/GIF/WebP/BMP) hoặc dán chuỗi QR. Backend phân tích mẫu **VietQR** (EMVCo TLV + CRC-16/CCITT), mẫu **QR MoMo cá nhân** (`2|99|...`), mã mô phỏng **`QDEMO1`** (CRC-16) và mẫu **Payment Intent có chữ ký `QTF1`** (HMAC-SHA256, nonce, hạn dùng 5 phút, dùng một lần).
4. **Phân vai xử lý trong luồng TrustFlow:**
   - `QR Forensics` (`read-only`): đọc định dạng và kiểm tra cấu trúc/CRC của mã QR.
   - `Payment Intent` (`read-only`): đối chiếu chữ ký HMAC-SHA256, thời hạn, mã đơn và hồ sơ quầy trong dữ liệu phiên.
   - `Policy Guardian` (`can-hold-never-release`): trả về `ALLOW` (chỉ mở bản xem trước) hoặc `HOLD` (không mở nút xác nhận và không tự giải phóng giao dịch).
   - `Human Boundary` (`Customer` và `TrustOps`): khách hàng là người tự bấm xác nhận thanh toán mô phỏng; màn hình **TrustOps** hiển thị **Agent Run**, **Audit Event Chain**, **Trợ lý gợi ý xử lý lỗi** (`advisory-only` — phân tích nguyên nhân lỗi bằng Gemini hoặc bộ đề xuất cục bộ, gợi ý phương án xử lý an toàn và hỏi lại người dùng xác nhận trước khi thực hiện) và ghi nhận giữ **Safety Hold** (nếu quét lại QR gốc sau khi rà soát sẽ tiếp tục bị chặn với mã `POST_REVIEW_RETRY_BLOCKED`).
5. **Hiển thị các bước xử lý:** Khung **Agent xử lý thế nào?** thể hiện 4 bước (`1. Xác định quầy` → `2. Hồ sơ & hóa đơn` → `3. Đọc & đối chiếu QR` → `4. Kiểm soát & duyệt`), căn cứ đã dùng và **Nhật ký xử lý** mở sẵn các lệnh tool backend vừa chạy.

---

## Cách chạy

Mã nguồn gồm hai bản backend dùng chung giao diện web (`Node.js` chạy trên bản trực tuyến và `Python + SQLite` để chạy thử cục bộ). Có thể chọn một trong hai cách sau:

### Cách 1: Chạy bằng Node.js

Yêu cầu **Node.js 20.19** trở lên.

```bash
npm ci
npm test
npm run dev
```

Mở trình duyệt tại `http://127.0.0.1:8787` (có thể đổi cổng với `npm run dev -- --port 8791`).

Để chạy theo cấu hình máy chủ giống bản triển khai trực tuyến (có endpoint `GET /health`):

```bash
npm ci
npm start
```

Mặc định máy chủ lắng nghe ở cổng `8080` (đổi qua biến môi trường `PORT`).

### Cách 2: Chạy bằng Python + SQLite

Yêu cầu **Python 3.11** trở lên và **Node.js 20.19+** (chỉ cần chạy `npm ci` lần đầu để lấy 2 tệp thư viện QR cho trình duyệt; phần Python chỉ dùng thư viện chuẩn).

```bash
npm ci
python -B -m python_backend.app
```

Mở trình duyệt tại `http://127.0.0.1:8788`. Dữ liệu phiên demo được lưu tại `.data/dung-quay-python.sqlite3` (có thể đổi bằng `--port` và `--database`).

Chạy bộ kiểm thử Python (19 ca kiểm thử, tự mô phỏng phản hồi Gemini nên không cần API key):

```bash
python -B -m unittest discover -s python_backend/tests -v
```

### Cấu hình Gemini và biến môi trường

Đặt `GEMINI_API_KEY` trước khi khởi động backend nếu muốn bật chế độ **Gemini Agent** (xem [Google AI Studio](https://aistudio.google.com/apikey) và [hướng dẫn trên Windows](HUONG-DAN-CAI-DAT.md)):

| Biến môi trường | Mặc định | Mục đích |
| --- | --- | --- |
| `GEMINI_API_KEY` | *(không đặt → dùng Local Ranker)* | Khóa Google Gemini API để bật nút **Gemini Agent** |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Model Gemini ưu tiên dùng cho gợi ý quầy và số tiền |
| `GEMINI_FALLBACK_MODELS` | `gemini-3.8-flash,gemini-3.6-flash,gemini-3.1-flash-lite` | Danh sách model thử tiếp khi gặp lỗi `404/500/502/503/504` hoặc quá thời gian chờ |
| `TRUSTFLOW_HMAC_KEY` | `demo-only-trustflow-signing-key` | Khóa ký và xác thực Payment Intent `QTF1` (HMAC-SHA256) |
| `PORT` | `8080` *(Node `npm start`)* | Cổng lắng nghe của `scripts/start.mjs` |
| `ORIGIN_VERIFY_SECRET` | *(không bắt buộc ở local)* | Giá trị kiểm tra header `X-Origin-Verify` khi chạy sau CloudFront |
| `PUBLIC_HOST` | *(đọc từ Host header)* | Tên miền công khai khi chạy sau proxy / CDN |

Nếu không đặt `GEMINI_API_KEY`, ứng dụng vẫn chạy ở chế độ **Local Ranker** và tự khóa nút **Gemini Agent** kèm ghi chú.

### Kiểm thử & đóng gói tài nguyên

```bash
npm test                                                    # 19 ca kiểm thử cho bản Node.js
python -B -m unittest discover -s python_backend/tests -v   # 19 ca kiểm thử cho bản Python
npm run build                                               # Sao chép tài nguyên tĩnh ra dist/
```

---

## Công nghệ sử dụng

| Phần | Công nghệ | Ghi chú |
| --- | --- | --- |
| **Giao diện (Frontend)** | HTML5, CSS3, Vanilla JavaScript (ES Modules) | Không dùng framework UI; hỗ trợ màn hình máy tính và điện thoại; biểu tượng inline SVG tự vẽ; tạo và giải mã QR trên trình duyệt |
| **Backend Node.js** | Node.js ≥ 20.19 (`node:http`, `node:crypto`, `node:stream`, Web Crypto API) | Cung cấp các route `/api/bootstrap`, `/api/agent/*`, `/api/cashier/*`, `/api/ops/cases/*` (`advise`, `remediate`, `decision`), `/api/qr`, `/health` |
| **Backend Python** | Python ≥ 3.11 (`http.server`, `sqlite3`, `hmac`, `hashlib`, `binascii`, `urllib.request`) | Bản chạy cục bộ dùng thư viện chuẩn Python và SQLite |
| **Gợi ý ngữ cảnh** | Google Gemini REST API (`gemini-3.5-flash-lite` + fallback) & Logistic Regression cục bộ | Bộ xếp hạng cục bộ học trên 18 mẫu tổng hợp trong mã; kết quả gợi ý chỉ mang tính hỗ trợ chọn quầy/số tiền |
| **Phân tích mã QR** | EMVCo VietQR TLV + CRC-16/CCITT, MoMo QR (`2\|99\|...`), `QDEMO1` CRC-16, `QTF1` HMAC-SHA256 | Kiểm tra định dạng, CRC, chữ ký và đối chiếu với hồ sơ quầy, hóa đơn trong phiên |
| **Triển khai trực tuyến** | AWS CloudFront + AWS Elastic Beanstalk (Amazon Linux 2023, Node.js 24) | Phục vụ HTTPS qua CloudFront, bật header bảo mật cơ bản, giới hạn cổng 80 cho CloudFront và xác thực header `X-Origin-Verify` |

---

## Tài sản có sẵn, Thư viện mã nguồn mở và Công cụ AI đã dùng

### 1. Tài sản có sẵn (Pre-existing Assets)

- Dự án **không sử dụng** tập dữ liệu bên thứ ba, hình ảnh/minh họa thương mại, bộ biểu tượng trả phí hay phông chữ bản quyền bên ngoài.
- Dữ liệu demo (3 quầy giả lập: *Cơm Góc Sân*, *Bún Quầy 02*, *Cà phê Hiên*; 3 vị trí mô phỏng; 4 hóa đơn mẫu `A-3501`, `B-3502`, `A-4901`, `C-2901`; lịch sử mua mẫu; 16 kịch bản demo và 18 ví dụ huấn luyện cục bộ) là dữ liệu tổng hợp được viết trực tiếp trong mã nguồn (`server/worker.mjs`, `python_backend/demo_data.py`, `test/fixtures/payment-qr.json`).
- Các biểu tượng nhỏ trong giao diện là SVG nội tuyến tự vẽ trong `public/app.js`; văn bản dùng phông chữ mặc định của hệ thống.

### 2. Thư viện mã nguồn mở (Open-Source Libraries)

Dự án chỉ cài **2 thư viện npm** (không có thư viện phụ thuộc gián tiếp trong `package-lock.json` và không dùng gói pip bên ngoài cho Python):

| Thư viện | Phiên bản | Giấy phép | Mục đích sử dụng |
| --- | --- | --- | --- |
| [`jsqr`](https://www.npmjs.com/package/jsqr) | `1.4.0` | Apache-2.0 | Giải mã ảnh QR người dùng tải lên ngay trên trình duyệt |
| [`qrcode-generator`](https://www.npmjs.com/package/qrcode-generator) | `1.4.4` | MIT | Tạo ảnh QR cho hóa đơn thu ngân, Payment Intent và mã mẫu trên giao diện |

### 3. Công cụ AI đã dùng (AI Tools Used)

- **Trong ứng dụng (Runtime):**
  - **Google Gemini API** (mặc định `gemini-3.5-flash-lite`, dự phòng `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.1-flash-lite`): hỗ trợ chọn quầy từ dữ liệu vị trí ẩn danh (`counter_1`, `counter_2`…), gợi ý số tiền tham khảo khi chưa có hóa đơn thu ngân, tư vấn cách xử lý khi QR/hóa đơn bị lệch ở màn **Thanh toán** (`POST /api/agent/advise-fix`) và chẩn đoán lỗi kèm câu hỏi xác nhận lại người dùng trong **TrustOps** (`advisory-only`).
- **Hỗ trợ trong quá trình phát triển (Development):**
  - **OpenAI Codex** và **Google Antigravity**: hỗ trợ lập trình giao diện/backend, viết ca kiểm thử tự động, kiểm tra hiển thị bằng Playwright, cấu hình triển khai AWS và biên soạn tài liệu.

---

## 16 kịch bản demo có sẵn

Trên màn hình **Thanh toán**, mục **Kịch bản demo** gồm 16 tình huống chia thành 3 nhóm (chi tiết từng bước ở [HUONG-DAN-SU-DUNG.md](HUONG-DAN-SU-DUNG.md)):

| Nhóm | Kịch bản |
| --- | --- |
| **Tìm quầy và số tiền (4)** | `Quầy quen, QR tĩnh` *(thử nút Local Ranker ↔ Gemini Agent và gợi ý số tiền)* · `Hai quầy cùng giá 35.000 ₫` (`B-3502`) · `Hóa đơn đổi thành 49.000 ₫` (`A-4901`) · `Tắt vị trí, tra phiếu cà phê` (`C-2901`) |
| **Đối chiếu QR (8)** | `QR ghi người nhận khác` · `QR sai số tiền hóa đơn` · `QR chứa liên kết ngoài` · `Quét hóa đơn khi chưa đưa phiếu` · `Cùng quầy, quét nhầm đơn bên cạnh` · `QR hóa đơn bị lỗi CRC` · `VietQR đúng giá, chưa rõ chủ tài khoản` · `QR MoMo cá nhân lệch số tiền` (`2\|99\|...`) |
| **Kiểm soát giao dịch (4)** | `Xác nhận hai lần` *(kiểm tra chống ghi trùng)* · `Thu ngân phát hành QR có chữ ký` (`ALLOW`) · `QR có chữ ký thuộc một hóa đơn khác` (`HOLD`) · `QR có chữ ký bị sửa chữ ký` (`HOLD` + TrustOps) |

---

## Cấu trúc thư mục

```text
demo-thanh-toan-dung-quay/
├── public/                 # Giao diện web (index.html, app.js, styles.css)
├── server/
│   └── worker.mjs          # API agent, phân tích QR, gọi Gemini và luồng TrustFlow (Node.js)
├── scripts/
│   ├── start.mjs           # Máy chủ Node.js cho môi trường triển khai (/health, X-Origin-Verify)
│   ├── dev.mjs             # Máy chủ Node.js chạy thử cục bộ (cổng 8787)
│   ├── assets.mjs          # Nạp tài nguyên tĩnh và 2 thư viện QR cho trình duyệt
│   └── build.mjs           # Sao chép tài nguyên tĩnh ra dist/
├── python_backend/         # Bản backend Python + SQLite (app, agent, gemini, payment_qr, store)
│   └── tests/test_api.py   # 19 ca kiểm thử cho bản Python
├── test/
│   ├── agent.test.mjs      # Kiểm thử API agent, QR và TrustFlow cho bản Node.js
│   ├── trustflow-ui.test.mjs
│   └── fixtures/payment-qr.json
├── drizzle/                # File SQL định nghĩa bảng phiên demo
├── Procfile                # Lệnh chạy cho Elastic Beanstalk (`web: node scripts/start.mjs`)
├── package.json            # Khai báo 2 thư viện: jsqr@1.4.0 và qrcode-generator@1.4.4
├── HUONG-DAN-SU-DUNG.md    # Hướng dẫn dùng thử 16 kịch bản
└── HUONG-DAN-CAI-DAT.md    # Hướng dẫn cài đặt cục bộ trên Windows PowerShell
```
