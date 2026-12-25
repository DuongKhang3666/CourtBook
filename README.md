# CourtBook

[![CI](https://github.com/DuongKhang3666/CourtBook/actions/workflows/ci.yml/badge.svg)](https://github.com/DuongKhang3666/CourtBook/actions/workflows/ci.yml)

Web đặt sân cầu lông và pickleball cho ba vai trò: khách tìm sân, giữ chỗ và trả cọc; chủ sân quản lý sân, lịch và doanh thu; admin duyệt cơ sở và xử lý hoàn tiền. Trọng tâm kỹ thuật là không bao giờ bán trùng một khung giờ và ghi đúng tiền khi cổng thanh toán báo lặp hoặc báo muộn. **Thanh toán chạy trên VNPay sandbox, không trừ tiền thật.**

Next.js (App Router), NestJS, PostgreSQL, Prisma, Zod, pnpm workspaces, Docker, GitHub Actions.

**Link demo:** <https://court-book-lake.vercel.app> (máy chủ miễn phí ngủ khi rảnh, lần mở đầu có thể chờ khoảng 1 phút). Muốn tự deploy: [docs/deploy.md](docs/deploy.md).

## Tài khoản dùng thử

Có sau khi chạy `pnpm db:seed`. Toàn bộ dữ liệu là hư cấu.

| Vai trò  | Email                       | Mật khẩu          |
| -------- | --------------------------- | ----------------- |
| Khách    | `demo.khach1@example.test`  | `courtbook-demo`  |
| Chủ sân  | `demo.chusan1@example.test` | `courtbook-demo`  |
| Quản trị | `demo.admin@example.test`   | `courtbook-admin` |

Khách và chủ sân dùng được cả trên link demo. Mật khẩu quản trị này chỉ dùng ở máy cá nhân; seed lên database ở nơi khác bắt buộc đặt mật khẩu riêng.

## Ảnh

<p>
  <img src="docs/images/tim-san.jpg" width="260" alt="Trang tìm sân trên điện thoại: ô tên, khu vực, môn, ngày và danh sách cơ sở kèm giá">
  <img src="docs/images/luoi-gio.jpg" width="260" alt="Lưới giờ trên điện thoại với tab chọn sân dính ở trên, đang chọn 17:00 đến 18:30 (1,5 giờ), thanh đặt sân ghi tổng tiền, tiền cọc và phần trả tại sân">
</p>

![Lịch của chủ sân theo ngày: mỗi sân một hàng, các đơn tại quầy nằm trên trục giờ](docs/images/lich-chu-san.jpg)

![Báo cáo của chủ sân: doanh thu, số đơn, tỷ lệ lấp đầy so với kỳ trước và hai biểu đồ](docs/images/bao-cao.jpg)

<img src="docs/images/hoan-tien.jpg" width="720" alt="Trang hoàn tiền của admin: các khoản chờ hoàn kèm mã giao dịch VNPay và nút đánh dấu đã chuyển tiền; khoản cuối có nhãn VNPay nghi ngờ giao dịch">

## Tính năng

- **Khách:** tìm sân theo tên, khu vực, môn, ngày; xem lưới giờ trống và giá; giữ chỗ 10 phút; trả cọc 30% hoặc 50% qua VNPay; xem đơn và hủy đơn, biết trước số tiền được hoàn.
- **Chủ sân:** quản lý cơ sở, sân, bảng giá theo khung giờ và ngày trong tuần; lịch theo ngày hoặc tuần; tạo đơn tại quầy, khóa giờ, hủy đơn, đánh dấu khách không đến; báo cáo doanh thu và tỷ lệ lấp đầy.
- **Admin:** duyệt, từ chối, tạm ngưng cơ sở; danh sách khoản cần hoàn và đánh dấu đã chuyển. Tiền được chuyển thủ công, ngoài hệ thống.

## Kiến trúc

```mermaid
flowchart LR
  browser[Trình duyệt]
  web[Next.js<br/>apps/web]
  api[NestJS<br/>apps/api]
  db[(PostgreSQL)]
  vnpay[VNPay sandbox]
  shared[[packages/shared<br/>schema Zod dùng chung]]

  browser -->|trang và /api/*| web
  web -->|rewrite /api/*, SSR| api
  api -->|Prisma| db
  browser -->|trang thanh toán| vnpay
  vnpay -->|IPN, gọi thẳng| api
  shared -.-> web
  shared -.-> api
```

Trình duyệt chỉ gọi địa chỉ của web, nên cookie đăng nhập là first-party. Riêng IPN do máy chủ VNPay gọi thẳng vào API.

## Database

```mermaid
erDiagram
  users ||--o{ refresh_tokens : "phiên đăng nhập"
  users ||--o{ venues : "sở hữu"
  venues ||--o{ venue_images : "có"
  venues ||--o{ courts : "có"
  courts ||--o{ price_rules : "có giá"
  courts ||--o{ bookings : "được đặt"
  users |o--o{ bookings : "khách đặt (user_id)"
  users ||--o{ bookings : "người tạo (created_by)"
  users |o--o{ bookings : "người hủy (cancelled_by)"
  bookings ||--o{ payments : "lần trả"
  payments |o--o{ payment_events : "lần gọi IPN"
  users |o--o{ payments : "admin hoàn (refunded_by)"

  users {
    uuid id PK
    text email UK
    text password_hash
    user_role role
    boolean is_active
  }
  refresh_tokens {
    uuid id PK
    uuid user_id FK
    text token_hash UK
    uuid family_id
    timestamptz expires_at
    timestamptz revoked_at
  }
  venues {
    uuid id PK
    uuid owner_id FK
    text slug UK
    text district
    text city
    int open_minute
    int close_minute
    venue_status status
  }
  venue_images {
    uuid id PK
    uuid venue_id FK
    text url
    int sort_order
  }
  courts {
    uuid id PK
    uuid venue_id FK
    sport sport
    boolean is_active
  }
  price_rules {
    uuid id PK
    uuid court_id FK
    day_type day_type
    int start_minute
    int end_minute
    int price_per_hour
  }
  bookings {
    uuid id PK
    text code UK
    uuid court_id FK
    uuid user_id FK
    uuid created_by FK
    uuid cancelled_by FK
    booking_source source
    booking_status status
    timestamptz start_at
    timestamptz end_at
    int total_amount
    int deposit_amount
    timestamptz hold_expires_at
  }
  payments {
    uuid id PK
    uuid booking_id FK
    uuid refunded_by FK
    text txn_ref UK
    int amount
    int refund_amount
    payment_status status
  }
  payment_events {
    uuid id PK
    uuid payment_id FK
    jsonb raw_payload
    boolean signature_valid
    text result_code
  }
```

Sơ đồ lược bớt một số cột. Bản đầy đủ: [schema.prisma](apps/api/prisma/schema.prisma). Ràng buộc `CHECK` và `EXCLUDE` nằm trong [migration SQL](apps/api/prisma/migrations/20261224133453_init/migration.sql).

## Bài toán khó và cách giải

### Hai người đặt cùng một giờ

Kiểm tra bằng `SELECT` rồi mới `INSERT` thì hai request có thể cùng thấy trống. PostgreSQL giữ luật này bằng [exclusion constraint](apps/api/prisma/migrations/20261224133453_init/migration.sql) `bookings_no_overlap`: cùng sân và khoảng giờ chồng nhau thì bản ghi sau bị từ chối, dù chạy bao nhiêu server. [booking-transaction.ts](apps/api/src/modules/bookings/booking-transaction.ts) đổi lỗi đó thành "khung giờ vừa có người đặt" và khóa hàng theo một thứ tự cố định để tránh deadlock. [Test](apps/api/test/booking/concurrency.spec.ts): 100 khách cùng đặt một giờ, lặp 5 lần, luôn đúng 1 đơn.

### IPN gửi lặp, đến muộn, sai thứ tự

[ipn.service.ts](apps/api/src/modules/payments/ipn.service.ts) kiểm chữ ký, khóa sân, payment và đơn rồi mới đọc trạng thái, nên gọi lại nhiều lần chỉ có tác dụng một lần. Tiền về sau khi hết giờ giữ chỗ: xác nhận nếu giờ đó còn trống, nếu không thì ghi chờ hoàn. Báo thất bại trước rồi báo thành công sau thì tiền vẫn được ghi nhận; chiều ngược lại không đổi gì. Trang trình duyệt quay về chỉ đọc, không xác nhận đơn.

### Cọc và tiền hoàn

[booking-rules.ts](apps/api/src/modules/bookings/booking-rules.ts) tính cọc và mức hoàn bằng số nguyên VND, là các hàm thuần nhận `now` làm tham số để test đúng tại ranh giới. Số tiền khách thấy trước khi bấm hủy và số được ghi khi [hủy](apps/api/src/modules/bookings/bookings.service.ts) do cùng một hàm tính. Database chỉ cho một payment `SUCCESS` mỗi đơn; lần trả thứ hai tự thành khoản chờ hoàn.

### Báo cáo của chủ nhiều sân

Đếm từng ô 30 phút cho mỗi sân, mỗi ngày tạo ra quá nhiều dòng. [report-queries.ts](apps/api/src/modules/reports/report-queries.ts) tính sức chứa bằng phép nhân (số ngày × ô trong giờ mở cửa), rồi chỉ cộng trừ phần do đơn và giờ khóa làm lệch. Báo cáo một năm của chủ 100 sân giảm từ khoảng 3 giây còn dưới 1 giây (đo ở máy cá nhân bằng Testcontainers).

### Đúng cả khi cron không chạy

Máy chủ miễn phí ngủ thì job cũng ngủ. Trạng thái hiển thị được tính theo giờ hiện tại (`statusAt` trong [booking-rules.ts](apps/api/src/modules/bookings/booking-rules.ts)), và luồng đặt sân tự dọn chỗ giữ đã hết hạn trước khi ghi. [Job mỗi phút](apps/api/src/modules/bookings/booking-status.job.ts) chỉ ghi lại điều đồng hồ đã quyết định.

## Test

Hơn 1.500 test Jest (`packages/shared`, web, API) và hơn 100 test Playwright trên trình duyệt.

```sh
pnpm test        # packages/shared, web và API; API chạy trên PostgreSQL thật (Testcontainers)
pnpm test:e2e    # Playwright trên bản build, với database tạm riêng
pnpm lint
pnpm typecheck
```

Cần Docker đang chạy, không cần `.env`, không đụng database của `pnpm dev`. Trước lần chạy E2E đầu: `pnpm --filter @courtbook/web exec playwright install chromium`. [CI](.github/workflows/ci.yml) chạy lint, typecheck, test, build và E2E.

## Chạy ở máy

Cần Node.js 24 (nên 24.15 trở lên), pnpm 10.15 trở lên và Docker đang chạy. Chạy tại thư mục gốc; các lệnh dùng được trên PowerShell, macOS và Linux.

```sh
pnpm install
cp .env.example .env   # giá trị mẫu đủ để chạy ở máy
pnpm db:up             # PostgreSQL ở cổng 5433
pnpm db:deploy         # tạo bảng
pnpm db:seed           # tài khoản và dữ liệu mẫu
pnpm dev
```

- Web: <http://localhost:3000>
- Swagger: <http://localhost:4000/api/v1/docs> (muốn "Try it out" cho request thay đổi dữ liệu thì mở qua web: <http://localhost:3000/api/v1/docs>)
- Health: <http://localhost:4000/api/v1/health> trả `{"status":"ok","database":"up"}`

Dừng: `Ctrl+C`, rồi `pnpm db:down` (dữ liệu vẫn còn). Trả tiền thử cần tài khoản VNPay sandbox: [docs/vnpay.md](docs/vnpay.md). Cổng, lệnh, cấu trúc thư mục, quy ước và lỗi hay gặp: [docs/development.md](docs/development.md).

## Giới hạn đã biết

- VNPay tự gọi IPN chỉ thử được sau khi deploy (hoặc qua tunnel). Đã trả thử thật trên sandbox bằng thẻ test; kết quả có chữ ký của VNPay được chuyển tay vào IPN ở máy cá nhân.
- Hoàn tiền làm thủ công: hệ thống chỉ ghi nhận, không gọi API hoàn của VNPay.
- Gói miễn phí của Render ngủ khi rảnh, lần mở đầu chờ khoảng 1 phút.
- Lọc theo quận gộp các quận trùng tên ở hai thành phố.
- Điểm Lighthouse mobile phần tốc độ khoảng 85; nội dung chính hiện sau khoảng 4 giây trên mạng 4G chậm giả lập, chưa đạt mục tiêu 2,5 giây.
- Chưa thử trên Safari, Firefox và trình đọc màn hình thật.
- Chưa thử với người dùng thật.
- Giới hạn tần suất nằm trong bộ nhớ của một máy chủ; khởi động lại là mất.

Yêu cầu và quy tắc nghiệp vụ đầy đủ: [PROJECT_SPEC.md](PROJECT_SPEC.md).
