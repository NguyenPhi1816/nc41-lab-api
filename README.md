# NC41 Lab Backend API

REST API cho ứng dụng chỉnh ảnh giả lập màu film **NC41 Lab**, xây dựng với **NestJS + TypeScript (strict)**, **Neon PostgreSQL (Prisma ORM)**, **Google Sign-In** và **Google Drive** (lưu trực tiếp ảnh gốc/RAW & thumbnail vào Drive riêng của từng người dùng).

## 1. Yêu cầu môi trường

- Node.js >= 20
- Tài khoản [Neon DB](https://neon.tech) (PostgreSQL serverless)
- Google OAuth Client ID (Web application) với scope non-sensitive `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive.file` và bật cả **Google Drive API** + **Google Picker API** (để lưu ảnh và chọn/copy ảnh từ Drive qua Google Picker)

## 2. Chạy local

```bash
cp .env.example .env
# Điền DATABASE_URL, DIRECT_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, GOOGLE_OAUTH_CLIENT_ID, FRONTEND_ORIGINS

npm install
npm run prisma:generate
npm run prisma:migrate -- --name init_google_drive
npm run start:dev
```

- **Base URL:** `http://localhost:3000/api/v1`
- **Swagger UI:** `http://localhost:3000/api/docs`
- **Health check (DB):** `GET http://localhost:3000/api/v1/health`

> Lưu ý: Luôn chạy `npm install` trước rồi dùng `npm run prisma:*` để chạy đúng **Prisma 6** trong `package.json`.

## 3. Deploy miễn phí & tự động trên Render

Dự án đã cấu hình sẵn **`render.yaml`** (Blueprint) và **`Dockerfile`** tối ưu cho gói **Render Free (512MB RAM, Singapore)**:
- Giai đoạn build Docker tự động chạy **`prisma:generate` → `lint` → `test` → `test:e2e` → `build`** trước khi tạo image chạy production (nếu có lỗi lint/test, Render tự hủy deploy và giữ nguyên bản cũ đang chạy).
- Khi container khởi động trên Render, Docker tự động chạy **`prisma db push --skip-generate`** để đồng bộ schema mới lên Neon DB (tự chặn thao tác có nguy cơ mất dữ liệu) trước khi bật server.
- Luồng tải ảnh RAW từ Google Drive (`GET /api/v1/media/drive/files/:fileId`) sử dụng streaming trực tiếp để tiết kiệm RAM.
- Health check trỏ về `/` để không đánh thức Neon DB liên tục khi app nhàn rỗi.

### Các bước deploy trên Render (1 lần duy nhất):
1. Push mã nguồn lên GitHub nhánh `main`.
2. Vào [Render Dashboard](https://dashboard.render.com) → **New + → Blueprint** → chọn repo `nc41-lab-api`.
3. Render tự đọc `render.yaml` và tự sinh `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` / `GOOGLE_TOKEN_ENCRYPTION_KEY`; bạn chỉ cần điền các biến:
   - `DATABASE_URL` *(chuỗi `-pooler` của Neon DB kèm `?sslmode=require`)*
   - `DIRECT_URL` *(chuỗi kết nối trực tiếp của Neon DB)*
   - `GOOGLE_OAUTH_CLIENT_ID` *(Client ID trên Google Cloud Console)*
   - `GOOGLE_OAUTH_CLIENT_SECRET` *(Client Secret trên Google Cloud Console — bật kết nối Google Drive vĩnh viễn tự làm mới token)*
   - `FRONTEND_ORIGINS` *(URL Vercel của frontend, ví dụ `https://nc41-lab.vercel.app`)*
4. Bấm **Apply** — từ đó mỗi lần bạn merge PR vào `main`, Render sẽ tự chạy lint, test, build và deploy bản mới.

## 4. Kiểm thử

```bash
npm run lint
npm run test
npm run test:e2e
```