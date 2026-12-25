# CourtBook: web đặt sân cầu lông/pickleball

> Tài liệu này là nguồn thông tin chính của project, viết cho một session Claude khác đọc rồi làm tiếp.
> "CourtBook" là tên tạm. Người dùng có thể đổi.

---

## 1. Tổng quan

**Vấn đề:** Nhiều sân nhận đặt lịch qua Zalo/điện thoại và ghi sổ, nên dễ trùng lịch, khách không biết giờ nào trống và chủ sân khó theo dõi doanh thu.

**Giải pháp:** Khách xem giờ trống, giữ chỗ và thanh toán online. Chủ sân quản lý lịch, giá và doanh thu ở một nơi.

**Vai trò:**

| Vai trò | Làm được gì |
|---|---|
| Khách vãng lai | Tìm cơ sở, xem sân và giờ trống |
| `CUSTOMER` | Đặt sân, thanh toán, xem/hủy đơn của mình, đánh giá |
| `OWNER` | Quản lý cơ sở, sân, giá, lịch và doanh thu **của mình** |
| `ADMIN` | Duyệt cơ sở, khóa tài khoản, xử lý hoàn tiền |

**Thuật ngữ:** `Venue` là cơ sở (một địa chỉ). `Court` là một sân cụ thể trong cơ sở. `Booking` là một lần chiếm sân trong một khoảng thời gian.

---

## 2. Phạm vi

### Bản đầu tiên (bắt buộc)
- Đăng ký, đăng nhập, đăng xuất, phân quyền
- Tìm cơ sở theo tên, quận/huyện, môn, ngày
- Xem lưới giờ trống theo ngày của từng sân
- Đặt sân, giữ chỗ 10 phút, trả tiền cọc qua VNPay sandbox, phần còn lại trả tại sân
- Xem và hủy đơn, tính tiền hoàn theo chính sách
- Chủ sân: CRUD cơ sở/sân/bảng giá, xem lịch, tạo đơn tại quầy, khóa giờ bảo trì
- Dashboard chủ sân: doanh thu, số đơn, tỷ lệ lấp đầy
- Admin: duyệt cơ sở, đánh dấu đã hoàn tiền

### Làm sau khi bản đầu đã deploy
- Cập nhật giờ trống realtime (SSE hoặc WebSocket)
- Email xác nhận và nhắc lịch
- Đánh giá cơ sở (chỉ người có đơn `COMPLETED`)
- Đăng nhập Google, bản đồ, đặt lịch cố định hằng tuần

### Không làm
App mobile, chat, tìm bạn chơi, giải đấu, mã giảm giá, tiền thật, microservices.

---

## 3. Công nghệ (đã chốt)

| Phần | Lựa chọn | Lý do |
|---|---|---|
| Frontend | Next.js (App Router), TypeScript, Tailwind, shadcn/ui | SSR cho trang công khai |
| Data phía client | TanStack Query, React Hook Form, Zod | Cache, form và validate |
| Backend | NestJS, TypeScript | Tách module rõ, có guard cho phân quyền |
| Database | PostgreSQL | Có exclusion constraint để chống trùng lịch |
| ORM | Prisma, kèm migration SQL viết tay | Exclusion constraint phải viết bằng SQL |
| Job định kỳ | `@nestjs/schedule` | Đủ cho quy mô này, chưa cần Redis/BullMQ |
| Test | Jest, Supertest, Testcontainers, Playwright | Test với PostgreSQL thật |
| API docs | Swagger/OpenAPI | Nhà tuyển dụng xem được ngay |
| Hạ tầng | Docker Compose, GitHub Actions | Chạy local và CI |

**Cấu trúc monorepo (pnpm workspaces):**

```text
courtbook/
├─ apps/
│  ├─ web/                 # Next.js
│  └─ api/                 # NestJS
│     ├─ prisma/           # schema, migrations, seed
│     ├─ src/modules/      # auth, users, venues, courts, pricing,
│     │                    # availability, bookings, payments, reports, admin
│     └─ test/
├─ packages/shared/        # Zod schema, enum, type dùng chung
├─ docker-compose.yml
├─ PROJECT_SPEC.md
└─ README.md
```

---

## 4. Quy tắc nghiệp vụ

### Thời gian
- Lưu `timestamptz`, hiển thị theo `Asia/Ho_Chi_Minh`.
- Khoảng thời gian luôn là nửa mở `[start, end)`: đơn 18:00–19:00 và 19:00–20:00 **không** trùng nhau.
- Giờ bắt đầu và kết thúc phải rơi vào phút 00 hoặc 30.
- Mỗi đơn dài 1–4 giờ, cho một sân, không qua nửa đêm.
- Phải nằm trong giờ mở cửa, đặt trước tối đa 14 ngày, không đặt giờ đã qua.
- Đơn tại quầy (`WALK_IN`) nhập được cả khi giờ đã bắt đầu, miễn là chưa kết thúc. Giá tính đủ cả khung giờ.
- Khóa giờ (`BLOCK`) được đặt trước tối đa 90 ngày, để lên lịch sửa sân.

### Giá
- Tiền là **số nguyên VND**, không dùng số thực.
- Giá/giờ phụ thuộc sân, loại ngày (`WEEKDAY`/`WEEKEND`) và khung giờ.
- Tính theo từng ô 30 phút rồi cộng lại. Ví dụ 16:30–18:00 với giá 80.000đ/giờ trước 17:00 và 120.000đ/giờ từ 17:00: 40.000 + 60.000 + 60.000 = **160.000đ**.
- Giá mỗi giờ phải lớn hơn 0 và là số chẵn, để nửa giờ vẫn là số nguyên.
- Các rule của một sân không được chồng nhau. Ô không có giá thì không đặt được.
- Backend tự tính giá. Không tin số tiền do frontend gửi.
- Lưu tổng tiền và tiền cọc vào đơn lúc đặt. Đổi bảng giá không ảnh hưởng đơn cũ.

### Tiền cọc
- Đơn `ONLINE` chỉ trả tiền cọc qua VNPay. Phần còn lại khách trả tại sân. Bản đầu không có lựa chọn trả đủ online.
- Tỷ lệ cọc theo giá trung bình mỗi giờ của đơn (tổng tiền / số giờ): dưới 150.000đ cọc **30%**, từ 150.000đ cọc **50%**.
- Làm tròn **lên** bội số 1.000đ và không vượt tổng tiền. Ví dụ đơn 160.000đ cho 1,5 giờ (khoảng 106.667đ/giờ) cọc 30% là 48.000đ, còn 112.000đ trả tại sân.
- Backend tự tính cọc, không tin số tiền do frontend gửi. So ngưỡng bằng số nguyên, không dùng số thực.
- Đơn `WALK_IN` và `BLOCK` không có cọc (0đ).

### Giữ chỗ
- Đơn online mới có trạng thái `PENDING_PAYMENT`, giữ chỗ 10 phút.
- Mỗi khách có tối đa 2 đơn đang chờ thanh toán.
- Trong thời gian giữ chỗ, khách được thử thanh toán lại.

### Hủy và hoàn tiền

| Trường hợp | Hoàn |
|---|---|
| Khách hủy trước giờ chơi từ 24 giờ | 100% |
| Từ 6 đến dưới 24 giờ | 50% |
| Dưới 6 giờ hoặc không đến | 0% |
| Chủ sân hủy | 100% |

