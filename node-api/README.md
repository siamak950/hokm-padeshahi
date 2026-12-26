# Hokm Padeshahi — Node.js API and live game server

این سرویس، API و موتور اتاق‌های زنده چهار نفره حکم را روی Node.js 20+ اجرا می‌کند و به پروژه مستقل Supabase با شناسه `cfycepzmzvhytplqrnkn` متصل می‌شود. در مسیر اجرای Node.js از Render و Cloudflare استفاده نمی‌شود.

## اجرای محلی

```bash
cd node-api
cp .env.example .env
# مقادیر واقعی را در .env تنظیم کنید
set -a && . ./.env && set +a
npm install
npm test
npm start
```

سرویس HTTP و WebSocket روی پورت `PORT` (پیش‌فرض 3000) اجرا می‌شود. مسیر `/` رابط بازی را از فایل ریشه `index.html` ارائه می‌کند؛ API و WebSocket نیز روی همان Origin هستند.

## متغیرهای محیطی

- `SUPABASE_URL`: آدرس پروژه مقصد؛ پیش‌فرض پروژه مستقل حکم پادشاهی.
- `SUPABASE_SECRET_KEY`: کلید محرمانه سمت سرور؛ در صورت عدم وجود، `SUPABASE_SERVICE_ROLE_KEY` خوانده می‌شود.
- `ALLOWED_ORIGINS`: فهرست دقیق Originهای مجاز مرورگر و WebSocket، جداشده با کاما. برای Production از wildcard استفاده نکنید.
- `HOKM_INTERNAL_KEY`: اختیاری؛ اگر خالی باشد، کلید HMAC معتبر از تنظیمات Supabase خوانده می‌شود.
- `HOKM_STATE_FILE`: مسیر فایل snapshot پایدار موتور بازی؛ پیش‌فرض `node-api/data/hub_snapshot.json`. مسیر باید روی دیسک پایدار VPS باشد.
- `HOKM_NODE_API_URL`: نشانی داخلی Node API برای درخواست‌های امضاشده موتور؛ پیش‌فرض `http://127.0.0.1:PORT`.
- `PORT`: پورت سرویس، پیش‌فرض 3000.

کلیدهای محرمانه فقط در Environment Variables میزبان قرار می‌گیرند؛ هرگز آن‌ها را در GitHub، HTML، اپ موبایل یا پیام چت قرار ندهید.

## API و ارتباط زنده

- `GET /` و `GET /index.html`: رابط بازی با endpointهای هم‌میزبان Node.js.
- `GET /health`: سلامت API و وضعیت بارگذاری موتور زنده.
- `GET /ping`: سلامت سرویس.
- `POST /api/register`، `POST /api/login`، `POST /api/logout`
- `GET /api/me`، `GET /api/verify`، `GET /api/wallet`
- `GET /api/rooms` و مسیرهای ساخت، ورود و خروج اتاق
- `GET /ws?token=...`: WebSocket با احراز هویت نشست؛ Origin مرورگر کنترل می‌شود.
- مسیرهای `/internal/*`: فقط POST و امضای HMAC معتبر؛ شامل رزرو ورودی، رویداد بازی، انتقال، بازپرداخت، پرداخت جایزه و ثبت نتیجه مسابقه.

موتور حکم در `backend/game-room.js` اجرا می‌شود. پرداخت‌ها و تغییر موجودی از RPCهای تراکنشی PostgreSQL در Supabase انجام می‌شوند؛ موجودی داخل حافظه به‌تنهایی مرجع مالی نیست. اگر تأیید تراکنش ناموفق باشد، موتور عملیات مالی را متوقف و وضعیت را برای تلاش مجدد نگه می‌دارد.

## استقرار روی VPS

روی VPS دارای Node.js 20 یا بالاتر، پوشه پروژه را دریافت کنید، در `node-api` وابستگی‌ها را نصب کنید و متغیرهای محیطی را در محیط امن سرویس تنظیم کنید. `HOKM_STATE_FILE` را به مسیر دیسک پایدار اختصاص دهید. سرویس را با systemd یا PM2 اجرا کنید و reverse proxy با HTTPS/WSS را روی آن قرار دهید.

**محدودیت فعلی مقیاس‌پذیری:** snapshot اتاق‌ها روی دیسک محلی نوشته می‌شود؛ این نسخه برای یک نمونه Node.js روی یک VPS طراحی شده است و هنوز برای چند نمونه هم‌زمان یا autoscaling آماده نیست. برای چند نمونه باید storage و هماهنگی اتاق‌ها به زیرساخت مشترک و اتمیک منتقل شود. تست CI، تست محلی است و به‌تنهایی استقرار Production را اثبات نمی‌کند.
