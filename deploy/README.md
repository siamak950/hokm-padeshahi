# استقرار حکم پادشاهی روی VPS مستقل

این راهنما برای معماری self-hosted است: **Node.js و PostgreSQL محلی روی VPS**. دیتابیس Supabase، Render و Cloudflare در زمان اجرای بازی استفاده نمی‌شوند. GitHub فقط برای دریافت کد و انتشار نسخه‌هاست؛ بازیکنان فقط به دامنه VPS وصل می‌شوند.

## پیش‌نیازها

- VPS لینوکسی با دسترسی sudo
- دامنه و TLS معتبر برای HTTPS/WSS
- PostgreSQL 17 و Node.js 22+
- Nginx و ابزارهای `psql` و `openssl`

## ۱. ساخت دیتابیس محلی

PostgreSQL را طوری تنظیم کنید که فقط روی localhost یا شبکه خصوصی گوش کند. پورت 5432 را به اینترنت عمومی باز نکنید.

ابتدا دیتابیس خالی را بسازید. سپس از ریشه مخزن، فایل‌های self-host را به همین ترتیب و فقط روی همین دیتابیس تازه اجرا کنید:

```bash
export HOKM_APP_PASSWORD="$(openssl rand -hex 32)"
sudo -u postgres createdb hokm_padeshahi
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -v hokm_app_password="$HOKM_APP_PASSWORD" -f database/selfhost-export/08-selfhost-roles-bootstrap.psql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/11-selfhost-table-baseline.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/12-selfhost-functions-normalized.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/05-recovered-runtime-rpcs.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/10-local-room-action-notify.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/04-public-triggers.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/09-selfhost-owner-transfer.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/06-runtime-rpc-execute-grants.sql
sudo -u postgres psql -d hokm_padeshahi -v ON_ERROR_STOP=1 -f database/selfhost-export/07-runtime-table-grants-and-policies.sql
```

این فایل‌ها برای نصب تمیز PostgreSQL 17 هستند؛ آن‌ها را روی دیتابیس Supabase میزبانی‌شده اجرا نکنید. قبل از انتقال دادهٔ واقعی، نسخهٔ staging و backup را آماده کنید.

## ۲. دریافت کد و نصب Node API

نمونه مسیر نصب:

```bash
sudo useradd --system --home /opt/hokm-padeshahi --shell /usr/sbin/nologin hokm-padeshahi
sudo mkdir -p /opt/hokm-padeshahi
sudo chown -R hokm-padeshahi:hokm-padeshahi /opt/hokm-padeshahi
```

کد تأییدشده را در `/opt/hokm-padeshahi` قرار دهید، سپس:

```bash
cd /opt/hokm-padeshahi/node-api
sudo -u hokm-padeshahi npm ci
sudo -u hokm-padeshahi npm test
```

## ۳. تنظیم محرمانهٔ VPS

فایل محیطی را فقط روی VPS بسازید:

```bash
sudo install -m 600 /dev/null /etc/hokm-padeshahi.env
sudo nano /etc/hokm-padeshahi.env
```

نمونه:

```dotenv
DATABASE_URL=postgresql://hokm_app:YOUR_LONG_PASSWORD@127.0.0.1:5432/hokm_padeshahi
PG_POOL_MAX=20
PGSSL=false
HOKM_INTERNAL_KEY=YOUR_64_CHARACTER_HEX_KEY
ALLOWED_ORIGINS=https://YOUR_GAME_DOMAIN
PORT=3000
HOKM_NODE_API_URL=http://127.0.0.1:3000
TRUSTED_PROXY_IPS=127.0.0.1,::1
```

- گذرواژهٔ `DATABASE_URL` باید همان گذرواژه‌ای باشد که هنگام ساخت `hokm_app` تنظیم کردید.
- `HOKM_INTERNAL_KEY` باید ۶۴ رقم hex تصادفی باشد؛ آن را در GitHub، کد مرورگر، APK یا چت قرار ندهید.
- از `hokm_app` برای اتصال Node استفاده کنید؛ نه `postgres` و نه نقش مالک `hokm_owner`.
- از wildcard در `ALLOWED_ORIGINS` استفاده نکنید.

## ۴. فعال‌کردن سرویس systemd

```bash
sudo cp /opt/hokm-padeshahi/deploy/systemd/hokm-padeshahi.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hokm-padeshahi
sudo systemctl status hokm-padeshahi
sudo journalctl -u hokm-padeshahi -n 100 --no-pager
```

فایل سرویس فرض می‌کند Node در `/usr/bin/node` نصب شده باشد. اگر مسیر متفاوت است، `ExecStart` را اصلاح کنید.

## ۵. دامنه، TLS و Nginx

فایل `deploy/nginx/hokm-padeshahi.conf.example` را کپی کنید و دامنه و مسیر گواهی TLS را تنظیم کنید:

```bash
sudo nginx -t
sudo systemctl reload nginx
curl -i https://YOUR_GAME_DOMAIN/health
```

Nginx باید `X-Real-IP` را با `$remote_addr` بازنویسی کند و هدرهای Upgrade/Connection را برای WebSocket عبور دهد.

## ۶. پشتیبان‌گیری و به‌روزرسانی

- از PostgreSQL با `pg_dump` نسخهٔ پشتیبان زمان‌بندی‌شده بگیرید و بازیابی backup را آزمایش کنید.
- به‌روزرسانی کد سرور را فقط از بستهٔ نسخهٔ تأییدشده انجام دهید: backup، نصب در staging، health-check و امکان rollback الزامی است.
- تم و CSS می‌توانند جداگانه منتشر شوند؛ تغییر تم به‌تنهایی کد سرور یا منطق بازی را عوض نمی‌کند.
- قطع GitHub نباید روی بازی جاری اثر بگذارد؛ فقط دریافت نسخه‌های جدید متوقف می‌شود.

## وضعیت و محدودیت‌ها

- این راهنما VPS یا دامنه ایجاد نمی‌کند و چیزی را خودکار Deploy نمی‌کند.
- تست PostgreSQL 17 در GitHub Actions نصب تمیز دیتابیس را بررسی می‌کند؛ پیش از انتقال Production هنوز باید staging روی VPS و تست اتصال کاربران واقعی انجام شود.
- معماری فعلی یک پردازشگر Node.js فعال را با lease دیتابیس تضمین می‌کند؛ برای چند پردازشگر هم‌زمان یا مقیاس‌افقی باید طراحی جداگانه انجام شود.
