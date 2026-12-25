# حکم پادشاهی
پروژه مستقل بازی آنلاین حکم. این مخزن به Arena Play و پروژه‌های قبلی متصل نیست.

## زیرساخت مستقل ایجادشده
- Cloudflare Worker: hokm-padeshahi-api
- D1 Database: hokm_padeshahi_prod (jurisdiction: EU)
- API: https://hokm-padeshahi-api.afshino950.workers.dev

## API
- GET /api/ping
- POST /api/register  { "username", "password", "displayName" }
- POST /api/login     { "username", "password" }
- GET /api/me         Authorization: Bearer <token>
- GET /api/wallet     Authorization: Bearer <token>
- POST /api/setup-admin (one-time, requires X-Setup-Key)
- GET /api/admin/users (admin session)
- POST /api/admin/coins (admin session)

## Database
Schema is in database/schema.sql. Wallet balance is stored server-side and every admin adjustment is written to coin_ledger. New users start with zero coins; no automatic refill is implemented.

## Deployment status
Authentication and wallet API deployed to Cloudflare Workers. The original game frontend and WebSocket game engine still need to be migrated and connected before the full game can be considered live.
