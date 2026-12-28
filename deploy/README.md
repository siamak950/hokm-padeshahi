# استقرار حکم پادشاهی روی VPS

این راهنما با معماری فعلی شاخه هماهنگ است: یک پردازشگر دائمی Node.js، پایگاه داده Supabase برای داده‌ها و Snapshotهای پایدار، و Nginx برای HTTPS/WSS. برای اجرای این نسخه از Render یا Cloudflare استفاده نمی‌شود.

## پیش‌نیازها

- VPS لینوکسی با دسترسی sudo و IP عمومی
- دامنه‌ای که رکورد DNS آن به IP سرور اشاره کند
- Node.js نسخه 20 یا بالاتر و npm
- Nginx و گواهی TLS معتبر
- دسترسی مدیریتی به پروژه Supabase

## ۱. دریافت پروژه و نصب وابستگی‌ها

مسیر نمونه نصب /opt/hokm-padeshahi است. کاربر سیستمی سرویس را بسازید و کد را در این مسیر قرار دهید:

```bash
sudo useradd --system --home /opt/hokm-padeshahi --shell /usr/sbin/nologin hokm-padeshahi
sudo mkdir -p /opt/hokm-padeshahi
sudo chown -R hokm-padeshahi:hokm-padeshahi /opt/hokm-padeshahi
cd /opt/hokm-padeshahi/node-api
sudo -u hokm-padeshahi npm install
sudo -u hokm-padeshahi npm test
```

## ۲. متغیرهای محیطی محرمانه

فایل محیطی را فقط روی سرور بسازید:

```bash
sudo install -m 600 /dev/null /etc/hokm-padeshahi.env
sudo nano /etc/hokm-padeshahi.env
```

محتوای نمونه:

```dotenv
SUPABASE_URL=https://cfycepzmzvhytplqrnkn.supabase.co
SUPABASE_SECRET_KEY=PASTE_SERVER_SIDE_SECRET_HERE
ALLOWED_ORIGINS=https://YOUR_GAME_DOMAIN
PORT=3000
HOKM_NODE_API_URL=http://127.0.0.1:3000
TRUSTED_PROXY_IPS=127.0.0.1,::1
```

کلید محرمانه را فقط از تنظیمات Supabase بردارید. آن را در GitHub، کد مرورگر، APK یا چت قرار ندهید. HOKM_INTERNAL_KEY در صورت خالی بودن از تنظیمات محرمانه Supabase خوانده می‌شود.

ALLOWED_ORIGINS باید دقیقاً شامل دامنه بازی با پروتکل باشد؛ از wildcard در محیط واقعی استفاده نکنید. TRUSTED_PROXY_IPS را فقط به IPهای واقعی reverse proxy محدود کنید.

**نکته معماری مهم:** نسخه فعلی، Snapshot موتور و صف رویدادهای پایدار را در Supabase نگه می‌دارد. HOKM_STATE_FILE لازم نیست و نباید به فایل محیطی اضافه شود. سرویس برای اجرای بازی به پوشه داده محلی نیاز ندارد.

## ۳. فعال‌کردن سرویس systemd

```bash
sudo cp /opt/hokm-padeshahi/deploy/systemd/hokm-padeshahi.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hokm-padeshahi
sudo systemctl status hokm-padeshahi
sudo journalctl -u hokm-padeshahi -n 100 --no-pager
```

فایل سرویس فرض می‌کند Node در /usr/bin/node نصب شده باشد. اگر مسیر متفاوت است، ExecStart را اصلاح کنید.

## ۴. دامنه، TLS و Nginx

فایل deploy/nginx/hokm-padeshahi.conf.example را به تنظیمات سایت Nginx کپی کنید. مقدار YOUR_GAME_DOMAIN و مسیر گواهی TLS را با دامنه واقعی جایگزین کنید. سپس:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

Nginx باید خودش X-Real-IP را با $remote_addr بازنویسی کند و هدرهای Upgrade/Connection را برای WebSocket عبور دهد.

## ۵. بررسی پس از استقرار

```bash
curl -i https://YOUR_GAME_DOMAIN/health
HOKM_TEST_URL=https://YOUR_GAME_DOMAIN node tests/websocket-smoke.mjs
```

برای تست رابط مرورگر در محیط توسعه، Playwright و Chromium را نصب کنید:

```bash
cd node-api
npm install --no-save playwright
npx playwright install chromium
cd ..
HOKM_TEST_URL=https://YOUR_GAME_DOMAIN node tests/browser-smoke.mjs
```

سپس باید چهار حساب واقعی وارد اتاق شوند و سناریوهای شروع دست، بازی، قطع و وصل مجدد و پایان مسابقه عملاً آزمایش شوند.

## محدودیت‌ها و وضعیت

- این نسخه فقط یک پردازشگر Node.js فعال را با اجاره سراسری Supabase مجاز می‌کند؛ autoscaling چندنمونه‌ای فعال نیست.
- اجرای موفق CI یا تست شبیه‌سازی‌شده، جای تست روی VPS و اتصال واقعی بازیکنان را نمی‌گیرد.
- این راهنما و فایل‌های پیکربندی، VPS یا دامنه ایجاد نمی‌کنند و سرویس را خودکار مستقر نمی‌کنند.
- مهاجرت‌های SQL پروژه باید در Supabase مقصد اعمال شده باشند؛ پیش از راه‌اندازی واقعی، وضعیت اجرای تمام migrationهای شاخه را بررسی کنید.
