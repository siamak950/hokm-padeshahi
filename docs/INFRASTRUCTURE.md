# زیرساخت مستقل حکم پادشاهی

- GitHub repository: https://github.com/siamak950/hokm-padeshahi
- Cloudflare Pages project: `hokm-padeshahi`
- Test URL: https://hokm-padeshahi.pages.dev
- Latest deployment: https://2a7b9dad.hokm-padeshahi.pages.dev
- API Worker: https://hokm-padeshahi-api.afshino950.workers.dev
- D1 database: `hokm_padeshahi_prod` (EU)
- Durable Object binding: `HOKM_ROOMS` → `HokmRoomHub`
- Secret binding: `ADMIN_SETUP_KEY`

## آنچه مستقر شده
Worker احراز هویت، نشست ۳۰روزه، کیف پول D1، دفتر تراکنش، WebSocket اتاق بازی، موتور حکم و endpointهای مدیریتی را دارد. کلاینت آزمایشی فعلی به Worker مستقل متصل است. bindingهای D1، Durable Object و کلید راه‌اندازی مدیر پس از انتشار Worker حفظ شده‌اند.

## مانع اصلی باقی‌مانده
فایل اصلی `hokm_demo.html` در Library نگهداری شده اما هنوز به‌عنوان رابط Pages منتشر نشده است. صفحه Pages فعلی نسخه ساده آزمایشی است، نه همان رابط گرافیکی اصلی.

فایل اصلی قبل از اتصال نیازمند اصلاح اتصال است:
- فرم ورود/ثبت‌نام فعلاً اعتبارسنجی سروری انجام نمی‌دهد.
- کد اتصال قدیمی توکن تصادفی ۳۲رقمی را در پیام `hello` می‌فرستد؛ Worker توکن نشست ۶۴رقمی را در query string مسیر `/ws` اعتبارسنجی می‌کند.
- مسیر ارسال فایل چت `/api/chat` هنوز وجود ندارد.
- کیف پول محلی/دموی فایل اصلی باید فقط نمایشی شود و همه تغییرات از Worker و D1 عبور کنند.

## آزمون‌های باقی‌مانده
1. اتصال فایل اصلی بدون تغییر گرافیک و منطق بازی به API و WebSocket.
2. ایجاد مدیر اولیه با کلید محرمانه `ADMIN_SETUP_KEY`.
3. ثبت‌نام و ورود دو حساب مستقل.
4. تکمیل یک دست حکم چندبازیکنه و تطبیق موجودی با دفتر تراکنش.
5. آزمون ربات‌ها، تماشا، چت و مسدودسازی کاربر.

تا تکمیل آزمون‌ها، این نسخه محیط آزمایشی است و نباید با سکه‌های دارای ارزش مالی استفاده شود.
