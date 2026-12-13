# NC41 Lab Backend API

REST API cho ứng dụng chỉnh ảnh giả lập màu film **NC41 Lab**, xây dựng với **NestJS + TypeScript (strict)**, **Neon PostgreSQL (Prisma ORM)**, **Google Sign-In** và **Google Drive** (lưu trực tiếp ảnh gốc/RAW & thumbnail vào Drive riêng của từng người dùng).

## 1. Yêu cầu môi trường

- Node.js >= 20
- Tài khoản [Neon DB](https://neon.tech) (PostgreSQL serverless)
- Google OAuth Client (đã cấu hình sẵn `oAuthClientId` trong `firebase-applet-config.json`, hoặc override qua `GOOGLE_OAUTH_CLIENT_ID`)

## 2. Cấu hình biến môi trường

```bash
cp .env.example .env
```

### Lấy connection string từ Neon DB
1. Vào **Neon Console** -> chọn project -> nhấn **Connect**.
2. Chọn tab **Connection string**:
   - Bật **Connection pooling** -> điền vào `DATABASE_URL` (dùng cho runtime).
   - Tắt **Connection pooling** -> điền vào `DIRECT_URL` (dùng cho `prisma migrate`).

### Tạo JWT secrets
```bash
openssl rand -hex 64
```
Tạo 2 chuỗi ngẫu nhiên khác nhau cho `JWT_ACCESS_SECRET` và `JWT_REFRESH_SECRET`.

## 3. Cài đặt & chạy Prisma Migration với Neon DB

```bash
npm install
npm run prisma:generate
npm run prisma:migrate -- --name init_google_drive
```

> Lưu ý: Luôn chạy `npm install` trước để dùng đúng **Prisma 6** đã khai báo trong `package.json` (tránh `npx` tự tải Prisma 7). Khi deploy production, chạy `npm run prisma:migrate:deploy`.

## 4. Chạy server local

```bash
npm run start:dev
```

- **Base URL:** `http://localhost:3000/api/v1`
- **Swagger UI:** `http://localhost:3000/api/docs`
- **Health check:** `GET http://localhost:3000/api/v1/health`

## 5. Luồng Đăng nhập Google & Lưu ảnh Google Drive

1. **Đăng nhập Google (duy nhất):**
   - Frontend lấy cấu hình public từ `GET /api/v1/auth/google/config` (hoặc `firebase-applet-config.json`) và mở popup **Sign in with Google** với các scope: `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive.file`.
   - Frontend giữ `googleAccessToken` trong bộ nhớ (không lưu vào `localStorage`), rồi gửi `POST /api/v1/auth/google` kèm `{ googleAccessToken }`.
   - Backend xác thực token với Google, tự động tạo/liên kết thư mục **`NC41 Lab/originals`** và **`NC41 Lab/thumbnails`** trong Google Drive của người dùng, lưu vào bảng `User` và cấp cặp JWT `{ accessToken, refreshToken }` của NC41 Lab.
2. **Upload thẳng lên Google Drive (Resumable Direct Upload):**
   - Frontend gọi `POST /api/v1/media/upload-session` kèm `Authorization: Bearer <accessToken>` và `X-Google-Access-Token: <googleAccessToken>` với `{ purpose, fileName, mimeType, fileSizeBytes }`.
   - Backend kiểm tra dung lượng Google Drive thực tế của người dùng và trả về `uploadUrl`.
   - Frontend `PUT` trực tiếp binary ảnh/RAW lên `uploadUrl` (không đi qua server), nhận lại `id` từ Google Drive, sau đó gọi `POST /api/v1/photos` để lưu metadata + `FilmParams` vào Neon DB.
3. **Đọc ảnh riêng tư & Xóa file an toàn:**
   - Đọc file ảnh/thumbnail: `GET /api/v1/media/drive/files/:fileId` (kèm JWT + `X-Google-Access-Token`).
   - Mọi thao tác xóa file trên Google Drive (`DELETE /api/v1/photos/:id?confirm=true`, `DELETE /api/v1/photos?confirm=true`, hoặc thay thế thumbnail trong `PATCH /api/v1/photos/:id` với `confirmReplaceThumbnail: true`) yêu cầu frontend hiển thị hộp thoại xác nhận rõ ràng cho người dùng trước khi gọi API.

## 6. Kiểm thử

```bash
npm run test
npm run test:e2e
npm run lint
```