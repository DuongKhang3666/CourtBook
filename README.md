# CourtBook

[![CI](https://github.com/DuongKhang3666/CourtBook/actions/workflows/ci.yml/badge.svg)](https://github.com/DuongKhang3666/CourtBook/actions/workflows/ci.yml)

Web đặt sân cầu lông và pickleball. Yêu cầu chi tiết nằm ở [PROJECT_SPEC.md](PROJECT_SPEC.md).

**Hiện trạng:** đã có khung chạy được, schema database và phần nền của API. API mới có health check và Swagger, web có trang tạm, chưa có tính năng đặt sân.

Công nghệ: Next.js (App Router), NestJS, PostgreSQL, Prisma, pnpm workspaces, Docker Compose, GitHub Actions.

## Yêu cầu

| Công cụ              | Phiên bản                               |
| -------------------- | --------------------------------------- |
| Node.js              | 24 (nên dùng 24.15 trở lên)             |
| pnpm                 | 10.15 trở lên                           |
| Docker (kèm Compose) | Đang chạy. Cần cho database và cho test |

## Chạy lần đầu

Các lệnh dùng được trên PowerShell, macOS và Linux. Chạy tại thư mục gốc của repo.

1. Cài thư viện.

   ```sh
   pnpm install
   ```

2. Tạo file `.env` từ file mẫu. Giá trị mẫu đủ để chạy ở máy cá nhân.

   ```sh
   cp .env.example .env
   ```

3. Bật PostgreSQL. Lệnh chờ tới khi database sẵn sàng.

   ```sh
   pnpm db:up
   ```

4. Tạo bảng bằng migration. Chạy lại bước này mỗi khi kéo code có migration mới.

   ```sh
   pnpm db:deploy
   ```

5. Tạo dữ liệu mẫu: tài khoản, cơ sở, bảng giá và đơn đặt sân. Xem [Dữ liệu mẫu](#dữ-liệu-mẫu).

   ```sh
   pnpm db:seed
   ```

6. Chạy API và web.

   ```sh
   pnpm dev
   ```

Mở thử:

- Web: <http://localhost:3000>
- Health của API: <http://localhost:4000/api/v1/health>
- Health đi qua web (rewrite): <http://localhost:3000/api/v1/health>
- Swagger: <http://localhost:4000/api/v1/docs>

Health trả `{"status":"ok","database":"up"}` khi mọi thứ hoạt động.

Dừng: `Ctrl+C` cho app, `pnpm db:down` cho database (dữ liệu vẫn còn). Xóa luôn dữ liệu: `docker compose down -v`.

## Dữ liệu mẫu

Toàn bộ là hư cấu. Đăng nhập bằng một trong các tài khoản sau:

| Vai trò  | Email                                                     | Mật khẩu          |
| -------- | --------------------------------------------------------- | ----------------- |
| Khách    | `demo.khach1@example.test` tới `demo.khach5@example.test` | `courtbook-demo`  |
| Chủ sân  | `demo.chusan1@example.test`, `demo.chusan2@example.test`  | `courtbook-demo`  |
| Quản trị | `demo.admin@example.test`                                 | `courtbook-admin` |

Mật khẩu quản trị ở trên chỉ dùng cho database trên máy bạn. Bản deploy dùng mật khẩu riêng. Trước khi mở tunnel ra Internet, đặt `SEED_ADMIN_PASSWORD` rồi seed lại, vì mật khẩu này ai cũng đọc được.

- Đơn trải từ 30 ngày trước tới 7 ngày sau hôm nay. Chạy lại `pnpm db:seed` vào ngày khác để làm mới. Chạy lại trong cùng ngày cho cùng dữ liệu, trừ hai đơn đang chờ thanh toán: chúng luôn được giữ thêm 8 phút tính từ lúc chạy.
- Lệnh chỉ xóa và tạo lại dữ liệu mẫu (id bắt đầu bằng `de300000`). Tài khoản, cơ sở và đơn bạn tự tạo vẫn còn, kể cả đơn đặt trên sân mẫu: đơn mẫu nào trùng giờ với đơn của bạn thì bị bỏ ra.
- Thay đổi bạn làm trên chính dữ liệu mẫu (tên cơ sở, bảng giá, hủy đơn mẫu) trở về ban đầu.
- Cuối lệnh có bảng doanh thu, số đơn và tỷ lệ lấp đầy 30 ngày qua, tính độc lập với API để đối chiếu với dashboard.

### Seed cho bản deploy

Lệnh từ chối mọi database không nằm trên máy này. Muốn chạy thì đặt ba biến sau **chỉ trong cửa sổ terminal đang dùng**, không ghi vào `.env`:

| Biến                  | Giá trị                                                                  |
| --------------------- | ------------------------------------------------------------------------ |
| `DATABASE_URL`        | Chuỗi kết nối của database deploy                                        |
| `SEED_REMOTE_HOST`    | Đúng tên máy chủ trong chuỗi đó, ví dụ `db.example.com` (không kèm cổng) |
| `SEED_ADMIN_PASSWORD` | Mật khẩu quản trị, ít nhất 12 ký tự, giữ bí mật                          |

Mật khẩu của khách và chủ sân mẫu vẫn công khai ở bản deploy, để người xem đăng nhập được.

## Cổng

| Cổng | Dịch vụ       | Đổi bằng                                                          |
| ---- | ------------- | ----------------------------------------------------------------- |
| 3000 | Web (Next.js) | `pnpm --filter @courtbook/web dev -p <cổng>`, sửa cả `WEB_ORIGIN` |
| 4000 | API (NestJS)  | `PORT` và `API_URL` trong `.env`                                  |
| 5433 | PostgreSQL    | `POSTGRES_PORT` và `DATABASE_URL` trong `.env`                    |

PostgreSQL dùng 5433 để tránh đụng bản cài sẵn ở cổng 5432.

## Lệnh thường dùng

| Lệnh               | Việc                                                 |
| ------------------ | ---------------------------------------------------- |
| `pnpm dev`         | Chạy API, web và build lại `packages/shared` khi sửa |
| `pnpm lint`        | ESLint và kiểm tra định dạng Prettier                |
| `pnpm format`      | Định dạng lại code                                   |
| `pnpm typecheck`   | Kiểm tra kiểu toàn repo                              |
| `pnpm test`        | Test của `packages/shared` và API, không cần `.env`  |
| `pnpm build`       | Build production                                     |
| `pnpm db:migrate`  | Tạo và áp dụng migration mới khi phát triển          |
| `pnpm db:deploy`   | Áp dụng các migration đã có                          |
| `pnpm db:seed`     | Tạo hoặc làm mới dữ liệu mẫu                         |
| `pnpm db:generate` | Sinh lại Prisma Client sau khi sửa schema            |
| `pnpm db:studio`   | Mở Prisma Studio để xem dữ liệu                      |

Test của API tự bật PostgreSQL tạm bằng Testcontainers (cần Docker), không đụng database ở máy bạn.

Chạy bản build: `pnpm build`, rồi `pnpm --filter @courtbook/api start` và `pnpm --filter @courtbook/web start` ở hai cửa sổ.
Next.js chốt rewrite `/api/*` lúc build, nên `API_URL` phải đúng **trước khi** build.

## Cấu trúc thư mục

```text
apps/
  api/                 NestJS
    prisma/            schema, migration, dữ liệu mẫu (seed/) và test cho database
    src/common/        env, lỗi chung, HTTP (requestId, Origin, rate limit), lịch chạy, Prisma, health
    src/modules/       mỗi nghiệp vụ một module (hiện còn rỗng)
    test/              test và helper Testcontainers
  web/                 Next.js, Tailwind, shadcn/ui
    src/app/           trang, layout, design tokens (globals.css)
packages/shared/       code dùng chung cho api và web
docker-compose.yml     PostgreSQL cho máy cá nhân
.github/workflows/     CI: lint, typecheck, test, build
```

## Quy ước của API

- Mọi đường dẫn bắt đầu bằng `/api/v1`.
- Ghi log lỗi bằng cách đưa nguyên đối tượng lỗi vào `Logger` (`this.logger.error(error)`), không đưa `error.message` hay `error.stack`: lỗi database chứa dữ liệu, kể cả `passwordHash`. Không bật biến `DEBUG=prisma*` trên máy chủ.
- Lỗi luôn có dạng `{ "code", "message", "details", "requestId" }`. `requestId` cũng nằm ở header `X-Request-Id` và trong log server.
- Trong code nghiệp vụ, ném `AppException` để tự đặt `code` và thông báo. Exception khác chỉ trả thông báo chung, tránh lộ chi tiết nội bộ.
- Kiểm tra đầu vào bằng Zod: `@Body(new ZodValidationPipe(schema))`.
- Lấy biến môi trường bằng `@Inject(ENV) env: Env`, không đọc `process.env` trong module.
- Đọc cookie bằng `request.cookies`.
- Request `POST`, `PUT`, `PATCH`, `DELETE` phải có header `Origin` đúng bằng `WEB_ORIGIN`, nếu không sẽ nhận 403. `GET` không bị kiểm tra, nên IPN của VNPay gọi được.
- Giới hạn tần suất: gắn `@RateLimit(số lần, số giây)` lên route. Đếm theo IP, riêng từng route, vượt thì nhận 429. Route không gắn thì không bị giới hạn.
- Job định kỳ dùng `@Cron` hoặc `@Interval`. Test tắt job và rate limit (xem `test/helpers/app.ts`).

### Gọi thử API

- Swagger: nút "Try it out" cho request thay đổi dữ liệu chỉ chạy khi mở qua cổng web, <http://localhost:3000/api/v1/docs>. Mở ở cổng 4000 thì `Origin` là của API nên bị 403.
- curl hoặc Postman: thêm header `Origin: http://localhost:3000`.

## Khi deploy: tạo JWT secret mới

Hai secret trong `.env.example` là công khai, ai biết cũng tự ký được token `ADMIN`. Tạo hai giá trị khác nhau, mỗi lần chạy lệnh này cho một biến:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

API chỉ nhận giá trị mẫu khi `DATABASE_URL`, `WEB_ORIGIN` và `API_URL` đều trỏ về localhost và `NODE_ENV` khác `production`. Ngoài trường hợp đó nó dừng ngay khi khởi động. Nhờ vậy quên đặt `NODE_ENV` trên máy chủ vẫn an toàn. **Trước khi mở tunnel** để VNPay gọi vào máy của bạn, cũng phải đổi secret: lúc đó API ra Internet nhưng cấu hình vẫn trông như máy local.

## Khi deploy: đặt `TRUST_PROXY_HOPS`

API đứng sau proxy nên địa chỉ kết nối tới nó là của proxy. IP khách nằm trong header `X-Forwarded-For`: mỗi proxy ghi thêm một mục vào **bên phải**, còn phần bên trái do khách tự gửi được. `TRUST_PROXY_HOPS` là số proxy được tin, tính từ bên phải. Mặc định `0` là không tin header này.

Số đúng phụ thuộc nền tảng nên phải đo sau khi deploy:

1. Đặt `TRUST_PROXY_HOPS=1`, gọi một route có rate limit (ví dụ đăng nhập) qua web và xem header `X-RateLimit-Remaining`.
2. Gọi từ hai mạng khác nhau (wifi và 4G). Nếu hai bên dùng chung bộ đếm thì số đang nhỏ quá, tăng thêm 1 và thử lại.
3. Gọi lại kèm `X-Forwarded-For: 1.2.3.4` rồi đổi sang giá trị khác. Nếu bộ đếm quay về đầu thì số đang lớn quá, giảm đi 1.

Giới hạn còn lại: API có địa chỉ công khai (VNPay cần gọi IPN), nên người gọi thẳng vào API, bỏ qua web, đi qua ít proxy hơn và có thể tự ghi IP giả để né rate limit. Bộ đếm cũng nằm trong bộ nhớ: khởi động lại là mất, và không chia sẻ giữa nhiều bản chạy.

## Lỗi hay gặp

| Hiện tượng                                                           | Cách xử lý                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| API dừng ngay với `Invalid environment variables`                    | Tạo `.env` ở thư mục gốc và điền đúng các biến được nêu tên            |
| `pnpm db:up` báo cổng đã được dùng                                   | Đổi `POSTGRES_PORT` và cổng trong `DATABASE_URL`                       |
| Gọi `POST` bị 403 `FORBIDDEN`                                        | Mở web đúng địa chỉ trong `WEB_ORIGIN` (không dùng `127.0.0.1`)        |
| Health trả 503 `DATABASE_UNAVAILABLE`                                | Kiểm tra `docker compose ps`, chạy `pnpm db:up`                        |
| `pnpm test` báo không tìm thấy container runtime                     | Bật Docker rồi chạy lại. Lần đầu cần tải image nên lâu hơn             |
| `Cannot find module` tới `generated/prisma` hoặc `@courtbook/shared` | `pnpm db:generate && pnpm build:shared` (PowerShell 5: chạy từng lệnh) |
| `pnpm db:seed` báo lỗi `users_email_key` hoặc `venues_slug_key`      | Có tài khoản hoặc cơ sở tự tạo trùng email, slug với dữ liệu mẫu       |
| Cảnh báo `Unsupported engine` khi cài                                | Nâng Node lên 24.15 trở lên                                            |
| Build web lỗi khi tải font                                           | Cần mạng: `next/font` tải Archivo từ Google Fonts lúc build            |
