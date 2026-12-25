# Bật thanh toán VNPay sandbox

**Sandbox** là môi trường thử của VNPay, không trừ tiền thật. Không bật cũng được: app vẫn chạy, chỉ nút thanh toán báo đang tạm ngưng (API trả 503).

## Hai địa chỉ VNPay gọi về

**Return URL** là trang trình duyệt của khách được đưa về sau khi trả tiền; khách có thể đóng tab hoặc mở lại, nên trang này chỉ để xem. **IPN URL** là địa chỉ máy chủ VNPay tự gọi thẳng tới API để báo kết quả. Chỉ IPN mới đổi đơn sang đã xác nhận ([tài liệu VNPay](https://sandbox.vnpaytest.vn/apis/docs/thanh-toan-pay/pay.html)).

## 1. Lấy thông tin sandbox

Cần **mã website** (`vnp_TmnCode`) và **chuỗi bí mật** (`vnp_HashSecret`), VNPay gửi qua email khi [đăng ký thử](https://sandbox.vnpayment.vn/devreg). Chuỗi bí mật dùng để ký dữ liệu: không commit, không chụp màn hình gửi đi.

## 2. Điền bốn biến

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

## 3. Khai IPN URL với VNPay

```text
https://<địa chỉ API trên Render>/api/v1/payments/vnpay/ipn
```

Dùng địa chỉ **Render**, không phải địa chỉ Vercel: VNPay gọi thẳng API.

Chỗ khai **chưa chắc chắn**. Tài liệu chính thức chỉ nói cần gửi URL này cho VNPay và URL phải là HTTPS. Vài nguồn không chính thức nói có thể tự sửa trong trang quản trị merchant sandbox, mục thông tin website (Terminal); với tài khoản dùng tên miền `sandbox.vnpaytest.vn`, thử đăng nhập trang quản trị ghi trong email đăng ký. Không thấy chỗ khai thì [liên hệ VNPay](https://sandbox.vnpaytest.vn/apis/contact/).

## 4. Trả thử một đơn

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

## Thử ở máy cá nhân

VNPay không gọi được vào `localhost`, nên trả tiền xong đơn **không** tự xác nhận: trang kết quả sẽ báo chưa nhận được kết quả. Muốn IPN tới máy bạn cần **tunnel**: một địa chỉ HTTPS công khai chuyển tiếp vào máy. Lúc đó ai có địa chỉ cũng gọi được API của bạn, nên làm trước hai việc:

1. Thay hai JWT secret trong `.env` bằng giá trị mới (lệnh ở [bước 4 của "Deploy từng bước"](deploy.md#4-deploy-api-lên-render)).
2. Đổi mật khẩu admin mẫu, trong PowerShell, rồi chạy lại API:

   ```powershell
   $env:SEED_ADMIN_PASSWORD = Read-Host 'Mat khau admin moi, it nhat 12 ky tu'
   pnpm db:seed
   Remove-Item Env:SEED_ADMIN_PASSWORD
   ```

Một cách tạo tunnel là [cloudflared](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/): cài xong chạy `cloudflared tunnel --url http://localhost:4000`, khai IPN URL là `<địa chỉ tunnel>/api/v1/payments/vnpay/ipn`. Địa chỉ đổi mỗi lần chạy, phải khai lại, nên thử IPN trên bản deploy thường dễ hơn. Xong thì tắt tunnel.

## Lỗi hay gặp khi thanh toán

| Hiện tượng                             | Cách xử lý                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 503 "Thanh toán online đang tạm ngưng" | Thiếu biến. Log API ghi tên biến thiếu                                                                        |
| Trang VNPay báo sai chữ ký             | `VNP_HASH_SECRET` chép thiếu, thừa dấu cách, hoặc là của mã website khác                                      |
| `result_code` là `97`                  | Như trên: API không kiểm được chữ ký của VNPay                                                                |
| Trang VNPay báo không tìm thấy website | `VNP_TMN_CODE` sai, hoặc `VNP_PAY_URL` thuộc môi trường khác với tài khoản. Lấy cả ba từ cùng một email VNPay |
| `HOLD_EXPIRED` khi tạo link            | Hết giờ giữ chỗ hoặc còn dưới 1 phút. Đặt lại                                                                 |
| Trả xong mà đơn vẫn chờ thanh toán     | IPN chưa tới: kiểm tra IPN URL đã khai, API đã thức, rồi đợi lần gọi lại                                      |
