# CourtBook

[![CI](https://github.com/DuongKhang3666/CourtBook/actions/workflows/ci.yml/badge.svg)](https://github.com/DuongKhang3666/CourtBook/actions/workflows/ci.yml)

Web đặt sân cầu lông và pickleball. Yêu cầu chi tiết nằm ở [PROJECT_SPEC.md](PROJECT_SPEC.md).

**Hiện trạng:** khách đăng ký, đăng nhập, tìm sân, xem lưới giờ trống, giữ chỗ, trả cọc qua VNPay sandbox, xem và hủy đơn. Chủ sân quản lý cơ sở, sân, bảng giá; xem lịch theo ngày hoặc tuần, tạo đơn tại quầy, khóa giờ, hủy đơn, đánh dấu khách không đến và xem báo cáo doanh thu. Admin duyệt cơ sở và ghi nhận các khoản đã hoàn (tiền được chuyển thủ công, ngoài hệ thống).

Muốn đưa lên Internet: xem [Deploy từng bước](#deploy-từng-bước).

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
    src/modules/       mỗi nghiệp vụ một module (reports còn rỗng)
    test/              test và helper Testcontainers
  web/                 Next.js, Tailwind, shadcn/ui
    src/app/           các trang, layout, design tokens (globals.css)
    src/components/    thành phần giao diện
    src/lib/           gọi API, phiên đăng nhập, hàm dùng chung
    e2e/               test Playwright
packages/shared/       schema Zod và kiểu dùng chung cho api và web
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

## Deploy từng bước

**Deploy** là chạy ứng dụng trên máy chủ để người khác mở được bằng một đường link. Project dùng ba dịch vụ miễn phí:

| Phần         | Dịch vụ            | Việc                       |
| ------------ | ------------------ | -------------------------- |
| Database     | Neon               | PostgreSQL                 |
| API (NestJS) | Render             | Đọc cấu hình `render.yaml` |
| Web          | Vercel (gói Hobby) | Đọc `apps/web/vercel.json` |

Trình duyệt chỉ nói chuyện với địa chỉ của web. Vercel chuyển tiếp `/api/*` sang Render (gọi là **rewrite**), nhờ vậy cookie đăng nhập thuộc đúng trang web. **Biến môi trường** là các giá trị cấu hình bạn gõ vào trang quản trị của dịch vụ, không nằm trong code.

Không commit và không gửi cho ai chuỗi kết nối, mật khẩu, secret.

### Giới hạn gói miễn phí

Xem lại các trang này trước khi làm, vì giới hạn có thể đổi (số liệu ghi ngày 25/12/2026).

| Dịch vụ | Giới hạn chính                                                                                                                    | Nguồn                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Neon    | Không cần thẻ. 1 GB mỗi project, 100 CU-giờ mỗi tháng (khoảng 400 giờ ở 0,25 CU), ngủ sau 5 phút rảnh, khôi phục được trong 6 giờ | [plans](https://neon.com/docs/introduction/plans), [pricing](https://neon.com/pricing) |
| Render  | 512 MB RAM, ngủ sau 15 phút không có request, thức mất khoảng 1 phút, 750 giờ mỗi tháng                                           | [free](https://render.com/docs/free), [pricing](https://render.com/pricing)            |
| Vercel  | Chỉ dùng cho mục đích cá nhân, phi thương mại. 100 GB băng thông mỗi tháng, log giữ 1 giờ                                         | [hobby](https://vercel.com/docs/plans/hobby), [terms](https://vercel.com/legal/terms)  |

Không dùng dịch vụ "ping" để giữ API luôn thức: API thức thì job mỗi phút đánh thức database, và Neon sẽ hết giờ miễn phí trước cuối tháng.

### 1. Đưa code lên GitHub

Đẩy nhánh `main` lên GitHub. Mở tab **Actions** của repo. Đúng khi lần chạy CI mới nhất có dấu xanh.

### 2. Tạo database trên Neon

1. Vào <https://neon.com>, đăng ký bằng tài khoản GitHub.
2. Tạo project: tên `courtbook`, Postgres **19** (giống máy bạn), region **AWS Asia Pacific (Singapore)**.
3. Nếu có mục chỉnh **compute** (sức mạnh máy database), đặt tối đa 0,25 CU để tiết kiệm giờ miễn phí.

### 3. Lấy hai chuỗi kết nối

**Chuỗi kết nối** là địa chỉ database kèm tên và mật khẩu, dạng `postgresql://...`. Bấm **Connect**, rồi chép hai chuỗi vào một chỗ tạm ngoài repo:

| Tên trong tài liệu này | Công tắc **Connection pooling** | Nhận ra bằng         | Dùng cho        |
| ---------------------- | ------------------------------- | -------------------- | --------------- |
| Chuỗi **pooled**       | Bật                             | Tên máy có `-pooler` | API khi chạy    |
| Chuỗi **direct**       | Tắt                             | Không có `-pooler`   | Migration, seed |

**Pooler** là bộ chia sẻ kết nối: nhiều request dùng chung ít kết nối. **Migration** là các file tạo và sửa bảng, cần kết nối thẳng.

### 4. Deploy API lên Render

1. Vào <https://render.com>, đăng ký bằng GitHub. Nếu bị đòi thẻ thì dừng lại và hỏi trước.
2. Bấm **New > Blueprint** (Blueprint là việc tạo dịch vụ theo file `render.yaml`), bấm **Connect** ở repo CourtBook, nhánh `main`.
3. Điền các biến Render hỏi:

   | Biến           | Dán gì                                                                       |
   | -------------- | ---------------------------------------------------------------------------- |
   | `DATABASE_URL` | Chuỗi pooled                                                                 |
   | `DIRECT_URL`   | Chuỗi direct                                                                 |
   | `WEB_ORIGIN`   | Tạm: `https://chua-co.example` (sửa ở bước 7)                                |
   | `API_URL`      | Tạm: `https://chua-co.example` (sửa ở bước 7)                                |
   | `VNP_*`        | Để trống (xem [Bật thanh toán VNPay sandbox](#bật-thanh-toán-vnpay-sandbox)) |

4. Bấm **Deploy Blueprint**. Lần build đầu mất vài phút.

Hai JWT secret (chuỗi bí mật để ký phiên đăng nhập) do Render tự sinh. Nếu tạo service bằng tay, sinh mỗi biến một giá trị khác nhau bằng lệnh sau, và điền các lệnh build, start theo `render.yaml`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Không dùng hai secret trong `.env.example`: chúng công khai, API từ chối chúng khi không chạy ở máy cá nhân.

**Đúng khi:** log có `All migrations have been successfully applied` rồi `API listening`, service ở trạng thái **Live**. Chép địa chỉ của service (dạng `https://courtbook-api.onrender.com`), mở thêm `/api/v1/health` ở cuối. Đúng khi thấy `{"status":"ok","database":"up"}`.

**Lỗi hay gặp:** `DIRECT_URL is not set` là thiếu biến. `Invalid environment variables` nêu tên biến sai. `P1000` hoặc `P1001` là chuỗi kết nối sai, thường do chép thiếu. Sửa ở **Environment**, rồi **Manual Deploy**. Khi migration lỗi, bản mới không chạy, bản cũ vẫn chạy.

### 5. Tạo dữ liệu mẫu (làm trước khi mở web)

Phải seed trước để tài khoản admin có mật khẩu riêng của bạn. Chạy trên máy bạn, trong PowerShell tại thư mục gốc repo (đã `pnpm install`). `Read-Host` để giá trị không nằm trong lịch sử lệnh.

```powershell
$env:DATABASE_URL = Read-Host 'Dan chuoi direct'
$env:SEED_REMOTE_HOST = Read-Host 'Ten may trong chuoi do (sau @, truoc /)'
$env:SEED_ADMIN_PASSWORD = Read-Host 'Mat khau admin moi, it nhat 12 ky tu'
pnpm db:seed
Remove-Item Env:DATABASE_URL, Env:SEED_REMOTE_HOST, Env:SEED_ADMIN_PASSWORD
```

Chạy cả dòng cuối, kể cả khi seed lỗi, để các lệnh sau không trỏ vào database thật.

**Đúng khi:** cuối lệnh có bảng doanh thu và ba dòng tài khoản. **Lỗi hay gặp:** lệnh từ chối vì `SEED_REMOTE_HOST` không đúng từng ký tự tên máy trong chuỗi (không kèm cổng).

Mật khẩu của khách và chủ sân mẫu (`courtbook-demo`) vẫn công khai để người xem đăng nhập được. Vì vậy đừng nhập thông tin thật vào bản này.

### 6. Deploy web lên Vercel

1. Vào <https://vercel.com>, đăng ký bằng GitHub, chọn gói **Hobby**.
2. **Add New > Project**, chọn **Import** ở repo CourtBook.
3. **Root Directory**: chọn `apps/web`. Framework tự nhận là Next.js.
4. **Environment Variables**: thêm `API_URL` = địa chỉ Render ở bước 4, **không** có `/` ở cuối.
5. Bấm **Deploy**.
6. Vào **Settings > Build and Deployment > Node.js Version**, chọn **24.x**, rồi **Deployments > Redeploy**.

**Đúng khi:** build xong và có địa chỉ ở mục **Domains**, ví dụ `https://courtbook.vercel.app`. Dùng địa chỉ này, không dùng địa chỉ preview dài (đăng nhập sẽ bị 403).

**Lỗi hay gặp:** `Set API_URL, without a trailing slash` là thiếu biến hoặc thừa `/`. Không tìm thấy `@courtbook/shared`: kiểm tra Root Directory là `apps/web` và tùy chọn cho phép dùng file ngoài Root Directory đang bật. Nếu log cài đặt báo lỗi phiên bản pnpm, thêm biến `ENABLE_EXPERIMENTAL_COREPACK` = `1` rồi deploy lại.

`API_URL` được ghi cứng vào web lúc build. Đổi biến này thì phải **Redeploy**.

### 7. Nối web và API

Trên Render, mở **Environment**, sửa rồi lưu (Render tự deploy lại):

| Biến         | Giá trị                                                    |
| ------------ | ---------------------------------------------------------- |
| `WEB_ORIGIN` | Địa chỉ web ở bước 6, ví dụ `https://courtbook.vercel.app` |
| `API_URL`    | Địa chỉ Render của API                                     |

**Đúng khi:** `<địa chỉ web>/api/v1/health` trả `{"status":"ok","database":"up"}`, và đăng nhập bằng `demo.khach1@example.test` được. **Lỗi 403** khi đăng nhập là `WEB_ORIGIN` không đúng địa chỉ đang mở.

### 8. Đặt `TRUST_PROXY_HOPS`

Request đi qua nhiều **proxy** (máy trung gian) trước khi tới API. Mỗi proxy ghi thêm một địa chỉ vào **bên phải** header `X-Forwarded-For`. `TRUST_PROXY_HOPS` là số mục API được tin, đếm từ bên phải. API cần số này để biết IP thật của khách, dùng cho giới hạn tần suất.

1. Mở `<địa chỉ web>/api/v1/health/live`. Thấy `clientIp` (IP API đang hiểu là của bạn) và `forwardedFor` (cả danh sách).
2. Mở <https://api64.ipify.org> để biết IP thật của bạn.
3. Trong `forwardedFor`, đếm từ **phải** sang tới IP của bạn. Ví dụ `IP-của-bạn, A, B` thì số đó là 3.
4. Trên Render, thêm biến `TRUST_PROXY_HOPS` bằng số vừa đếm, lưu, đợi deploy xong.
5. Mở lại bước 1. **Đúng khi** `clientIp` là IP của bạn. Thử thêm trên điện thoại dùng 4G.

Nếu đặt sai:

- **Nhỏ quá** (kể cả mặc định `0`): API thấy IP của proxy, mọi khách dùng chung bộ đếm. Vài người đăng nhập sai là tất cả bị chặn (429).
- **Lớn quá:** API lấy IP do người gọi tự viết, kẻ tấn công đổi số liên tục để né giới hạn khi dò mật khẩu.

Giới hạn còn lại: API có địa chỉ công khai (VNPay cần gọi vào), nên người gọi thẳng vào địa chỉ Render đi qua ít proxy hơn và có thể tự ghi IP giả. Riêng đăng nhập còn giới hạn 20 lần sai mỗi 5 phút **theo email**, nên đổi IP giả không né được khi dò mật khẩu một tài khoản. Bộ đếm cũng nằm trong bộ nhớ, API ngủ hoặc khởi động lại là mất.

### 9. Kiểm tra múi giờ

Trong Neon, mở **SQL Editor** và chạy `SHOW timezone;`. Đúng khi thấy `GMT` hoặc `UTC`. API cũng tự đặt UTC cho mọi kết nối của nó.

### 10. Đặt thử một sân

1. Mở web, đăng nhập `demo.khach1@example.test` / `courtbook-demo`.
2. Chọn một cơ sở, chọn ngày mai, chọn giờ **10:00 đến 11:00**, bấm **Giữ chỗ**.
3. **Đúng khi** thấy "Đã giữ chỗ" với đồng hồ đếm 10 phút và nút **Thanh toán cọc**, đơn có trong **Đơn của tôi**. Chưa bật VNPay thì bấm nút sẽ báo thanh toán đang tạm ngưng, xem [Bật thanh toán VNPay sandbox](#bật-thanh-toán-vnpay-sandbox).
4. Trong SQL Editor: `SELECT code, start_at FROM bookings ORDER BY created_at DESC LIMIT 1;`. Đúng khi `start_at` là **03:00+00** (10:00 giờ Việt Nam).

**Lần mở đầu tiên sau lúc rảnh** có thể hiện "Máy chủ đang khởi động hoặc gặp sự cố". API đang thức, đợi khoảng 1 phút rồi tải lại. Trước khi gửi link cho ai, hãy tự mở web để đánh thức.

### Quay lại bản trước

- **API:** Render, mục **Deploys**, bấm **Rollback** ở lần deploy tốt. Render tắt tự deploy sau đó: sửa lỗi xong thì bật lại trong **Settings**. Gói miễn phí chỉ giữ bản build cũ 7 ngày ([chi tiết](https://render.com/docs/rollbacks)).
- **Web:** Vercel, **Instant Rollback** (gói Hobby chỉ về bản ngay trước). Sau đó phải **Promote** một bản mới thì tự deploy mới chạy lại ([chi tiết](https://vercel.com/docs/instant-rollback)).
- **Database không quay lại theo code.** Migration đã chạy vẫn còn. Cần khôi phục dữ liệu thì dùng restore của Neon, trong vòng 6 giờ.

Sau lần đầu: đẩy lên `main` thì Vercel tự deploy, Render deploy sau khi CI xanh.

## Bật thanh toán VNPay sandbox

**Sandbox** là môi trường thử của VNPay, không trừ tiền thật. Không bật cũng được: app vẫn chạy, chỉ nút thanh toán báo đang tạm ngưng (API trả 503).

### Hai địa chỉ VNPay gọi về

**Return URL** là trang trình duyệt của khách được đưa về sau khi trả tiền; khách có thể đóng tab hoặc mở lại, nên trang này chỉ để xem. **IPN URL** là địa chỉ máy chủ VNPay tự gọi thẳng tới API để báo kết quả. Chỉ IPN mới đổi đơn sang đã xác nhận ([tài liệu VNPay](https://sandbox.vnpaytest.vn/apis/docs/thanh-toan-pay/pay.html)).

### 1. Lấy thông tin sandbox

Cần **mã website** (`vnp_TmnCode`) và **chuỗi bí mật** (`vnp_HashSecret`), VNPay gửi qua email khi [đăng ký thử](https://sandbox.vnpayment.vn/devreg). Chuỗi bí mật dùng để ký dữ liệu: không commit, không chụp màn hình gửi đi.

### 2. Điền bốn biến

| Biến              | Giá trị ở máy (`.env`)                 | Giá trị trên Render            |
| ----------------- | -------------------------------------- | ------------------------------ |
| `VNP_TMN_CODE`    | Mã website                             | Mã website                     |
| `VNP_HASH_SECRET` | Chuỗi bí mật                           | Chuỗi bí mật                   |
| `VNP_PAY_URL`     | URL thanh toán TEST trong email VNPay  | Giống ở máy                    |
| `VNP_RETURN_URL`  | `http://localhost:3000/payment/result` | `<địa chỉ web>/payment/result` |

- **Ở máy:** sửa `.env`, rồi tắt và chạy lại `pnpm dev`.
- **Render, tạo Blueprint lần đầu:** Render hỏi bốn biến trong form.
- **Render, đã tạo từ trước:** Render **không** hỏi biến `sync: false` mới thêm vào `render.yaml` ([tài liệu](https://render.com/docs/blueprint-spec)). Mở service, vào **Environment**, thêm từng biến, rồi bấm lưu và deploy lại.

**Đúng khi** bấm nút thanh toán cọc (bước 4) thì trình duyệt chuyển sang trang VNPay.

### 3. Khai IPN URL với VNPay

```text
https://<địa chỉ API trên Render>/api/v1/payments/vnpay/ipn
```

Dùng địa chỉ **Render**, không phải địa chỉ Vercel: VNPay gọi thẳng API.

Chỗ khai **chưa chắc chắn**. Tài liệu chính thức chỉ nói cần gửi URL này cho VNPay và URL phải là HTTPS. Vài nguồn không chính thức nói có thể tự sửa trong trang quản trị merchant sandbox, mục thông tin website (Terminal); với tài khoản dùng tên miền `sandbox.vnpaytest.vn`, thử đăng nhập trang quản trị ghi trong email đăng ký. Không thấy chỗ khai thì [liên hệ VNPay](https://sandbox.vnpaytest.vn/apis/contact/).

### 4. Trả thử một đơn

1. Đặt một sân trên web bằng tài khoản khách.
2. Ở trang "Đã giữ chỗ", bấm **Thanh toán cọc**. Link hết hạn cùng lúc giữ chỗ (10 phút), và trong phút cuối nút bị khóa.
3. Trả bằng thẻ trong trang [thẻ thử chính thức của VNPay](https://sandbox.vnpaytest.vn/apis/vnpay-demo/).
4. VNPay đưa bạn về `/payment/result`. Trang báo "Đang xác nhận thanh toán" rồi chuyển thành "Đã đặt sân" khi IPN tới. Sau 30 giây chưa có IPN thì trang có nút **Kiểm tra lại**.
5. Muốn thử hủy: bấm **Xem đơn**, rồi **Hủy đơn**. Tiền được hoàn ghi là "Chờ hoàn"; hệ thống không tự chuyển tiền.

**Đúng khi** đơn chuyển sang đã xác nhận. Xem IPN đã tới chưa, trong SQL Editor của Neon (ở máy: `pnpm db:studio`, bảng payment events):

```sql
SELECT received_at, result_code, signature_valid FROM payment_events ORDER BY received_at DESC LIMIT 5;
```

`result_code` là `00` là đã ghi nhận. Không có dòng nào là IPN chưa tới.

**API đang ngủ** thì lần gọi IPN đầu có thể quá hạn. VNPay gọi lại cách nhau 5 phút, tối đa 10 lần. Đơn vẫn được xác nhận nếu giờ đó còn trống; nếu người khác đã đặt thì khoản tiền chờ hoàn. Nên mở web cho API thức trước khi trả.

### Thử ở máy cá nhân

VNPay không gọi được vào `localhost`, nên trả tiền xong đơn **không** tự xác nhận: trang kết quả sẽ báo chưa nhận được kết quả. Muốn IPN tới máy bạn cần **tunnel**: một địa chỉ HTTPS công khai chuyển tiếp vào máy. Lúc đó ai có địa chỉ cũng gọi được API của bạn, nên làm trước hai việc:

1. Thay hai JWT secret trong `.env` bằng giá trị mới (lệnh ở bước 4 của "Deploy từng bước").
2. Đổi mật khẩu admin mẫu, trong PowerShell, rồi chạy lại API:

   ```powershell
   $env:SEED_ADMIN_PASSWORD = Read-Host 'Mat khau admin moi, it nhat 12 ky tu'
   pnpm db:seed
   Remove-Item Env:SEED_ADMIN_PASSWORD
   ```

Một cách tạo tunnel là [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/): cài xong chạy `cloudflared tunnel --url http://localhost:4000`, khai IPN URL là `<địa chỉ tunnel>/api/v1/payments/vnpay/ipn`. Địa chỉ đổi mỗi lần chạy, phải khai lại, nên thử IPN trên bản deploy thường dễ hơn. Xong thì tắt tunnel.

### Lỗi hay gặp khi thanh toán

| Hiện tượng                             | Cách xử lý                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 503 "Thanh toán online đang tạm ngưng" | Thiếu biến. Log API ghi tên biến thiếu                                                                        |
| Trang VNPay báo sai chữ ký             | `VNP_HASH_SECRET` chép thiếu, thừa dấu cách, hoặc là của mã website khác                                      |
| `result_code` là `97`                  | Như trên: API không kiểm được chữ ký của VNPay                                                                |
| Trang VNPay báo không tìm thấy website | `VNP_TMN_CODE` sai, hoặc `VNP_PAY_URL` thuộc môi trường khác với tài khoản. Lấy cả ba từ cùng một email VNPay |
| `HOLD_EXPIRED` khi tạo link            | Hết giờ giữ chỗ hoặc còn dưới 1 phút. Đặt lại                                                                 |
| Trả xong mà đơn vẫn chờ thanh toán     | IPN chưa tới: kiểm tra IPN URL đã khai, API đã thức, rồi đợi lần gọi lại                                      |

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
