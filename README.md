# حکم پادشاهی

این مخزن شامل رابط بازی و API مستقل Node.js برای پروژه «حکم پادشاهی» است. پایگاه داده مقصد، پروژه مستقل Supabase با شناسه `cfycepzmzvhytplqrnkn` در منطقه `eu-west-2` است. برای استقرار از Render یا Cloudflare استفاده نکنید.

## وضعیت فعلی

- API احراز هویت، نشست‌ها، کیف پول، اتاق‌ها، چت و مدیریت با Node.js پیاده‌سازی شده است.
- دسترسی دیتابیس از سمت سرور و با کلید محرمانه Supabase انجام می‌شود.
- تغییر موجودی از مسیرهای مدیریتی و RPCهای دیتابیس انجام می‌شود؛ کلید محرمانه نباید به مرورگر یا اپ داده شود.
- رویدادهای داخلی بازی با HMAC امضا می‌شوند.
- آزمون‌های Node API در GitHub Actions اجرا می‌شوند.
- **استقرار Production هنوز انجام نشده است.** برای آنلاین شدن API، باید روی VPS/میزبان Node.js واقعی مستقر و متغیرهای محیطی محرمانه تنظیم شوند.
- **موتور زنده بازی چهار نفره و WebSocket هنوز به‌طور کامل به Node.js منتقل نشده‌اند.** موفقیت تست API به معنی تکمیل موتور بازی زنده نیست.

## اجرای محلی

```bash
cd node-api
npm install
npm test
npm start
```

نیازمند Node.js نسخه 20 یا بالاتر است. تنظیمات نمونه در `node-api/.env.example` قرار دارد.

## متغیرهای محیطی میزبان

- `SUPABASE_URL`: آدرس پروژه Supabase مقصد.
- `SUPABASE_SECRET_KEY`: کلید محرمانه سمت سرور (اولویت دارد). در صورت نیاز `SUPABASE_SERVICE_ROLE_KEY` نیز پشتیبانی می‌شود.
- `ALLOWED_ORIGINS`: فهرست دقیق Originهای رابط وب، جداشده با کاما؛ در Production از `*` استفاده نکنید.
- `HOKM_INTERNAL_KEY`: اختیاری؛ اگر خالی باشد، API کلید ۶۴ رقمی HMAC را از جدول تنظیمات Supabase می‌خواند.
- `PORT`: پورت HTTP، پیش‌فرض 3000.

هیچ‌یک از کلیدهای محرمانه را در GitHub، فایل HTML، اپ موبایل یا پیام چت قرار ندهید.

## مسیرهای پیاده‌سازی‌شده

- سلامت سرویس: `GET /health` و `GET /ping`
- حساب: `POST /api/register`، `POST /api/login`، `POST /api/logout`
- حساب و کیف پول: `GET /api/me`، `GET /api/verify`، `GET /api/wallet`
- اتاق‌ها: `GET /api/rooms` و `POST /api/rooms/create|join|leave`
- چت: `POST /api/chat-record`
- مدیریت: `GET /api/admin/users`، `GET /api/admin/ledger`، `POST /api/admin/coins`، `POST /api/admin/user-status`
- ورودی‌های داخلی امضاشده: `POST /internal/game-event` و `POST /internal/match-record`

این فهرست به معنی پیاده‌سازی WebSocket یا تکمیل کل جریان بازی زنده نیست.
