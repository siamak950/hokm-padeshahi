# حکم پادشاهی

بازی آنلاین حکم، مستقل از پروژه‌های قبلی.

## زیرساخت فعال

- Supabase PostgreSQL: پروژه `cfycepzmzvhytplqrnkn`، منطقه `eu-west-2`
- Supabase Edge Function: `hokm-api`، نسخه فعال ۸
- Cloudflare Worker: `hokm-padeshahi-api`
- Cloudflare Durable Object: `HokmRoomHub` برای اتصال زنده WebSocket و وضعیت اتاق‌ها
- رابط بازی: `index.html`؛ Worker نسخه آنلاین آن را ارائه و اتصال WebSocket را تنظیم می‌کند.

## مسیر حساب و کیف پول

- کاربران، نشست‌ها و موجودی فقط در جدول‌های `hokm_users`، `hokm_sessions` و `hokm_wallets` نگهداری می‌شوند.
- دفتر مالی فقط `hokm_coin_ledger` است.
- موتور بازی رویداد مالی را با HMAC به مسیر داخلی `/internal/game-event` می‌فرستد.
- تابع `hokm_apply_game_event` رویداد را به‌شکل idempotent و در تراکنش PostgreSQL اعمال می‌کند.
- اجرای RPCهای مالی فقط برای `service_role` مجاز است؛ دسترسی مستقیم `anon` و `authenticated` به این RPCها و جدول‌های بازی داده نشده است.
- کلید داخلی فقط به‌صورت Secret در Cloudflare و تنظیم امن سمت Supabase نگهداری می‌شود؛ هیچ کلید محرمانه‌ای نباید در frontend یا مخزن ثبت شود.

## تفکیک مسئولیت‌ها

- Cloudflare Worker و Durable Object: درگاه API و بازی زنده.
- Supabase: هویت، نشست، کیف پول، دفتر تراکنش و داده‌های پایدار.
- Node.js gateway در `node-api`: کد آن در مخزن موجود است، اما سرویس عمومی آن هنوز Deploy نشده است؛ مسیر فعلی بازی از Worker استفاده می‌کند.
- D1 دیگر در مسیر بازی استفاده نمی‌شود و binding آن از `wrangler.toml` حذف شده است.
- `database/schema.sql` فقط نسخه تاریخی D1 است و نباید اجرا شود؛ schema فعال در Supabase PostgreSQL قرار دارد.

## فایل‌ها و استقرار

- `backend/worker.js`: Worker و مسیردهی API/WebSocket
- `backend/game-room.js`: موتور اتاق‌ها و بازی
- `supabase/migrations/`: مهاجرت‌های پایگاه داده
- `node-api/`: درگاه Node.js مستقل

برای Worker از تنظیمات `wrangler.toml` استفاده شود. binding مربوط به Durable Object باید حفظ شود. هیچ D1 یا پروژه Supabase قدیمی به این بازی متصل نشود.

## وضعیت آزمون

- اتصال Worker به Edge Function و احراز هویت در لاگ‌های قبلی پاسخ HTTP 200 داشته است.
- کد مستقر Worker و فایل‌های backend در GitHub همگام شده‌اند.
- انتقال کیف پول به Supabase و مسیر HMAC در کد فعال هستند.
- آزمون کامل بازی WebSocket، ورود چهار بازیکن، کسر ورودی، توزیع جایزه و ثبت نتیجه هنوز باید در یک نشست واقعی تأیید شود.
- تا پایان آزمون مالی end-to-end از سکه دارای ارزش مالی استفاده نشود.