- Tỷ lệ hoàn tính trên **tiền cọc khách đã trả**, không tính trên tổng tiền đơn.
- Khách và chủ sân chỉ hủy được đơn trước giờ bắt đầu. Đã đến giờ chơi thì không ai hủy được; khách vắng mặt thì chủ sân đánh dấu `NO_SHOW` và giữ tiền cọc.
- Đánh dấu `NO_SHOW` được từ giờ bắt đầu đến hết 24 giờ sau giờ kết thúc, kể cả khi đơn đã tự chuyển `COMPLETED`. Quá hạn thì không đổi được nữa.

Bản đầu không gọi API hoàn tiền: hệ thống ghi `REFUND_PENDING`, admin xử lý rồi đánh dấu `REFUNDED`.

### Trạng thái đơn

```text
PENDING_PAYMENT ─ thanh toán thành công ─> CONFIRMED ─ hết giờ chơi ─> COMPLETED
      │                                      ├─ khách/chủ sân hủy ─> CANCELLED
      ├─ quá 10 phút ─> EXPIRED              └─ khách không đến ───> NO_SHOW
      └─ khách hủy ───> CANCELLED

EXPIRED ─ tiền về muộn và giờ còn trống ─> CONFIRMED
COMPLETED ─ khách không đến, chưa quá 24 giờ sau trận ─> NO_SHOW
```

Đơn tại quầy (`WALK_IN`) và giờ khóa (`BLOCK`) được tạo thẳng ở `CONFIRMED`. Mọi chuyển trạng thái khác phải bị từ chối.

---

## 5. Database

| Bảng | Cột chính |
|---|---|
| `users` | id, email (unique, chữ thường), password_hash, full_name, phone, role, is_active |
| `refresh_tokens` | id, user_id, token_hash, family_id, expires_at, revoked_at |
| `venues` | id, owner_id, name, slug (unique), description, address, district, city, phone, open_minute, close_minute, status |
| `venue_images` | id, venue_id, url, sort_order |
| `courts` | id, venue_id, name, sport, is_active |
| `price_rules` | id, court_id, day_type, start_minute, end_minute, price_per_hour |
| `bookings` | xem SQL bên dưới; thêm code (unique), deposit_amount, customer_name, customer_phone, note, cancelled_at, cancelled_by, cancel_reason, created_by, created_at, updated_at |
| `payments` | id, booking_id, txn_ref (unique), amount, status, provider_txn_no, response_code, transaction_status, refund_amount, paid_at, refunded_at, refunded_by |
| `payment_events` | id, payment_id (nullable), raw_payload (jsonb), signature_valid, result_code, received_at |
| `reviews` (làm sau) | id, booking_id (unique), user_id, venue_id, rating 1–5, comment |

**Enum:**
- `role`: `CUSTOMER`, `OWNER`, `ADMIN`
- `sport`: `BADMINTON`, `PICKLEBALL`
- `venue.status`: `PENDING_APPROVAL`, `ACTIVE`, `REJECTED`, `SUSPENDED`
- `payment.status`: `PENDING`, `SUCCESS`, `FAILED`, `REFUND_PENDING`, `REFUNDED`

**Ghi chú:**
- `open_minute`, `start_minute`... là số phút tính từ 00:00 (0–1440). Ví dụ 17:00 là 1020.
- Một đơn có thể có nhiều `payments` do khách thử lại. Mỗi lần thử dùng `txn_ref` mới.
- Sân đã có đơn thì tắt bằng `is_active = false`, không xóa.
- `deposit_amount` là số nguyên, từ 0 đến `total_amount`. Đơn `ONLINE` có cọc lớn hơn 0, các nguồn khác bằng 0. `payments.amount` của mỗi lần thử bằng `deposit_amount` của đơn.
- Mỗi đơn có tối đa một payment `SUCCESS` (unique index một phần). Lần trả trùng thành `REFUND_PENDING`.

### SQL lõi: chống trùng lịch

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TYPE booking_status AS ENUM
  ('PENDING_PAYMENT','CONFIRMED','COMPLETED','NO_SHOW','CANCELLED','EXPIRED');
