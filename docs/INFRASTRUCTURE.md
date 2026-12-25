# زیرساخت مستقل حکم پادشاهی

- GitHub repository: https://github.com/siamak950/hokm-padeshahi
- Cloudflare Pages project: `hokm-padeshahi`
- Production URL: https://hokm-padeshahi.pages.dev
- Latest verified deployment: https://2a7b9dad.hokm-padeshahi.pages.dev
- API Worker: https://hokm-padeshahi-api.afshino950.workers.dev
- D1 database: `hokm_padeshahi_prod` (EU)
- Durable Object binding: `HOKM_ROOMS` → `HokmRoomHub`
- Secret binding: `ADMIN_SETUP_KEY`

## وضعیت فعلی
رابط بازی به Worker مستقل متصل و در Pages منتشر شده است. Worker احراز هویت، کیف پول D1، WebSocket و endpointهای مدیریتی را دارد. کلاینت اکنون درخواست‌های HTTP و WebSocket را به دامنه Worker می‌فرستد، نه به دامنه Pages.

اولین مدیر هنوز ایجاد نشده است؛ در دیتابیس فعلی هیچ کاربری ثبت نشده. مدیر اولیه باید از فرم یک‌باره صفحه بازی، با کلید محرمانه `ADMIN_SETUP_KEY` ساخته شود.

## آزمون‌های باقی‌مانده
- ساخت مدیر اولیه و ورود با حساب مدیر
- ثبت‌نام و ورود دو کاربر مستقل
- ورود هم‌زمان به اتاق، نوبت‌ها و تکمیل یک دست حکم
- تطبیق موجودی کیف پول و دفتر تراکنش بعد از ورودی و جایزه
- آزمون مسدودسازی و رد نشست کاربر مسدودشده

تا تکمیل آزمون‌های بالا، نسخه را محیط آزمایشی بدانید و از سکه‌های دارای ارزش مالی استفاده نکنید.
