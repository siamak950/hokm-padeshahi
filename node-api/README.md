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
- `HOKM_NODE_API_URL`: نشانی داخلی Node API برای درخواست‌های امضاشده موتور؛ پیش‌فرض `http://127.0.0.1:PORT`.
- `TRUSTED_PROXY_IPS`: IPهای دقیق reverse proxy مورداعتماد، جداشده با کاما. فقط از این IPها مقدار `X-Real-IP` پذیرفته می‌شود؛ هدرهای ارسالی مستقیم کاربران قابل اعتماد نیستند.
- `PORT`: پورت سرویس، پیش‌فرض 3000.

کلیدهای محرمانه فقط در Environment Variables میزبان قرار می‌گیرند؛ هرگز آن‌ها را در GitHub، HTML، اپ موبایل یا پیام چت قرار ندهید.

## API و ارتباط زنده

- `GET /` و `GET /index.html`: رابط بازی با endpointهای هم‌میزبان Node.js.
- `GET /health`: سلامت API و وضعیت بارگذاری موتور زنده.
- `GET /ping`: سلامت سرویس.
- `POST /api/register`، `POST /api/login`، `POST /api/logout`
- `GET /api/me`، `GET /api/verify`، `GET /api/wallet`
- `GET /api/rooms` و مسیرهای ساخت، ورود و خروج اتاق
- `POST /api/ws-ticket`: صدور بلیت یک‌بارمصرف WebSocket با اعتبار ۳۰ ثانیه، فقط برای کاربر واردشده.
- `GET /ws?ticket=...`: ارتقای اتصال WebSocket با بلیت یک‌بارمصرف؛ بلیت پس از استفاده حذف می‌شود و نشست کاربر در طول اتصال دوره‌ای دوباره اعتبارسنجی می‌شود. ارسال توکن نشست بلندمدت در URL وب‌سوکت پشتیبانی نمی‌شود.
- مسیرهای `/internal/*`: فقط POST و امضای HMAC معتبر؛ شامل رزرو ورودی، رویداد بازی، انتقال، بازپرداخت، پرداخت جایزه و ثبت نتیجه مسابقه.

موتور حکم در `backend/game-room.js` اجرا می‌شود. پرداخت‌ها و تغییر موجودی از RPCهای تراکنشی PostgreSQL در Supabase انجام می‌شوند؛ موجودی داخل حافظه به‌تنهایی مرجع مالی نیست. اگر تأیید تراکنش ناموفق باشد، موتور عملیات مالی را متوقف و وضعیت را برای تلاش مجدد نگه می‌دارد.

## استقرار روی VPS

روی VPS دارای Node.js 20 یا بالاتر، پوشه پروژه را در `/opt/hokm-padeshahi` قرار دهید، وابستگی‌ها را در `node-api` نصب کنید و متغیرهای محرمانه را در `/etc/hokm-padeshahi.env` تنظیم کنید. `TRUSTED_PROXY_IPS=127.0.0.1,::1` را فقط در صورتی بگذارید که Nginx روی همان میزبان اجرا می‌شود. نمونه‌های آماده systemd و Nginx در پوشه `deploy/` قرار دارند. پس از ساخت کاربر سیستمی سرویس و نصب Node در `/usr/bin/node`، فایل systemd را در `/etc/systemd/system/` کپی کنید، Nginx را با دامنه و گواهی TLS تنظیم کنید و سرویس را فعال کنید. در Nginx حتماً هدر `X-Real-IP` را با `$remote_addr` بازنویسی کنید؛ به هدرهای ارسالی مستقیم اینترنت اعتماد نکنید.

**محدودیت فعلی مقیاس‌پذیری:** snapshot اتاق‌ها و گزارش‌ها در جدول مشترک Supabase نگهداری می‌شوند. اجاره سراسری دیتابیس فقط یک پردازشگر Node.js را در هر لحظه مجاز می‌کند؛ این طراحی عمداً autoscaling چندنمونه‌ای را فعال نمی‌کند. خود پردازشگر Node.js همچنان باید روی یک میزبان دائمی موجود اجرا شود؛ این تغییر میزبان تازه‌ای ایجاد یا سرویس را مستقر نکرده است. تست CI، تست محلی است و به‌تنهایی استقرار Production را اثبات نمی‌کند.

## لیگ خودکار و امتیازدهی

زمان‌بند داخل پردازشگر Node.js بلافاصله پس از بازیابی موتور و سپس هر ۳۰ ثانیه تابع امن `hokm_league_start_due` را اجرا می‌کند. با رسیدن مهلت ثبت‌نام یا تکمیل ظرفیت، فصل واجد شرایط به‌صورت خودکار برنامه مسابقات را می‌سازد؛ زمان‌بندی هر دور از تنظیمات فصل خوانده می‌شود. ساخت اتاق زنده هر مسابقه فعلاً با ورود یکی از اعضای دو تیم انجام می‌شود و هر چهار بازیکن ثبت‌شده باید وارد اتاق شوند و آماده شوند تا دست اول آغاز شود؛ بنابراین تولید برنامه لیگ خودکار است، اما حضور بازیکنان و شروع عملی هر اتاق همچنان نیازمند ورود و آمادگی آن‌هاست.

هر مسابقه تعداد دست تعیین‌شده در تنظیمات فصل را دارد. پس از تکمیل مسابقه، تیم برنده ۳ امتیاز و تیم بازنده صفر امتیاز می‌گیرد. ثبت هر دست و نتیجه نهایی با شناسه یکتا و قفل تراکنشی انجام می‌شود تا ارسال تکراری نتیجه امتیاز را دوباره افزایش ندهد.

## Durable runtime storage

The Node.js WebSocket/game process stores its runtime snapshot and reports in Supabase table `hokm_runtime_store`, not a local JSON file. A single 30-second database lease prevents two Node runtime instances from simultaneously owning the game state. The lease is renewed every 8 seconds; if renewal fails, the process stops accepting gameplay and exits rather than continue with split-brain state. Graceful shutdown flushes the snapshot and releases the lease.

Required existing environment remains `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (or service-role key), and `HOKM_INTERNAL_KEY`. No new server or hosting provider is provisioned by this change.
