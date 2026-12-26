# استقرار روی VPS اختصاصی

این دستورالعمل برای یک VPS لینوکسی با Node.js 20+، Nginx و systemd است. هیچ‌یک از مراحل به Render یا Cloudflare وابسته نیست.

## ۱) آماده‌سازی کاربر و سورس

مسیر نمونه نصب `/opt/hokm-padeshahi` است. کاربر سیستمی سرویس را بسازید، مخزن را در این مسیر قرار دهید و مالکیت را به آن بدهید:

```bash
sudo useradd --system --home /opt/hokm-padeshahi --shell /usr/sbin/nologin hokm-padeshahi
sudo mkdir -p /opt/hokm-padeshahi
sudo chown -R hokm-padeshahi:hokm-padeshahi /opt/hokm-padeshahi
```

سورس را در `/opt/hokm-padeshahi` دریافت کنید. سپس:

```bash
cd /opt/hokm-padeshahi/node-api
npm install --omit=dev
npm test
```

## ۲) تنظیم رازها و محیط اجرا

فایل زیر را با مجوز محدود ایجاد کنید:

```bash
sudo install -m 600 /dev/null /etc/hokm-padeshahi.env
sudo nano /etc/hokm-padeshahi.env
```

مقادیر لازم:

```dotenv
SUPABASE_URL=https://cfycepzmzvhytplqrnkn.supabase.co
SUPABASE_SECRET_KEY=PASTE_SERVICE_SIDE_SECRET_HERE
ALLOWED_ORIGINS=https://YOUR_GAME_DOMAIN
PORT=3000
HOKM_STATE_FILE=/var/lib/hokm-padeshahi/hub_snapshot.json
HOKM_NODE_API_URL=http://127.0.0.1:3000
TRUSTED_PROXY_IPS=127.0.0.1,::1
```

کلید محرمانه Supabase را فقط از تنظیمات پروژه بردارید و در همین فایل سمت سرور قرار دهید؛ آن را در GitHub یا مرورگر قرار ندهید. `HOKM_INTERNAL_KEY` لازم نیست تنظیم شود؛ Node آن را از تنظیمات محرمانه Supabase می‌خواند.

اگر Nginx روی سرور دیگری قرار دارد، IP همان reverse proxy را به `TRUSTED_PROXY_IPS` اضافه کنید. فقط proxyهای مورداعتماد باید بتوانند `X-Real-IP` را تعیین کنند.

## ۳) نصب systemd

```bash
sudo cp /opt/hokm-padeshahi/deploy/systemd/hokm-padeshahi.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hokm-padeshahi
sudo systemctl status hokm-padeshahi
```

فایل نمونه فرض می‌کند Node در `/usr/bin/node` نصب شده است. اگر مسیر Node متفاوت است، مقدار `ExecStart` را اصلاح کنید.

## ۴) Nginx و HTTPS/WSS

فایل `deploy/nginx/hokm-padeshahi.conf.example` را کپی کنید، `YOUR_GAME_DOMAIN` و مسیر گواهی TLS را جایگزین کنید، سپس پیکربندی Nginx را بررسی و بارگذاری کنید. Nginx باید این هدر را خودش تنظیم کند:

```nginx
proxy_set_header X-Real-IP $remote_addr;
```

همچنین باید هدرهای `Upgrade` و `Connection` را برای WebSocket عبور دهد؛ نمونه کامل در فایل Nginx موجود است.

## ۵) بررسی پس از استقرار

```bash
curl -i https://YOUR_GAME_DOMAIN/health
HOKM_TEST_URL=https://YOUR_GAME_DOMAIN node tests/websocket-smoke.mjs
```

برای تست اختیاری رابط مرورگر، Playwright را در محیط توسعه نصب و Chromium را دریافت کنید:

```bash
cd node-api
npm install --no-save playwright
npx playwright install chromium
cd ..
HOKM_TEST_URL=https://YOUR_GAME_DOMAIN node tests/browser-smoke.mjs
```

## محدودیت

این نسخه برای **یک نمونه Node.js روی یک VPS** آماده شده است و snapshot اتاق‌ها را روی دیسک پایدار همان VPS ذخیره می‌کند. برای چند VPS یا هزاران اتصال با autoscaling، باید storage و هماهنگی وضعیت اتاق‌ها به یک backend مشترک و اتمیک منتقل شود. موفقیت CI به‌تنهایی جای تست واقعی HTTP/WSS و بازی چهارنفره پس از استقرار را نمی‌گیرد.
