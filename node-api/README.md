# Hokm Padeshahi — Node.js API

این سرویس API مستقل پروژه «حکم پادشاهی» است؛ Node.js 20+ و پروژه Supabase مستقل با شناسه `cfycepzmzvhytplqrnkn` را استفاده می‌کند. این سرویس به Edge Function یا Worker واسطه متکی نیست.

## اجرای محلی

```bash
cd node-api
cp .env.example .env
npm install
npm test
npm start
```

مقادیر واقعی را فقط در فایل محلی خارج از Git یا Environment Variables میزبان قرار دهید. فایل `.env` را commit نکنید.

## تنظیمات محیطی

- `SUPABASE_URL`: آدرس پروژه مقصد؛ پیش‌فرض همین پروژه مستقل است.
- `SUPABASE_SECRET_KEY`: کلید محرمانه Supabase سمت سرور. اگر استفاده نشود، `SUPABASE_SERVICE_ROLE_KEY` خوانده می‌شود.
- `ALLOWED_ORIGINS`: Originهای دقیق رابط وب، جداشده با کاما. برای Production مقدار wildcard نگذارید.
- `HOKM_INTERNAL_KEY`: اختیاری؛ اگر خالی باشد، کلید HMAC معتبر از `hokm_service_settings` در Supabase خوانده می‌شود.
- `PORT`: پورت HTTP، پیش‌فرض 3000.

کلید Supabase و کلید HMAC محرمانه‌اند؛ هرگز آن‌ها را در کد مرورگر، اپ موبایل یا مخزن Git قرار ندهید.

## مسیرها

- `GET /health` و `GET /ping`
- `POST /api/register` و `POST /api/login` و `POST /api/logout`
- `GET /api/me` و `GET /api/verify` و `GET /api/wallet`
- `GET /api/rooms`
- `POST /api/rooms/create`، `/api/rooms/join` و `/api/rooms/leave`
- `POST /api/chat-record`
- `GET /api/admin/users` و `GET /api/admin/ledger`
- `POST /api/admin/coins` و `POST /api/admin/user-status`
- `POST /internal/game-event` و `POST /internal/match-record` با HMAC معتبر

## امنیت و محدودیت دامنه

- اتصال Supabase فقط با کلید محرمانه سمت سرور انجام می‌شود.
- هنگام شروع، وجود اتصال دیتابیس و کلید HMAC معتبر بررسی می‌شود؛ در صورت شکست، سرویس بالا نمی‌آید.
- محدودسازی درخواست ورود و ثبت‌نام با RPC دیتابیسی انجام می‌شود.
- CORS فقط Originهای پیکربندی‌شده را می‌پذیرد.
- مسیرهای داخلی فقط POST و امضای HMAC معتبر می‌پذیرند.
- تغییر موجودی فقط از مسیر مدیریتی احراز هویت‌شده و RPC دیتابیس انجام می‌شود.
- این API به‌تنهایی موتور WebSocket و منطق کامل بازی زنده چهار نفره را ارائه نمی‌کند.

## استقرار

روی VPS یا میزبان Node.js نسخه 20+، پوشه `node-api` را اجرا کنید، متغیرهای محیطی بالا را در تنظیمات امن میزبان قرار دهید و سرویس را با `npm start` یا مدیر فرایند مانند systemd/PM2 اجرا کنید. پورت سرویس را پشت reverse proxy با HTTPS منتشر کنید. استقرار واقعی تا زمان تعیین میزبان و انجام تنظیمات آن تأییدشده محسوب نمی‌شود.
