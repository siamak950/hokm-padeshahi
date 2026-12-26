# حکم پادشاهی

API سمت سرور به Node.js منتقل شده است. این پروژه مستقل از پروژه‌های قبلی است و از Render استفاده نمی‌کند.

## اجرای Node API
پوشه اجرا: node-api
Node.js نسخه 20 یا بالاتر لازم است.

متغیرهای محیطی سمت سرور:
- SUPABASE_URL (پیش‌فرض پروژه cfycepzmzvhytplqrnkn)
- SUPABASE_SECRET_KEY یا SUPABASE_SERVICE_ROLE_KEY
- HOKM_INTERNAL_KEY (اختیاری؛ در صورت خالی بودن، کلید HMAC به‌صورت امن از `hokm_service_settings.internal_game_key` خوانده می‌شود)
- PORT (پیش‌فرض 3000)
- ALLOWED_ORIGINS (الزامی برای مرورگر؛ originهای دقیق با کاما، بدون wildcard در تولید)

دستورها:
cd node-api
npm install
npm test
npm start

کلیدهای محرمانه فقط در Environment Variables میزبان Node قرار بگیرند؛ هرگز در GitHub، HTML یا اپ موبایل قرار نگیرند. فایل `node-api/.env.example` الگوی تنظیمات است و هیچ راز واقعی ندارد. درخواست‌های بدون Origin برای فراخوانی سرور به سرور پذیرفته می‌شوند؛ درخواست مرورگر فقط از Originهای صریحاً مجاز عبور می‌کند.

## API منتقل‌شده
GET /health و /ping
POST /api/register و /api/login و /api/logout
GET /api/me و /api/verify و /api/wallet
GET /api/rooms
POST /api/rooms/create و /api/rooms/join و /api/rooms/leave
POST /api/chat-record
GET /api/admin/users و /api/admin/ledger
POST /api/admin/coins و /api/admin/user-status
POST /internal/game-event و /internal/match-record (فقط با HMAC معتبر)

تغییر موجودی فقط از RPCهای تراکنشی PostgreSQL انجام می‌شود. کلید محرمانه Supabase فقط سمت سرور استفاده می‌شود.

## امنیت اتصال Node.js و Supabase\nهنگام راه‌اندازی، API با کلید سمت سرور به Supabase متصل می‌شود و وجود کلید HMAC معتبر را بررسی می‌کند. محدودسازی ورود و ثبت‌نام با RPC دیتابیسی و به‌صورت مشترک بین چند نمونه Node اجرا می‌شود؛ IP از اتصال TCP گرفته می‌شود، نه هدر قابل جعل. مسیرهای رویداد بازی فقط POST و امضای HMAC معتبر می‌پذیرند.\n\n## وضعیت استقرار و موارد باقی‌مانده
موتور زنده چهار نفره و WebSocket هنوز به Node.js منتقل نشده‌اند؛ فایل‌های فعلی Worker/Durable Object هنوز مسیر بازی زنده قبلی را ارائه می‌کنند. Node API عمومی نیز تا استقرار روی یک میزبان واقعی Node و تنظیم متغیرهای محرمانه، لینک عمومی ندارد. پروژه Supabase مقصد cfycepzmzvhytplqrnkn در eu-west-2 است. فایل database/schema.sql تاریخی است و نباید روی دیتابیس فعلی اجرا شود.
