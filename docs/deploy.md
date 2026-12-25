# Deploy từng bước

**Deploy** là chạy ứng dụng trên máy chủ để người khác mở được bằng một đường link. Project dùng ba dịch vụ miễn phí:

| Phần         | Dịch vụ            | Việc                       |
| ------------ | ------------------ | -------------------------- |
| Database     | Neon               | PostgreSQL                 |
| API (NestJS) | Render             | Đọc cấu hình `render.yaml` |
| Web          | Vercel (gói Hobby) | Đọc `apps/web/vercel.json` |

Trình duyệt chỉ nói chuyện với địa chỉ của web. Vercel chuyển tiếp `/api/*` sang Render (gọi là **rewrite**), nhờ vậy cookie đăng nhập thuộc đúng trang web. **Biến môi trường** là các giá trị cấu hình bạn gõ vào trang quản trị của dịch vụ, không nằm trong code.

Không commit và không gửi cho ai chuỗi kết nối, mật khẩu, secret.

## Giới hạn gói miễn phí

Xem lại các trang này trước khi làm, vì giới hạn có thể đổi (số liệu ghi ngày 25/12/2026).

| Dịch vụ | Giới hạn chính                                                                                                                    | Nguồn                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Neon    | Không cần thẻ. 1 GB mỗi project, 100 CU-giờ mỗi tháng (khoảng 400 giờ ở 0,25 CU), ngủ sau 5 phút rảnh, khôi phục được trong 6 giờ | [plans](https://neon.com/docs/introduction/plans), [pricing](https://neon.com/pricing) |
| Render  | 512 MB RAM, ngủ sau 15 phút không có request, thức mất khoảng 1 phút, 750 giờ mỗi tháng                                           | [free](https://render.com/docs/free), [pricing](https://render.com/pricing)            |
| Vercel  | Chỉ dùng cho mục đích cá nhân, phi thương mại. 100 GB băng thông mỗi tháng, log giữ 1 giờ                                         | [hobby](https://vercel.com/docs/plans/hobby), [terms](https://vercel.com/legal/terms)  |

Không dùng dịch vụ "ping" để giữ API luôn thức: API thức thì job mỗi phút đánh thức database, và Neon sẽ hết giờ miễn phí trước cuối tháng.

## 1. Đưa code lên GitHub

Đẩy nhánh `main` lên GitHub. Mở tab **Actions** của repo. Đúng khi lần chạy CI mới nhất có dấu xanh.

## 2. Tạo database trên Neon

1. Vào <https://neon.com>, đăng ký bằng tài khoản GitHub.
2. Tạo project: tên `courtbook`, Postgres **19** (giống máy bạn; bản 18 cũng được, toàn bộ test API đã chạy qua trên 18), region **AWS Asia Pacific (Singapore)**.
3. Nếu có mục chỉnh **compute** (sức mạnh máy database), đặt tối đa 0,25 CU để tiết kiệm giờ miễn phí.

## 3. Lấy hai chuỗi kết nối

**Chuỗi kết nối** là địa chỉ database kèm tên và mật khẩu, dạng `postgresql://...`. Bấm **Connect**, rồi chép hai chuỗi vào một chỗ tạm ngoài repo:

| Tên trong tài liệu này | Công tắc **Connection pooling** | Nhận ra bằng         | Dùng cho        |
| ---------------------- | ------------------------------- | -------------------- | --------------- |
| Chuỗi **pooled**       | Bật                             | Tên máy có `-pooler` | API khi chạy    |
| Chuỗi **direct**       | Tắt                             | Không có `-pooler`   | Migration, seed |

**Pooler** là bộ chia sẻ kết nối: nhiều request dùng chung ít kết nối. **Migration** là các file tạo và sửa bảng, cần kết nối thẳng.

## 4. Deploy API lên Render

1. Vào <https://render.com>, đăng ký bằng GitHub. Nếu bị đòi thẻ thì dừng lại và hỏi trước.
2. Bấm **New > Blueprint** (Blueprint là việc tạo dịch vụ theo file `render.yaml`), bấm **Connect** ở repo CourtBook, nhánh `main`.
3. Điền các biến Render hỏi:

   | Biến           | Dán gì                                                  |
   | -------------- | ------------------------------------------------------- |
   | `DATABASE_URL` | Chuỗi pooled                                            |
   | `DIRECT_URL`   | Chuỗi direct                                            |
   | `WEB_ORIGIN`   | Tạm: `https://chua-co.example` (sửa ở bước 7)           |
   | `API_URL`      | Tạm: `https://chua-co.example` (sửa ở bước 7)           |
   | `VNP_*`        | Để trống (xem [Bật thanh toán VNPay sandbox](vnpay.md)) |

4. Bấm **Deploy Blueprint**. Lần build đầu mất vài phút.

Hai JWT secret (chuỗi bí mật để ký phiên đăng nhập) do Render tự sinh. Nếu tạo service bằng tay, sinh mỗi biến một giá trị khác nhau bằng lệnh sau, và điền các lệnh build, start theo `render.yaml`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Không dùng hai secret trong `.env.example`: chúng công khai, API từ chối chúng khi không chạy ở máy cá nhân.

**Đúng khi:** log có `All migrations have been successfully applied` rồi `API listening`, service ở trạng thái **Live**. Chép địa chỉ của service (dạng `https://courtbook-api.onrender.com`), mở thêm `/api/v1/health` ở cuối. Đúng khi thấy `{"status":"ok","database":"up"}`.

**Lỗi hay gặp:** `DIRECT_URL is not set` là thiếu biến. `Invalid environment variables` nêu tên biến sai. `P1000` hoặc `P1001` là chuỗi kết nối sai, thường do chép thiếu. Sửa ở **Environment**, rồi **Manual Deploy**. Khi migration lỗi, bản mới không chạy, bản cũ vẫn chạy.

## 5. Tạo dữ liệu mẫu (làm trước khi mở web)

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

## 6. Deploy web lên Vercel

1. Vào <https://vercel.com>, đăng ký bằng GitHub, chọn gói **Hobby**.
2. **Add New > Project**, chọn **Import** ở repo CourtBook.
3. **Root Directory**: chọn `apps/web`. Framework tự nhận là Next.js.
4. **Environment Variables**: thêm `API_URL` = địa chỉ Render ở bước 4, **không** có `/` ở cuối.
5. Bấm **Deploy**.
6. Vào **Settings > Build and Deployment > Node.js Version**, chọn **24.x**, rồi **Deployments > Redeploy**.

**Đúng khi:** build xong và có địa chỉ ở mục **Domains**, ví dụ `https://courtbook.vercel.app`. Dùng địa chỉ này, không dùng địa chỉ preview dài (đăng nhập sẽ bị 403).

**Lỗi hay gặp:** `Set API_URL, without a trailing slash` là thiếu biến hoặc thừa `/`. Không tìm thấy `@courtbook/shared`: kiểm tra Root Directory là `apps/web` và tùy chọn cho phép dùng file ngoài Root Directory đang bật. Nếu log cài đặt báo lỗi phiên bản pnpm, thêm biến `ENABLE_EXPERIMENTAL_COREPACK` = `1` rồi deploy lại.

`API_URL` được ghi cứng vào web lúc build. Đổi biến này thì phải **Redeploy**.

## 7. Nối web và API

Trên Render, mở **Environment**, sửa rồi lưu (Render tự deploy lại):

| Biến         | Giá trị                                                    |
| ------------ | ---------------------------------------------------------- |
| `WEB_ORIGIN` | Địa chỉ web ở bước 6, ví dụ `https://courtbook.vercel.app` |
| `API_URL`    | Địa chỉ Render của API                                     |

**Đúng khi:** `<địa chỉ web>/api/v1/health` trả `{"status":"ok","database":"up"}`, và đăng nhập bằng `demo.khach1@example.test` được. **Lỗi 403** khi đăng nhập là `WEB_ORIGIN` không đúng địa chỉ đang mở. Mở địa chỉ Render không kèm đường dẫn sẽ được chuyển sang web, đó là đúng.

## 8. Đặt `TRUST_PROXY_HOPS`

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

## 9. Kiểm tra múi giờ

Trong Neon, mở **SQL Editor** và chạy `SHOW timezone;`. Đúng khi thấy `GMT` hoặc `UTC`. API cũng tự đặt UTC cho mọi kết nối của nó.

## 10. Đặt thử một sân

1. Mở web, đăng nhập `demo.khach1@example.test` / `courtbook-demo`.
2. Chọn một cơ sở, chọn ngày mai, chọn giờ **10:00 đến 11:00**, bấm **Giữ chỗ**.
3. **Đúng khi** thấy "Đã giữ chỗ" với đồng hồ đếm 10 phút và nút **Thanh toán cọc**, đơn có trong **Đơn của tôi**. Chưa bật VNPay thì bấm nút sẽ báo thanh toán đang tạm ngưng, xem [Bật thanh toán VNPay sandbox](vnpay.md).
4. Trong SQL Editor: `SELECT code, start_at FROM bookings ORDER BY created_at DESC LIMIT 1;`. Đúng khi `start_at` là **03:00+00** (10:00 giờ Việt Nam).

**Lần mở đầu tiên sau lúc rảnh** có thể hiện "Máy chủ đang khởi động hoặc gặp sự cố". API đang thức, đợi khoảng 1 phút rồi tải lại. Trước khi gửi link cho ai, hãy tự mở web để đánh thức.

## Quay lại bản trước

- **API:** Render, mục **Deploys**, bấm **Rollback** ở lần deploy tốt. Render tắt tự deploy sau đó: sửa lỗi xong thì bật lại trong **Settings**. Gói miễn phí chỉ giữ bản build cũ 7 ngày ([chi tiết](https://render.com/docs/rollbacks)).
- **Web:** Vercel, **Instant Rollback** (gói Hobby chỉ về bản ngay trước). Sau đó phải **Promote** một bản mới thì tự deploy mới chạy lại ([chi tiết](https://vercel.com/docs/instant-rollback)).
- **Database không quay lại theo code.** Migration đã chạy vẫn còn. Cần khôi phục dữ liệu thì dùng restore của Neon, trong vòng 6 giờ.

Sau lần đầu: đẩy lên `main` thì Vercel tự deploy, Render deploy sau khi CI xanh.

## PostgreSQL `jit`

`jit` là việc PostgreSQL biên dịch một truy vấn nặng trước khi chạy. PostgreSQL 19 mặc định **tắt**; bản cũ hơn và một số nơi bật. Với báo cáo của chủ nhiều sân, bật `jit` làm chậm rõ: đo ở máy cá nhân (PostgreSQL 19 trong Docker, 100 sân, khoảng 440.000 đơn), truy vấn tỷ lệ lấp đầy một năm mất khoảng 0,6 giây khi tắt và 2,5 giây khi bật, phần lớn là thời gian biên dịch.

Kiểm tra trong SQL Editor của Neon bằng `SHOW jit;`. Nếu là `on`, tắt cho database của project (tên đứng sau dấu `/` cuối trong chuỗi kết nối):

```sql
ALTER DATABASE neondb SET jit = off;
```

Chỉ kết nối mới nhận giá trị này. Để database ngủ (khoảng 5 phút không dùng) hoặc mở lại SQL Editor, rồi `SHOW jit;` phải ra `off`.