CREATE TYPE booking_source AS ENUM ('ONLINE','WALK_IN','BLOCK');

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  court_id uuid NOT NULL,            -- thêm REFERENCES courts(id)
  user_id uuid,                      -- thêm REFERENCES users(id)
  source booking_source NOT NULL,
  status booking_status NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  total_amount integer NOT NULL DEFAULT 0,
  hold_expires_at timestamptz,
  CONSTRAINT bookings_time_valid CHECK (end_at > start_at),
  CONSTRAINT bookings_amount_valid CHECK (total_amount >= 0),
  CONSTRAINT bookings_online_has_user
    CHECK (source <> 'ONLINE' OR user_id IS NOT NULL),
  CONSTRAINT bookings_pending_has_hold
    CHECK (status <> 'PENDING_PAYMENT' OR hold_expires_at IS NOT NULL),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    court_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (status IN ('PENDING_PAYMENT','CONFIRMED','COMPLETED','NO_SHOW'))
);
```

> Đã chạy thử đoạn SQL này trên PostgreSQL 19: 100 request đồng thời vào các khung giờ chồng nhau, lặp 10 lần, lần nào cũng chỉ 1 thành công và 99 nhận lỗi `23P01`. Đây là thử ở mức database. Project vẫn phải có test riêng qua API.
>
> Đo lại trong project: luôn chỉ 1 đơn thành công, nhưng khi `INSERT` thẳng, có lượt các request deadlock lẫn nhau và mất hơn 90 giây. Constraint quyết định ai được sân. Khóa ở luồng 6.1 có việc khác: khóa `users` để đếm đúng giới hạn đơn chờ, khóa `courts` để giá và trạng thái sân không đổi giữa chừng. Đo ở đợt 4: bỏ khóa `courts` vẫn không trùng lịch. Về tốc độ thì tùy tình huống: khi mọi khách giành đúng một giờ, bỏ khóa không chậm hơn; khi các khoảng giờ chồng một phần (mới đo một lần), bỏ khóa làm chậm hơn và 7/60 khách nhận 503. Lý do chính để khóa vẫn là giữ giá và trạng thái sân.

**Vì sao không kiểm tra bằng `SELECT` rồi `INSERT`:** hai request có thể cùng thấy trống rồi cùng ghi. Constraint để database quyết định, nên vẫn đúng khi chạy nhiều server. `UNIQUE(court_id, start_at)` cũng không đủ, vì không bắt được 18:00–20:00 trùng 19:00–21:00.

**Với Prisma:** tạo migration bằng `--create-only` rồi thêm SQL trên. Đọc kỹ các migration sinh ra sau đó để chắc chúng không xóa constraint.

---

## 6. Hai luồng quan trọng nhất

### 6.1. Tạo đơn
1. Kiểm tra đầu vào, sân đang hoạt động, giờ mở cửa và giới hạn đơn chờ.
2. Tính giá và tiền cọc ở backend.
3. Mở transaction:
   - Xem nhanh giờ này đã có người khác giữ chưa, có thì trả `SLOT_TAKEN` ngay, không phải chờ khóa. Đây chỉ là đường tắt, constraint vẫn là nơi quyết định.
   - Khóa dòng `users` của khách, rồi khóa dòng `courts` bằng `SELECT ... FOR NO KEY UPDATE`. Khóa `users` để giới hạn 2 đơn chờ không bị vượt khi gửi đồng thời, khóa `courts` để giá và trạng thái sân không đổi trong lúc tạo đơn. Mọi luồng khóa theo cùng thứ tự này để tránh deadlock.
   - Chuyển đơn `PENDING_PAYMENT` đã quá hạn và chồng giờ này sang `EXPIRED`.
   - `INSERT` đơn mới với `hold_expires_at = now() + 10 phút`.
4. Lỗi `23P01`: trả HTTP 409, mã `SLOT_TAKEN`.
5. Lỗi `40P01` (deadlock): thử lại tối đa 3 lần.
6. Trả đơn và thời điểm hết hạn cho frontend đếm ngược.

Bước dọn đơn quá hạn trong transaction là cần thiết: job chạy mỗi phút có thể trễ, và server miễn phí có thể đang ngủ. Job chỉ hỗ trợ dọn dẹp, tính đúng đắn không phụ thuộc vào nó.

### 6.2. Thanh toán VNPay sandbox

Người dùng tự đăng ký tài khoản sandbox tại <https://sandbox.vnpayment.vn/devreg/>.
Tài liệu: <https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html>. Đọc lại trước khi code.
Tài khoản sandbox của người dùng dùng tên miền `sandbox.vnpaytest.vn` (đã kiểm tra: chứng chỉ cấp cho VNPAY). Địa chỉ cổng thanh toán lấy từ `VNP_PAY_URL`, không viết cứng.

**Tạo URL thanh toán:**
- `vnp_Amount` = tiền cọc × 100.
- `vnp_CreateDate`, `vnp_ExpireDate` dạng `yyyyMMddHHmmss`, GMT+7. Đặt hạn bằng `hold_expires_at`.
- `vnp_TxnRef` là mã duy nhất cho mỗi lần thử.
- `vnp_OrderInfo` không dấu, không ký tự đặc biệt.
- Sắp xếp tham số theo tên, ký HMAC-SHA512 bằng secret ở backend.

**Return URL và IPN khác nhau:**
- *Return URL*: trình duyệt của khách quay về. **Chỉ hiển thị kết quả**, không cập nhật đơn.
- *IPN*: VNPay gọi thẳng server bằng `GET`, cần HTTPS công khai. **Chỉ IPN được xác nhận thanh toán.** Khi dev local cần tunnel.

**Xử lý IPN:**
1. Kiểm tra chữ ký, sai thì trả `97`. So sánh bằng `timingSafeEqual`.
2. Tìm và khóa `payment` theo `txn_ref` (`FOR UPDATE`), không có thì trả `01`.
3. Số tiền không khớp thì trả `04`.
4. Payment không còn `PENDING` thì trả `02`. Riêng payment đang `FAILED` mà nay VNPay báo đã trừ tiền (theo bước 5 hoặc mã `07` ở bước 6) thì xử lý tiếp như `PENDING`, để khách không mất tiền.
5. Chỉ coi là thành công khi cả `vnp_ResponseCode` và `vnp_TransactionStatus` đều là `00`.
6. Nếu thất bại: ghi `FAILED`, trả `00`. Đơn vẫn giữ chỗ đến hết hạn.
   - Riêng mã `07` (đã trừ tiền nhưng nghi ngờ gian lận), hoặc `vnp_ResponseCode` là `00` mà `vnp_TransactionStatus` là `07`: không xác nhận đơn, payment thành `REFUND_PENDING`, hoàn 100%, để admin thấy và xử lý.
7. Nếu thành công, khóa booking và xử lý:

| Trạng thái đơn | Xử lý |
|---|---|
| `PENDING_PAYMENT` | Đơn thành `CONFIRMED`, payment thành `SUCCESS` |
| `EXPIRED`, chưa đến giờ chơi | Thử chuyển lại `CONFIRMED` trong savepoint. Gặp `23P01` thì payment thành `REFUND_PENDING` |
| `EXPIRED` và đã qua giờ, `CANCELLED`, hoặc đơn đã trả bằng giao dịch khác | Payment thành `REFUND_PENDING`, hoàn 100% số đã trả |

8. Commit xong mới trả `00`. Lỗi ngoài dự kiến thì rollback và trả `99`.

VNPay gọi lại tối đa 10 lần, cách nhau 5 phút khi nhận `01`, `04`, `97`, `99` hoặc timeout. Vì vậy IPN **có thể đến sau khi hết 10 phút giữ chỗ** và có thể đến nhiều lần. Lưu các lần gọi vào `payment_events`, tối đa 20 dòng cho mỗi payment và 20 dòng mỗi 24 giờ cho lần gọi không khớp payment nào: endpoint này công khai, không giới hạn thì người lạ làm đầy database được. Hết hạn mức thì vẫn xử lý và trả lời bình thường, chỉ không ghi thêm dòng.

---

## 7. API (`/api/v1`)

| Method | Đường dẫn | Quyền |
|---|---|---|
| POST | `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout` | Công khai |
| GET | `/auth/me` | Đã đăng nhập |
| GET | `/venues?q=&district=&sport=&date=&page=&limit=` | Công khai |
| GET | `/venues/districts` (quận/huyện có cơ sở `ACTIVE`, cho bộ lọc) | Công khai |
| GET | `/venues/:slug` | Công khai |
| GET | `/venues/:id/availability?date=YYYY-MM-DD` | Công khai |
| POST | `/bookings/quote` | Công khai |
| POST | `/bookings` | CUSTOMER |
| GET | `/me/bookings`, `/bookings/:id` | Chủ đơn |
| POST | `/bookings/:id/cancel` | Chủ đơn hoặc chủ sân |
| POST | `/bookings/:id/payments` | Chủ đơn |
| GET | `/payments/vnpay/ipn` | VNPay (xác thực chữ ký) |
| GET | `/payments/vnpay/return` | Công khai, chỉ hiển thị |
| GET | `/owner/venues`, `/owner/venues/:id` | OWNER |
| POST, PATCH | `/owner/venues`, `/owner/venues/:id` | OWNER |
| POST, PATCH | `/owner/venues/:id/courts`, `/owner/courts/:id` | OWNER |
| PUT | `/owner/courts/:id/price-rules` | OWNER |
| GET | `/owner/venues/:id/calendar?from=&to=` | OWNER |
| POST | `/owner/courts/:id/walk-ins`, `/owner/courts/:id/blocks` | OWNER |
| POST | `/owner/courts/:id/walk-ins/quote` (giá đơn tại quầy, kể cả giờ đã bắt đầu) | OWNER |
| POST | `/owner/bookings/:id/no-show` | OWNER |
| GET | `/owner/reports/summary?venueId=&from=&to=` | OWNER |
| GET, POST | `/admin/venues`, `/admin/venues/:id/approve`, `/admin/venues/:id/reject` | ADMIN |
| GET | `/admin/venues/:id` (chi tiết gồm mô tả, mọi sân và bảng giá, để duyệt) | ADMIN |
| GET, POST | `/admin/refunds`, `/admin/refunds/:paymentId/complete` | ADMIN |

**Định dạng lỗi chung:**

```json
{
  "code": "SLOT_TAKEN",
  "message": "Khung giờ này vừa có người đặt. Vui lòng chọn giờ khác.",
  "details": {},
  "requestId": "..."
}
```

Khi có `date`, `/venues` chỉ trả cơ sở còn ít nhất 1 giờ trống liền nhau trong ngày đó, kèm `nextSlots` (tối đa 3 giờ bắt đầu gần nhất) cho card ở danh sách.

API công khai về giờ trống chỉ trả trạng thái ô, không lộ tên hay số điện thoại người đặt.

---

## 8. Màn hình

**Khách**
- `/`: tìm theo khu vực, môn, ngày
- `/venues`: danh sách, bộ lọc, phân trang
- `/venues/[slug]`: thông tin và lưới giờ trống
- `/checkout/[bookingId]`: tóm tắt, tiền cọc, đếm ngược, nút thanh toán
- `/payment/result`: hỏi lại trạng thái đơn từ API cho đến khi IPN được xử lý
- `/me/bookings`: sắp tới, đã chơi, đã hủy

**Chủ sân**
- `/owner/reports`: dashboard (`/owner` chuyển tới đây)
- `/owner/venues/[id]`: thông tin, sân, bảng giá
- `/owner/calendar`: lịch ngày/tuần, tạo đơn tại quầy, khóa giờ

**Admin**
- `/admin/venues`, `/admin/refunds`

**Lưới giờ trống** là màn hình quan trọng nhất:
- Hàng là sân, cột là ô 30 phút. Mobile xem từng sân một.
- Phân biệt trống, đã đặt, đang chọn và không mở bằng cả màu lẫn chữ/biểu tượng.
- Chỉ chọn được các ô liền nhau trên cùng một sân, tổng tiền cập nhật ngay.
- Gặp `SLOT_TAKEN` thì báo rõ và tải lại lưới.

Mọi trang có đủ trạng thái đang tải, rỗng và lỗi.

**Công thức dashboard:**
- Doanh thu = tổng tiền đơn `CONFIRMED` và `COMPLETED` + tiền cọc giữ lại từ đơn `NO_SHOW` và đơn đã hủy. Lọc theo ngày chơi. Đơn `CONFIRMED`, `COMPLETED` được coi là thu đủ, gồm cả phần trả tại sân.
- Số đơn = đơn `ONLINE` và `WALK_IN` ở `CONFIRMED`, `COMPLETED`, `NO_SHOW`. Không đếm đơn hủy, hết hạn và `BLOCK`.
- Tỷ lệ lấp đầy = giờ đã đặt (`ONLINE` + `WALK_IN`) / (giờ mở cửa − giờ `BLOCK`). "Đã đặt" tính các trạng thái như số đơn. Đếm theo ô 30 phút của từng sân.
  - Giờ mở cửa lấy theo cài đặt hiện tại, kể cả cho ngày đã qua, vì database không lưu lịch sử.
  - Sân tính từ ngày được tạo. Sân đã tắt chỉ tính khi có đơn trong kỳ.
  - Ô đã đặt luôn nằm trong mẫu số, kể cả ngoài giờ mở cửa hiện tại, nên tỷ lệ không vượt 100%.

---

## 9. Bảo mật
- Mật khẩu băm bằng Argon2id.
- Access token 15 phút, refresh token 7 ngày, cả hai trong cookie `httpOnly`, `Secure`, `SameSite=Lax`.
- Refresh token lưu dạng hash và xoay vòng. Token cũ bị dùng lại thì thu hồi cả `family_id`.
- Next.js rewrite `/api/*` sang backend để cookie cùng origin, tránh lỗi cookie bên thứ ba khi web và API khác domain. IPN gọi thẳng backend.
- Kiểm tra header `Origin` cho request thay đổi dữ liệu.
- Kiểm tra **quyền sở hữu** ngoài role: OWNER A không được sửa sân của OWNER B.
- Đăng ký công khai chỉ được chọn `CUSTOMER` hoặc `OWNER`. `ADMIN` chỉ tạo bằng seed.
- Rate limit theo IP cho đăng nhập, đăng ký và tạo đơn. Đăng nhập còn giới hạn 20 lần sai mỗi 5 phút theo email, vì IP có thể bị giả khi gọi thẳng API. Mật khẩu được băm lần lượt từng lượt, quá 10 lượt chờ thì trả 429.
- Secret chỉ nằm trong biến môi trường. Commit `.env.example`, không commit `.env`.
- Không ghi mật khẩu, token hay secret vào log.

**Biến môi trường:** `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WEB_ORIGIN`, `API_URL`, `VNP_TMN_CODE`, `VNP_HASH_SECRET`, `VNP_PAY_URL`, `VNP_RETURN_URL`

**Tùy chọn:** `PORT`, `TRUST_PROXY_HOPS` (số proxy trước API, mặc định 0), `RATE_LIMIT_ENABLED`, `SCHEDULER_ENABLED` (mặc định bật)

---

## 10. Test bắt buộc

**Unit**
- Tính giá qua nhiều khung giờ, ngày thường/cuối tuần
- Tiền cọc tại đúng ngưỡng 150.000đ/giờ, làm tròn lên 1.000đ, đơn qua nhiều khung giá
- Mức hoàn tiền tại đúng mốc 24 giờ và 6 giờ, tính trên tiền cọc
- Chuyển trạng thái hợp lệ và không hợp lệ
- Tạo và kiểm tra chữ ký VNPay

**Integration với PostgreSQL thật**
- 100 request đồng thời cùng khung giờ: đúng 1 thành công, còn lại 409
- Hai đơn sát nhau (18–19 và 19–20) đều thành công
- Đơn quá hạn không chặn người đặt mới dù job chưa chạy
- IPN gửi hai lần chỉ xử lý một lần
- IPN sai chữ ký hoặc sai số tiền không đổi dữ liệu
- IPN muộn, giờ còn trống: đơn được xác nhận
- IPN muộn, giờ đã mất: payment thành `REFUND_PENDING`
- OWNER A không truy cập được dữ liệu của OWNER B

**E2E**
- Đăng nhập → chọn giờ → giữ chỗ → IPN giả lập có chữ ký đúng → thấy đơn đã xác nhận

---

## 11. Milestone

| # | Nội dung | Xong khi |
|---|---|---|
| 1 | Monorepo, Docker Compose, NestJS, Next.js, Prisma, lint, CI | Clone về chạy được theo README, CI xanh |
| 2 | Auth và phân quyền | Đăng nhập được, test phân quyền pass |
| 3 | Cơ sở, sân, bảng giá, seed | Khách xem được danh sách và chi tiết |
| 4 | Lưới giờ trống và đặt sân | Test 100 request đồng thời pass |
| 5 | **Deploy lần đầu** | Có link công khai, đặt sân được |
| 6 | VNPay và hủy đơn | Thanh toán sandbox trọn luồng, test IPN pass |
| 7 | Lịch và dashboard chủ sân, trang admin | Số liệu khớp với seed |
| 8 | E2E, responsive, README, video demo | Người lạ dùng thử được không cần hướng dẫn |

Sau milestone 8 mới xét phần "làm sau", ưu tiên realtime.

**Seed:** 1 admin, 2 chủ sân, 5 khách, 4 cơ sở, 3–5 sân mỗi cơ sở, bảng giá đủ khung giờ, đơn trong 30 ngày qua và 7 ngày tới. Dữ liệu là hư cấu, không dùng tên hay số điện thoại thật.

**Deploy:** web lên Vercel, API và PostgreSQL lên nền tảng có hỗ trợ (Render, Railway, Neon...). Kiểm tra giới hạn gói miễn phí hiện hành trước khi chọn. PostgreSQL phải bật được `btree_gist`.

---

## 12. UI/UX

### 12.1. Ý tưởng chủ đạo

**Lưới giờ trống chính là mặt sân.** Giờ còn trống có màu thảm sân thật, ngăn nhau bằng vạch trắng. Giờ đã đặt là phần bị phủ bạt xám. Giờ đang chọn có màu vàng của bóng pickleball.

- Sân cầu lông màu xanh lá, sân pickleball màu xanh dương, nên nhìn là biết môn.
- Mọi điểm nhấn dồn vào lưới. Header, form và danh sách giữ đơn giản.
- Khách phải trả lời được "tối nay còn sân nào, giá bao nhiêu" trong vài giây.

**Không dùng:** gradient trang trí, đổ bóng ở mọi card, ảnh vận động viên làm nền, hiệu ứng trượt khi cuộn trang, nhãn viết hoa toàn bộ, emoji thay icon. Không sao chép giao diện hay logo của ứng dụng đặt sân có sẵn.

### 12.2. Design tokens

Khai báo thành CSS variables rồi nối vào theme của Tailwind và shadcn/ui. Component không viết mã màu trực tiếp.

| Token | Mã màu | Dùng cho |
|---|---|---|
| `court-badminton` | `#1B7355` | Giờ trống sân cầu lông, nút chính, link |
| `court-pickleball` | `#2C5FA3` | Giờ trống sân pickleball |
| `line` | `#FFFFFF` | Vạch sân, nền form, chữ trên màu sân |
| `ball` | `#E2EC45` | **Chỉ** dùng cho phần đang được chọn |
| `cover` | `#CDD6D2` | Giờ đã đặt |
| `ground` | `#EDF1EF` | Nền trang |
| `ink` | `#15241F` | Chữ chính |
| `muted` | `#51625B` | Chữ phụ trên nền `line` hoặc `ground` |
| `border` | `#7C8C85` | Viền ô nhập |
| `danger` | `#B3261E` | Lỗi, hủy đơn |
| `warning` | `#7A4F00` | Sắp hết giờ giữ chỗ |

**Độ tương phản đã tính theo WCAG** (chữ thường cần từ 4,5:1):

| Cặp màu | Tỷ lệ |
|---|---|
| `line` trên `court-badminton` | 5,79 |
| `line` trên `court-pickleball` | 6,42 |
| `ink` trên `ball` | 12,51 |
| `ink` trên `cover` | 10,85 |
| `muted` trên `ground` | 5,67 |
| `danger` trên `ground` | 5,74 |
| `warning` trên `ground` | 6,26 |

Ba điều cần nhớ:
- Không đặt chữ `muted` lên `cover` (chỉ 4,36). Dùng `ink`.
- `ball` gần như chìm trên nền sáng (1,13), nên phần đang chọn luôn có viền `ink` 2px.
- Vòng focus gồm 2 lớp, trắng ở trong và `ink` ở ngoài, để thấy rõ trên mọi nền.

**Chữ:** một font duy nhất là **Archivo** (biến thiên cả độ đậm lẫn độ rộng, có đủ dấu tiếng Việt và ký hiệu ₫). Cài bằng `next/font`, bật subset `vietnamese` và trục `wdth`.

| Vai trò | Cỡ/dòng | Đậm | Rộng (`wdth`) |
|---|---|---|---|
| Tiêu đề trang | 32/40, mobile 26/34 | 700 | 115 |
| Tiêu đề phần | 20/28 | 650 | 108 |
| Nội dung | 16/24 | 400 | 100 |
| Phụ chú | 14/20 | 400 | 100 |
| Số trong lưới, bảng | 14/20 | 550 | 88 |

- Giờ, tiền và đồng hồ đếm ngược dùng `font-variant-numeric: tabular-nums` để số không nhảy.
- Không dùng `line-height` dưới 1,25 vì dấu tiếng Việt dễ chạm nhau.

**Hình khối:**
- Khoảng cách theo bội số 4px. Nội dung rộng tối đa 1200px, căn trái.
- Lưới giờ bo góc 0 như vạch sân, nút và ô nhập 6px, hộp thoại 10px.
- Chỉ thanh đặt sân cố định và hộp thoại có đổ bóng.
- Icon Lucide, nét 1,75px. Icon đứng một mình phải có nhãn cho trình đọc màn hình.
- Bản đầu chỉ có giao diện sáng.

### 12.3. Lưới giờ trống

**Desktop:** hàng là sân, cột là ô 30 phút, mỗi ô tối thiểu 44 × 56px. Cột tên sân đứng yên khi cuộn ngang. Khi mở, lưới tự cuộn tới giờ trống gần nhất.

```text
[ T5 24 ] [ T6 25 ] [ T7 26 ] [ CN 27 ] ...        Giá mỗi 30 phút
           17:00   17:30   18:00   18:30   19:00   19:30   20:00
Sân 1     | 60k   | 60k   |██ 18:00–19:30 ✓ ██████| 60k   | 60k  |
Sân 2     |///// Đã đặt //////////|  60k  | 60k   | 60k   | 60k  |
Sân 3     | 60k   |Đang giữ       |///// Đã đặt //////////| 60k  |
------------------------------------------------------------------
Sân 1, T5 24/12, 18:00–19:30 (1,5 giờ)      180.000đ   [ Giữ chỗ ]
```

**Mobile (dưới 768px):** chọn sân bằng tab. Mỗi hàng là một giờ, chia thành 2 ô 30 phút, cao tối thiểu 48px. Trang chỉ cuộn dọc.

```text
< T5 24 | T6 25 | T7 26 >
[ Sân 1 ] [ Sân 2 ] [ Sân 3 ]

        :00          :30
17  |   60k     |   60k     |
18  |███ 18:00–19:30 ✓ █████|
19  |███████████|   60k     |
20  |// Đã đặt /|// Đã đặt /|
-----------------------------
18:00–19:30        180.000đ
[         Giữ chỗ           ]
```

**Trạng thái ô:**

| Trạng thái | Nền | Nội dung | Chọn được |
|---|---|---|---|
| Trống | Màu sân | Giá 30 phút | Có |
| Đang chọn | `ball`, viền `ink` | Khoảng giờ và dấu ✓, các ô gộp thành một khối | Có, để bỏ bớt |
| Đã đặt | `cover`, gạch chéo nhẹ | "Đã đặt" | Không |
| Đang giữ | `cover`, viền nét đứt | "Đang giữ" (có thể trống lại) | Không |
| Trống dưới 1 giờ | `ground`, viền màu sân | "Dưới 1 giờ" | Không |
| Không mở hoặc đã qua | `ground` | Để trống, có nhãn cho trình đọc màn hình | Không |

**Cách chọn giờ** (đơn tối thiểu 1 giờ, tối đa 4 giờ):
1. Chạm một ô: chọn luôn 1 giờ bắt đầu từ ô đó. Nếu ô kế sau không trống thì lấy ô liền trước.
2. Chạm ô khác cùng sân: kéo dài tới ô đó nếu mọi ô ở giữa đều trống và tổng không quá 4 giờ. Quá 4 giờ thì giữ lựa chọn cũ và báo giới hạn. Bị chắn ở giữa thì bắt đầu lựa chọn mới.
3. Chạm ô đầu hoặc ô cuối của khối đang chọn: bỏ ô đó, miễn là còn ít nhất 1 giờ.
4. Chạm sân khác: bắt đầu lựa chọn mới ở sân đó.
5. Luôn có nút "Bỏ chọn". Không bắt người dùng kéo thả.

Viết phần này thành hàm thuần `nextSelection(current, clickedSlot, slots)` để unit test dễ dàng, tách khỏi component.

**Bàn phím và trình đọc màn hình:**
- Dùng mẫu `grid` của WAI-ARIA: Tab vào lưới một lần, phím mũi tên để di chuyển, Enter hoặc Space để chọn.
- Mỗi ô có nhãn đầy đủ: "Sân 1, 18:00 đến 18:30, còn trống, 60.000 đồng". Ô giá từ 100.000đ hiện gọn "100k" nhưng vẫn đọc đủ số tiền; axe báo tên khác chữ, chấp nhận ngoại lệ này.
- Khoảng giờ và tổng tiền mới được đọc qua vùng `aria-live="polite"`.

### 12.4. Luồng đặt sân

```text
Tìm sân ─> Chi tiết và lưới giờ ─> Giữ chỗ ─> Thanh toán VNPay ─> Kết quả
                                     │
                       chưa đăng nhập: đăng nhập rồi quay lại,
                       giữ nguyên sân và giờ đã chọn
```

- Sân, ngày và giờ đang chọn nằm trên URL, để đăng nhập xong hoặc tải lại trang không bị mất.
- Khách xem giờ và giá thoải mái, chỉ cần đăng nhập khi bấm "Giữ chỗ".
- Bấm "Giữ chỗ" thì nút chuyển sang trạng thái đang xử lý và khóa lại, tránh bấm hai lần.
- Không báo thành công trước khi server trả lời.

**Trang chủ:** phần đầu là ô tìm (môn, khu vực, ngày) và ngay bên dưới là các cơ sở còn giờ tối nay. Không làm banner khẩu hiệu.

**Card cơ sở:** ảnh, tên, quận/huyện, môn, giá từ, và tối đa 3 giờ trống gần nhất. Chạm vào giờ sẽ mở thẳng lưới ở giờ đó.

**Trang cơ sở trên điện thoại:** ảnh thu nhỏ cạnh địa chỉ để thấy giờ và giá ngay màn đầu. Hàng tab sân và dòng "Giá trong ô là giá mỗi 30 phút" dính trên cùng khi cuộn, đổi sân thì giữ nguyên vị trí giờ. Chỗ chính khách đang giữ hiện "Bạn giữ".

**Đăng nhập giữa chừng:** nhắc giờ đã chọn và ghi rõ chỗ chưa được giữ.

**Checkout:** đầu trang ghi "Trả cọc 63.000đ trước 11:22 để giữ sân." kèm nút trả, thấy ngay không cần cuộn. Bên dưới là một cột gồm thông tin đơn, chính sách hủy viết bằng ngày giờ cụ thể ("Hủy trước 18:00 T4 23/12 được hoàn 100%"), tổng tiền, tiền cọc trả ngay, phần còn lại trả tại sân, đồng hồ và nút "Thanh toán cọc 54.000đ". Có dòng ghi rõ đây là môi trường thử nghiệm, không trừ tiền thật.

**Đồng hồ giữ chỗ:**
- Tính từ `hold_expires_at` và giờ server, không tin đồng hồ máy khách.
- Còn dưới 2 phút thì đổi sang `warning` kèm dòng chữ, không nhấp nháy.
- Trình đọc màn hình chỉ được báo ở mốc 5 phút, 2 phút và khi hết giờ.

**Trang kết quả:** hỏi API mỗi 2 giây, tối đa 30 giây, sau đó cho khách tự bấm kiểm tra lại.

| Tình huống | Hiển thị | Nút |
|---|---|---|
| Đang chờ IPN | "Đang xác nhận thanh toán. Bạn chưa cần thanh toán lại." | Không có |
| Quá 30 giây | "VNPay chưa gửi kết quả. Đơn sẽ tự cập nhật trong Đơn của tôi." | Kiểm tra lại |
| `CONFIRMED` | "Đã đặt sân", kèm mã đơn, giờ, địa chỉ | Xem đơn |
| Thất bại, còn giữ chỗ | "Thanh toán chưa thành công. Chỗ được giữ đến 18:42." | Thanh toán lại |
| `EXPIRED` | "Đã hết thời gian giữ chỗ." | Chọn giờ khác |
| `REFUND_PENDING` | "Tiền đến sau khi hết giờ giữ và sân đã có người đặt. Bạn sẽ được hoàn 100%." | Xem đơn |

**Hủy đơn:** hộp thoại ghi rõ số tiền được hoàn trước khi xác nhận. Hai nút là "Hủy đơn, nhận lại 27.000đ" và "Giữ đơn", không dùng "OK/Cancel".

### 12.5. Chủ sân và admin

**Lịch chủ sân** dùng lại component lưới, đổi nội dung ô:
- Ô hiện tên khách và nguồn đơn: online, tại quầy hoặc khóa giờ. Phân biệt bằng icon và chữ, không chỉ bằng màu.
- Chạm ô trống mở bảng bên phải (mobile là trang riêng) để tạo đơn tại quầy hoặc khóa giờ.
- Chạm đơn để xem chi tiết, hủy hoặc đánh dấu không đến.
- Mặc định xem theo ngày. Trên mobile chỉ có xem theo ngày.

**Dashboard:**
- Bộ lọc cơ sở và khoảng ngày nằm trên cùng, áp dụng cho cả trang.
- Ba số liệu: doanh thu, số đơn, tỷ lệ lấp đầy. Mỗi số có so sánh với kỳ trước.
- Hai biểu đồ cột: doanh thu theo ngày và tỷ lệ lấp đầy theo khung giờ. Biểu đồ thứ hai cho chủ sân biết giờ nào đang vắng.
- `/owner/reports/summary` cần trả thêm `previousPeriod`, `revenueByDay` và `occupancyByHour`.

**Bảng giá:** hiển thị thành dải thời gian trong ngày cho từng loại ngày. Khoảng chưa có giá phải hiện rõ là "Chưa có giá, khách không đặt được".

**Admin:** dùng bảng đơn giản, lọc theo trạng thái. Từ chối cơ sở bắt buộc nhập lý do. Chủ sân sửa thông tin cơ sở bị từ chối thì cơ sở tự về `PENDING_APPROVAL`.

### 12.6. Component

| Nhóm | Component |
|---|---|
| Từ shadcn/ui | Button, Input, Select, Dialog, Sheet, Tabs, Table, Skeleton, Toast |
| Tự viết | `SlotGrid`, `SlotCell`, `DateStrip`, `BookingBar`, `HoldCountdown`, `BookingStatus`, `PriceTimeline`, `VenueCard` |

**Nhãn trạng thái đơn** (dùng thống nhất toàn hệ thống):

| Enum | Khách thấy |
|---|---|
| `PENDING_PAYMENT` | Chờ thanh toán |
| `CONFIRMED` | Đã đặt |
| `COMPLETED` | Đã chơi |
| `NO_SHOW` | Không đến |
| `CANCELLED` | Đã hủy |
| `EXPIRED` | Hết hạn giữ chỗ |

**Mỗi màn hình có dữ liệu cần đủ 4 trạng thái:**
- *Đang tải:* skeleton đúng kích thước nội dung thật, để trang không bị giật.
- *Rỗng:* nói lý do và bước tiếp theo.
- *Lỗi:* nói chuyện gì xảy ra và có nút thử lại. Giữ nguyên dữ liệu đã nhập.
- *Có dữ liệu:* thử với tên rất dài và số tiền lớn.

### 12.7. Câu chữ

- Xưng hô "bạn", câu ngắn, động từ chỉ đúng việc sẽ xảy ra.
- Một hành động giữ một tên: nút "Giữ chỗ" thì thông báo là "Đã giữ chỗ".
- Định dạng: `180.000đ`, `18:00–19:30`, `T5 24/12`.

| Tình huống | Không viết | Viết |
|---|---|---|
| `SLOT_TAKEN` | Có lỗi xảy ra | Khung giờ này vừa có người đặt. Vui lòng chọn giờ khác. |
| Hết sân trong ngày | Không có dữ liệu | Ngày này đã kín sân. Thử ngày khác hoặc cơ sở gần đó. |
| Chưa có đơn | Danh sách trống | Bạn chưa đặt sân nào. [Tìm sân] |
| Quá 2 đơn chờ | Vượt giới hạn | Bạn đang giữ 2 chỗ. Thanh toán hoặc hủy một chỗ để đặt tiếp. |
| Sai đăng nhập | Email không tồn tại | Email hoặc mật khẩu chưa đúng. |

### 12.8. Responsive, chuyển động, accessibility

- Thiết kế từ 360px trở lên. Mốc chuyển: 768px và 1024px.
- Vùng chạm tối thiểu 44 × 44px. Thanh đặt sân trên mobile tính cả `safe-area-inset-bottom`.
- Chuyển động chỉ dùng để phản hồi thao tác: khối đang chọn giãn ra trong 150ms, hộp thoại 200ms. Tắt khi máy bật `prefers-reduced-motion`.
- Mục tiêu WCAG 2.2 AA. Dùng được toàn bộ luồng đặt sân bằng bàn phím.
- Form có `label` thật, lỗi nằm cạnh ô và nối bằng `aria-describedby`. Gửi lỗi thì focus vào ô sai đầu tiên.
- Phóng to trang 200% vẫn dùng được.
- Ảnh dùng `next/image` với kích thước cố định. Mục tiêu: LCP không quá 2,5 giây, CLS không quá 0,1, INP không quá 200ms. Đo ở đợt 8 bằng Lighthouse mobile: CLS đạt, LCP khoảng 4 giây, chưa đạt.

### 12.9. Làm phần nào ở milestone nào

| Milestone | Phần UI | Kiểm tra |
|---|---|---|
| 1 | Token, font, layout chung | Dấu tiếng Việt hiển thị đúng |
| 2 | Form đăng nhập, đăng ký | Dùng được bằng bàn phím |
| 3 | Trang chủ, danh sách, chi tiết | Đủ 4 trạng thái |
| 4 | `SlotGrid`, `BookingBar` | Unit test `nextSelection`, thử trên điện thoại thật |
| 6 | Checkout, kết quả, hủy đơn | Đủ 6 tình huống ở trang kết quả |
| 7 | Lịch, dashboard, bảng giá, admin | Số liệu khớp seed |
| 8 | Rà soát toàn bộ | axe không còn lỗi nghiêm trọng (trừ ngoại lệ ở nhãn ô giá), đo Lighthouse trên mobile |

Ở milestone 8, nhờ 3 người chưa từng thấy app đặt một sân 1,5 giờ trên điện thoại, không hướng dẫn. Ghi lại chỗ họ dừng lại hoặc bấm nhầm rồi sửa. Đây cũng là câu chuyện tốt để kể khi phỏng vấn.

---

## 13. README và CV

**README cần có:** link demo, tài khoản dùng thử (khách và chủ sân), ảnh/GIF, sơ đồ kiến trúc, ERD, cách chạy local, link Swagger, mục "Bài toán khó và cách giải". Ghi rõ thanh toán là sandbox.

**Mẫu cho CV** (chỉ ghi điều đã làm và số đã đo thật, thay phần trong ngoặc vuông):
- Xây dựng nền tảng đặt sân thể thao với Next.js, NestJS và PostgreSQL, gồm 3 vai trò người dùng.
- Chống đặt trùng bằng PostgreSQL exclusion constraint, kiểm thử [N] request đồng thời không phát sinh đơn trùng.
- Tích hợp VNPay sandbox với IPN idempotent, xử lý cả trường hợp thanh toán đến sau khi hết hạn giữ chỗ.
- Viết [N] test tự động và thiết lập CI/CD bằng GitHub Actions.

**Phải tự trả lời được khi phỏng vấn:**
1. Hai người đặt cùng lúc thì chuyện gì xảy ra?
2. Vì sao dùng exclusion constraint thay vì khóa trong code hoặc Redis lock?
3. Vì sao không cập nhật đơn ở Return URL?
4. IPN đến hai lần, hoặc đến khi đơn đã hết hạn thì sao?
5. Cron ngừng chạy thì hệ thống còn đúng không?
6. Vì sao lưu refresh token dạng hash và xoay vòng?
7. Nếu có 1.000 cơ sở thì phần nào nghẽn trước?
8. Người dùng bàn phím hoặc trình đọc màn hình đặt sân bằng cách nào?

---

## 14. Đội 8 agent: 1 lead và 7 thành viên

Mục này dành cho Claude Code. Mỗi agent là một file trong `.claude/agents/`.

```text
                Người dùng
                    │  duyệt, trả lời câu hỏi
                agent-lead            (session chính)
                    │  giao việc, merge, báo cáo
   ┌────────┬───────┼───────┬─────────┬──────┬─────┐
platform  data    auth   catalog   booking   ui    qa
```

### 14.1. agent-lead

**Phải chạy dưới dạng session chính**, không gọi như agent con, vì agent con không hỏi người dùng được. `.claude/settings.json` đã đặt `"agent": "agent-lead"`, nên mở Claude Code trong project là gặp lead. Cách khác: `claude --agent agent-lead`.

| Lead làm | Lead không làm |
|---|---|
| Giữ đúng công nghệ đã chốt ở mục 3 | Viết code tính năng |
| Chia đợt thành việc nhỏ, giao đúng agent | Tự quyết nghiệp vụ mà spec chưa nói |
| Chọn mức effort theo 14.4 | Bỏ qua lỗi nghiêm trọng của `qa-engineer` |
| Merge, xử lý xung đột, chạy toàn bộ test | Push, deploy, nhập secret |
| Tóm tắt, hỏi 3 câu phỏng vấn, chờ duyệt | Tự mở đợt mới khi chưa được duyệt |

Lead là agent duy nhất được sửa `PROJECT_SPEC.md`, và chỉ sửa sau khi người dùng đồng ý.

### 14.2. Bảy thành viên

| Agent | Phần sở hữu (chỉ agent này được sửa) | Mục cần đọc |
|---|---|---|
| `platform-engineer` | cấu hình ở thư mục gốc, `docker-compose.yml`, `.github/`, `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/common/`, `README.md` | 3, 9, 11 |
| `data-engineer` | `apps/api/prisma/`, `packages/shared/` | 4, 5, 7, 11 |
| `auth-engineer` | `apps/api/src/modules/auth/`, `apps/api/src/modules/users/`, `apps/api/test/auth/` | 1, 7, 9, 10 |
| `catalog-engineer` | `apps/api/src/modules/venues/`, `apps/api/src/modules/courts/`, `apps/api/src/modules/pricing/`, `apps/api/src/modules/reports/`, `apps/api/src/modules/admin/`, `apps/api/test/catalog/` | 4, 7, 8, 12.5 |
| `booking-engineer` | `apps/api/src/modules/availability/`, `apps/api/src/modules/bookings/`, `apps/api/src/modules/payments/`, `apps/api/test/booking/` | 4, 5, 6, 7, 10 |
| `ui-engineer` | `apps/web/src/` | 8, 12 |
| `qa-engineer` | `apps/web/e2e/`, `apps/api/test/qa/` | 4, 6, 9, 10, 12 |

### 14.3. Thứ tự chạy

**Không chạy cả 7 cùng lúc**, vì các phần phụ thuộc nhau. Mỗi đợt tối đa 3 agent song song.

**Trước đợt 1**, lead chạy `git init` (nếu chưa có) rồi commit `PROJECT_SPEC.md`, `CLAUDE.md` và `.claude/`, vì worktree cần một repo đã có commit.

**Ngoại lệ ở đợt 1:** `platform-engineer` được tạo khung ban đầu cho cả `apps/` và `packages/`. Từ đợt 2, phân công ở 14.2 có hiệu lực.

| Đợt | Milestone | Agent | Cách chạy |
|---|---|---|---|
| 1 | 1 | `platform-engineer`, rồi `data-engineer` | Lần lượt |
| 2 | 2 | `auth-engineer`, `ui-engineer` (token, layout, form) | Song song |
| 3 | 3 | `catalog-engineer`, `ui-engineer` (tìm sân, chi tiết), `data-engineer` (seed) | Song song |
| 4 | 4 | `booking-engineer`, `ui-engineer` (lưới giờ) | Song song |
| 5 | 5 | `platform-engineer` | Một mình, người dùng tự deploy |
| 6 | 6 | `booking-engineer` (VNPay, hủy), `ui-engineer` (checkout, kết quả) | Song song |
| 7 | 7 | `catalog-engineer` (báo cáo), `booking-engineer` (lịch, tại quầy, hoàn tiền), `ui-engineer` (chủ sân, admin) | Song song |
| 8 | 8 | `qa-engineer` (E2E), rồi agent sở hữu phần có lỗi | Lần lượt |

**Cuối mỗi đợt, lead:**
1. Merge từng nhánh vào `main`, chạy lại toàn bộ test sau mỗi lần merge.
2. Giao `qa-engineer` kiểm tra. Lỗi nghiêm trọng phải sửa xong mới đi tiếp.
3. Tóm tắt cho người dùng, hỏi 3 câu phỏng vấn về phần vừa làm, rồi **dừng chờ duyệt**.
4. Chỉ mở đợt mới khi `main` đã có đủ code đợt trước, vì worktree mới tách ra từ nhánh mặc định. Nếu repo có remote thì push `main` trước, sau khi người dùng đồng ý.

### 14.4. Model và effort

Project chỉ dùng **Claude Opus 5.6** và **Claude Sonnet 5.6**, cần Claude Code từ v2.1.354 (`claude update` để cập nhật). File agent ghi ID đầy đủ để không tự chuyển sang phiên bản khác.

| Agent | Model | Effort | Lý do |
|---|---|---|---|
| `agent-lead` | Opus 5.6 (`claude-opus-5-6`) | `high` | Đọc diff, merge, quyết định ảnh hưởng cả đội |
| `platform-engineer` | Sonnet 5.6 (`claude-sonnet-5-6`) | `medium` | Cấu hình quen thuộc, chạy là biết đúng sai |
| `data-engineer` | Opus 5.6 (`claude-opus-5-6`) | `high` | Schema sai thì mọi phần sau phải sửa theo |
| `auth-engineer` | Opus 5.6 (`claude-opus-5-6`) | `high` | Lỗi quyền làm lộ dữ liệu người khác |
| `catalog-engineer` | Sonnet 5.6 (`claude-sonnet-5-6`) | `medium` | Chủ yếu là CRUD, spec đã rõ |
| `booking-engineer` | Opus 5.6 (`claude-opus-5-6`) | `xhigh` | Tiền, trùng lịch, IPN đến muộn hoặc lặp |
| `ui-engineer` | Sonnet 5.6 (`claude-sonnet-5-6`) | `high` | Lưới giờ có logic chọn và accessibility khó |
| `qa-engineer` | Opus 5.6 (`claude-opus-5-6`) | `high` | Phải tìm ra lỗi mà agent khác bỏ sót |

**Nội quy:**
1. Bắt đầu ở mức mặc định trong bảng. Không nâng chỉ để "cho chắc".
2. Chỉ nâng khi sửa cùng một lỗi 2 lần chưa xong, hoặc QA tìm thấy lỗi nghiêm trọng.
3. Trước khi nâng, kiểm tra spec. Spec thiếu hoặc mơ hồ thì hỏi người dùng và sửa spec.
4. Tăng effort một bậc trước, chưa được mới đổi Sonnet 5.6 sang Opus 5.6. Xong việc thì về mặc định.
5. Việc nhỏ (sửa chữ, đổi màu, thêm seed): lead giao cho agent sở hữu với effort `low`.
6. Không hạ Opus 5.6 với đặt sân, thanh toán, phân quyền và migration.
7. Ở đợt 4 và 6, `qa-engineer` chạy `xhigh`.
8. `max` chỉ dùng cho lỗi rất khó và phải hỏi người dùng trước.

Người dùng đặt effort của lead bằng lệnh `/effort high` khi mở session, vì tài liệu chưa nói rõ mức ghi trong file có áp dụng cho session chính không.

Lead đổi mức cho một lần giao việc bằng tham số `effort` hoặc `model` khi gọi agent, không sửa file agent. Tham số `model` chỉ nhận tên ngắn: `opus` hiện là Opus 5.6, `sonnet` hiện là Sonnet 5.6.

### 14.5. Quy tắc chung

- **Mỗi file một chủ.** Cần sửa phần của agent khác thì báo lead, không tự sửa.
- **Chốt hợp đồng trước.** `packages/shared` phải có Zod schema của đợt đó trước khi backend và frontend chạy song song.
- **Chỉ `data-engineer` tạo migration.** Hai migration viết song song rất dễ xung đột.
- Thêm thư viện thì sửa `package.json` của app mình. Lead xử lý xung đột `pnpm-lock.yaml` bằng cách chạy lại `pnpm install`.
- Test dùng Testcontainers, để các worktree không tranh nhau một database hay cổng.
- Worktree mới không có `.env`. Test phải chạy được bằng giá trị giả, không cần secret thật.
- Không agent nào tự push, deploy, tạo tài khoản hay nhập secret.
- Spec chưa rõ về tiền, quyền hoặc trạng thái đơn thì dừng, gửi câu hỏi cho lead để lead hỏi người dùng.
- Báo cáo đúng kết quả test đã chạy. Không xóa hay bỏ qua test để qua CI.

### 14.6. Câu lệnh mẫu

| Khi nào | Nói với lead |
|---|---|
| Bắt đầu | "Đọc spec, rồi chạy đợt 1." |
| Đợt tiếp theo | "Duyệt. Chạy đợt 2." |
| Chưa hiểu phần vừa làm | "Khoan sang đợt mới. Giải thích lại phần [tên phần]." |
| Có lỗi | "[Mô tả lỗi]. Giao đúng agent sửa và viết test tái hiện trước." |
| Sắp hết hạn mức | "Chạy lần lượt từng agent, không song song." |
