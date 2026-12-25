# Phát triển

Phần cài đặt và chạy lần đầu ở [README](../README.md#chạy-ở-máy).

## Dữ liệu mẫu

Tài khoản ở [README](../README.md#tài-khoản-dùng-thử). Toàn bộ là hư cấu.

- Đơn trải từ 30 ngày trước tới 7 ngày sau hôm nay. Chạy lại `pnpm db:seed` vào ngày khác để làm mới. Chạy lại trong cùng ngày cho cùng dữ liệu, trừ hai đơn đang chờ thanh toán: chúng luôn được giữ thêm 8 phút tính từ lúc chạy.
- Lệnh chỉ xóa và tạo lại dữ liệu mẫu (id bắt đầu bằng `de300000`). Tài khoản, cơ sở và đơn bạn tự tạo vẫn còn, kể cả đơn đặt trên sân mẫu: đơn mẫu nào trùng giờ với đơn của bạn thì bị bỏ ra.
- Thay đổi bạn làm trên chính dữ liệu mẫu (tên cơ sở, bảng giá, hủy đơn mẫu) trở về ban đầu.
- Cuối lệnh có bảng doanh thu, số đơn và tỷ lệ lấp đầy 30 ngày qua, tính độc lập với API để đối chiếu với dashboard.

### Seed cho database ở nơi khác

Lệnh từ chối mọi database không nằm trên máy này. Muốn chạy thì đặt ba biến sau **chỉ trong cửa sổ terminal đang dùng**, không ghi vào `.env`:

| Biến                  | Giá trị                                                                  |
| --------------------- | ------------------------------------------------------------------------ |
| `DATABASE_URL`        | Chuỗi kết nối của database deploy                                        |
| `SEED_REMOTE_HOST`    | Đúng tên máy chủ trong chuỗi đó, ví dụ `db.example.com` (không kèm cổng) |
| `SEED_ADMIN_PASSWORD` | Mật khẩu quản trị, ít nhất 12 ký tự, giữ bí mật                          |

Mật khẩu của khách và chủ sân mẫu vẫn công khai ở bản deploy, để người xem đăng nhập được.

## Cổng

| Cổng | Dịch vụ       | Đổi bằng                                                                              |
| ---- | ------------- | ------------------------------------------------------------------------------------- |
| 3000 | Web (Next.js) | `pnpm --filter @courtbook/web dev -p <cổng>`, sửa cả `WEB_ORIGIN` và `VNP_RETURN_URL` |
| 4000 | API (NestJS)  | `PORT` và `API_URL` trong `.env`                                                      |
| 5433 | PostgreSQL    | `POSTGRES_PORT` và `DATABASE_URL` trong `.env`                                        |

PostgreSQL dùng 5433 để tránh đụng bản cài sẵn ở cổng 5432.

Tên project trong `docker-compose.yml` cố định là `courtbook`, nên hai bản clone trên cùng máy dùng chung một database. `docker compose down -v` ở bản này cũng xóa dữ liệu của bản kia.

## Lệnh thường dùng

| Lệnh               | Việc                                                 |
| ------------------ | ---------------------------------------------------- |
| `pnpm dev`         | Chạy API, web và build lại `packages/shared` khi sửa |
| `pnpm lint`        | ESLint và kiểm tra định dạng Prettier                |
| `pnpm format`      | Định dạng lại code                                   |
| `pnpm typecheck`   | Kiểm tra kiểu toàn repo                              |
| `pnpm test`        | Test của shared, web và API, không cần `.env`        |
| `pnpm build`       | Build production                                     |
| `pnpm test:e2e`    | Test trên trình duyệt thật (Playwright)              |
| `pnpm db:migrate`  | Tạo và áp dụng migration mới khi phát triển          |
| `pnpm db:deploy`   | Áp dụng các migration đã có                          |
| `pnpm db:seed`     | Tạo hoặc làm mới dữ liệu mẫu                         |
| `pnpm db:generate` | Sinh lại Prisma Client sau khi sửa schema            |
| `pnpm db:studio`   | Mở Prisma Studio để xem dữ liệu                      |

Test của API tự bật PostgreSQL tạm bằng Testcontainers (cần Docker), không đụng database ở máy bạn.

`pnpm test:e2e` cũng tự bật database tạm, build rồi chạy web và API ở các cổng riêng, không đụng app đang chạy bằng `pnpm dev`. Lần đầu cần tải trình duyệt:

```sh
pnpm --filter @courtbook/web exec playwright install chromium
```

Chạy bản build: `pnpm build`, rồi `pnpm --filter @courtbook/api start` và `pnpm --filter @courtbook/web start` ở hai cửa sổ.
Next.js chốt rewrite `/api/*` lúc build, nên `API_URL` phải đúng **trước khi** build.

## Cấu trúc thư mục

```text
apps/
  api/                 NestJS
    prisma/            schema, migration, dữ liệu mẫu (seed/) và test cho database
    src/common/        env, lỗi chung, HTTP (requestId, Origin, rate limit), lịch chạy, Prisma, health
    src/modules/       mỗi nghiệp vụ một module
    test/              test và helper Testcontainers
  web/                 Next.js, Tailwind, shadcn/ui
    src/app/           các trang, layout, design tokens (globals.css)
    src/components/    thành phần giao diện
    src/lib/           gọi API, phiên đăng nhập, hàm dùng chung
    e2e/               test Playwright
packages/shared/       schema Zod và kiểu dùng chung cho api và web
docs/                  hướng dẫn deploy, VNPay, phát triển; ảnh
docker-compose.yml     PostgreSQL cho máy cá nhân
render.yaml            cấu hình deploy API (Render)
scripts/               lệnh build cho Render
.github/workflows/     CI: lint, typecheck, test, build, test trình duyệt
```

## Quy ước của API

- Mọi đường dẫn bắt đầu bằng `/api/v1`.
- Ghi log lỗi bằng cách đưa nguyên đối tượng lỗi vào `Logger` (`this.logger.error(error)`), không đưa `error.message` hay `error.stack`: lỗi database chứa dữ liệu, kể cả `passwordHash`. Không bật biến `DEBUG=prisma*` trên máy chủ.
- Lỗi luôn có dạng `{ "code", "message", "details", "requestId" }`. `requestId` cũng nằm ở header `X-Request-Id` và trong log server.
- Trong code nghiệp vụ, ném `AppException` để tự đặt `code` và thông báo. Exception khác chỉ trả thông báo chung, tránh lộ chi tiết nội bộ.
- Kiểm tra đầu vào bằng Zod: `@Body(new ZodValidationPipe(schema))`.
- Lấy biến môi trường bằng `@Inject(ENV) env: Env`, không đọc `process.env` trong module.
- **Mọi route đều cần đăng nhập** nếu không nói gì khác (guard đặt cho toàn app). Ba decorator ở `modules/auth/auth.decorators.ts`:
  - `@Public()`: ai cũng gọi được.
  - `@Roles('OWNER')`: chỉ vai trò này, người khác nhận 403. Vai trò không nói ai sở hữu gì: kiểm tra chủ sở hữu bằng `ownership.ts`.
  - `@CurrentUser() user: User`: người đang đăng nhập. Không dùng trên route `@Public()`.
- Đọc cookie bằng `request.cookies`.
- Request `POST`, `PUT`, `PATCH`, `DELETE` phải có header `Origin` đúng bằng `WEB_ORIGIN`, nếu không sẽ nhận 403. `GET` không bị kiểm tra, nên IPN của VNPay gọi được.
- Giới hạn tần suất: gắn `@RateLimit(số lần, số giây)` lên route. Đếm theo IP, riêng từng route, vượt thì nhận 429. Route không gắn thì không bị giới hạn.
- Job định kỳ dùng `@Cron` hoặc `@Interval`. Test tắt job và rate limit (xem `test/helpers/app.ts`).

### Gọi thử API

- Swagger: nút "Try it out" cho request thay đổi dữ liệu chỉ chạy khi mở qua cổng web, <http://localhost:3000/api/v1/docs>. Mở ở cổng 4000 thì `Origin` là của API nên bị 403.
- curl hoặc Postman: thêm header `Origin: http://localhost:3000`.

## Lỗi hay gặp

| Hiện tượng                                                           | Cách xử lý                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| API dừng ngay với `Invalid environment variables`                    | Tạo `.env` ở thư mục gốc và điền đúng các biến được nêu tên            |
| `pnpm db:up` báo cổng đã được dùng                                   | Đổi `POSTGRES_PORT` và cổng trong `DATABASE_URL`                       |
| Gọi `POST` bị 403 `FORBIDDEN`                                        | Mở web đúng địa chỉ trong `WEB_ORIGIN` (không dùng `127.0.0.1`)        |
| Health trả 503 `DATABASE_UNAVAILABLE`                                | Ở máy: `docker compose ps`, `pnpm db:up`. Deploy: xem `DATABASE_URL`   |
| `pnpm test` báo không tìm thấy container runtime                     | Bật Docker rồi chạy lại. Lần đầu cần tải image nên lâu hơn             |
| `Cannot find module` tới `generated/prisma` hoặc `@courtbook/shared` | `pnpm db:generate && pnpm build:shared` (PowerShell 5: chạy từng lệnh) |
| `pnpm db:seed` báo lỗi `users_email_key` hoặc `venues_slug_key`      | Có tài khoản hoặc cơ sở tự tạo trùng email, slug với dữ liệu mẫu       |
| Cảnh báo `Unsupported engine` khi cài                                | Nâng Node lên 24.15 trở lên                                            |
| Build web lỗi khi tải font                                           | Cần mạng: `next/font` tải Archivo từ Google Fonts lúc build            |
