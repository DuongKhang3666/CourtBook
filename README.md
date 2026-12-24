# CourtBook

Web đặt sân cầu lông và pickleball. Yêu cầu chi tiết nằm ở [PROJECT_SPEC.md](PROJECT_SPEC.md).

**Hiện trạng (milestone 1):** mới có khung chạy được. API có health check và Swagger, web có trang tạm, chưa có tính năng đặt sân.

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

4. Áp dụng migration (hiện chưa có migration nào, lệnh này để kiểm tra kết nối).

   ```sh
   pnpm db:deploy
   ```

5. Chạy API và web.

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

## Cổng

| Cổng | Dịch vụ       | Đổi bằng                                                          |
| ---- | ------------- | ----------------------------------------------------------------- |
| 3000 | Web (Next.js) | `pnpm --filter @courtbook/web dev -p <cổng>`, sửa cả `WEB_ORIGIN` |
| 4000 | API (NestJS)  | `PORT` và `API_URL` trong `.env`                                  |
| 5433 | PostgreSQL    | `POSTGRES_PORT` và `DATABASE_URL` trong `.env`                    |

PostgreSQL dùng 5433 để tránh đụng bản cài sẵn ở cổng 5432.

## Lệnh thường dùng

| Lệnh               | Việc                                                                       |
| ------------------ | -------------------------------------------------------------------------- |
| `pnpm dev`         | Chạy API, web và build lại `packages/shared` khi sửa                       |
| `pnpm lint`        | ESLint và kiểm tra định dạng Prettier                                      |
| `pnpm format`      | Định dạng lại code                                                         |
| `pnpm typecheck`   | Kiểm tra kiểu toàn repo                                                    |
| `pnpm test`        | Test của API (tự bật PostgreSQL tạm bằng Testcontainers, không cần `.env`) |
| `pnpm build`       | Build production                                                           |
| `pnpm db:migrate`  | Tạo và áp dụng migration mới khi phát triển                                |
| `pnpm db:deploy`   | Áp dụng các migration đã có                                                |
| `pnpm db:generate` | Sinh lại Prisma Client sau khi sửa schema                                  |
| `pnpm db:studio`   | Mở Prisma Studio để xem dữ liệu                                            |

Chạy bản build: `pnpm build`, rồi `pnpm --filter @courtbook/api start` và `pnpm --filter @courtbook/web start` ở hai cửa sổ.
Next.js chốt rewrite `/api/*` lúc build, nên `API_URL` phải đúng **trước khi** build.

## Cấu trúc thư mục

```text
apps/
  api/                 NestJS
    prisma/            schema và migration
    src/common/        cấu hình env, lỗi chung, requestId, Prisma, health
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
- Lỗi luôn có dạng `{ "code", "message", "details", "requestId" }`. `requestId` cũng nằm ở header `X-Request-Id` và trong log server.
- Trong code nghiệp vụ, ném `AppException` để tự đặt `code` và thông báo. Exception khác chỉ trả thông báo chung, tránh lộ chi tiết nội bộ.
- Kiểm tra đầu vào bằng Zod: `@Body(new ZodValidationPipe(schema))`.
- Lấy biến môi trường bằng `@Inject(ENV) env: Env`, không đọc `process.env` trong module.

## Lỗi hay gặp

| Hiện tượng                                                           | Cách xử lý                                                             |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| API dừng ngay với `Invalid environment variables`                    | Tạo `.env` ở thư mục gốc và điền đúng các biến được nêu tên            |
| `pnpm db:up` báo cổng đã được dùng                                   | Đổi `POSTGRES_PORT` và cổng trong `DATABASE_URL`                       |
| Health trả 503 `DATABASE_UNAVAILABLE`                                | Kiểm tra `docker compose ps`, chạy `pnpm db:up`                        |
| `pnpm test` báo không tìm thấy container runtime                     | Bật Docker rồi chạy lại. Lần đầu cần tải image nên lâu hơn             |
| `Cannot find module` tới `generated/prisma` hoặc `@courtbook/shared` | `pnpm db:generate && pnpm build:shared` (PowerShell 5: chạy từng lệnh) |
| Cảnh báo `Unsupported engine` khi cài                                | Nâng Node lên 24.15 trở lên                                            |
| Build web lỗi khi tải font                                           | Cần mạng: `next/font` tải Archivo từ Google Fonts lúc build            |
