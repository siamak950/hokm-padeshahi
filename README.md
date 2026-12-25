# حکم پادشاهی

پروژه مستقل بازی آنلاین حکم؛ جدا از Arena Play و پروژه‌های قبلی.

## زیرساخت مستقر
- رابط بازی: https://hokm-padeshahi.pages.dev
- Cloudflare Pages project: `hokm-padeshahi`
- Cloudflare Worker: https://hokm-padeshahi-api.afshino950.workers.dev
- D1 Database: `hokm_padeshahi_prod` (EU)
- Durable Object: `HokmRoomHub` برای اتاق‌های WebSocket

## قابلیت‌های مستقر
- ثبت‌نام و ورود با نام کاربری/رمز؛ نشست ۳۰روزه روی سرور.
- کیف پول مرکزی D1؛ هدیه ثبت‌نام ۱۰۰۰ سکه در دفتر تراکنش ثبت می‌شود.
- اتاق چهار نفره، بازی رباتی در صورت کمبود بازیکن و نوبت ۱۵ثانیه‌ای.
- پنل مدیر: فهرست کاربران، مسدود/رفع مسدودی، افزایش/کاهش سکه و مشاهده دفتر تراکنش.
- ایجاد مدیر اولیه از بخش «راه‌اندازی مدیر اولیه» در صفحه بازی؛ به کلید محرمانه `ADMIN_SETUP_KEY` و رمز مدیر حداقل ۱۲ نویسه نیاز دارد.

## API
- `GET /api/ping`
- `POST /api/register` — `{ "username", "password", "displayName" }`
- `POST /api/login` — `{ "username", "password" }`
- `GET /api/me` و `GET /api/wallet` — Bearer token
- `POST /api/setup-admin` — فقط یک بار، با هدر `X-Setup-Key`
- `GET /api/admin/users`
- `POST /api/admin/coins`
- `POST /api/admin/user-status`
- `GET /api/admin/ledger`
- `/ws?token=...` — WebSocket اتاق بازی

## وضعیت تست و رابط اصلی
Worker و زیرساخت سرور منتشر شده‌اند. صفحه Pages فعلی یک کلاینت آزمایشی ساده برای بررسی اتصال است؛ فایل اصلی ۱۰ مگابایتی `hokm_demo.html` هنوز جایگزین رابط فعلی نشده است. فایل اصلی در نسخه فعلی خود از ورود محلی و توکن تصادفی ۳۲رقمی در پیام WebSocket استفاده می‌کند، درحالی‌که Worker به توکن نشست ۶۴رقمی در query string نیاز دارد؛ بنابراین باید رابط اصلی بدون تغییر گرافیک و منطق بازی، به ورود سروری و پروتکل Worker متصل شود. مسیر آپلود فایل چت `/api/chat` نیز هنوز در Worker پیاده‌سازی نشده است.

ورود واقعی، چندبازیکنه، گردش سکه و عملیات پنل مدیر هنوز از ابتدا تا انتها آزمایش نشده‌اند؛ تا پایان این آزمون‌ها از سکه‌های دارای ارزش مالی استفاده نکنید.

هیچ منبعی از پروژه Arena یا Supabase قدیمی به این زیرساخت متصل نیست.
