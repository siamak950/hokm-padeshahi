# Hokm Padeshahi — Node.js API gateway

This service runs on Node.js 20+ and forwards authenticated application API requests to the isolated Supabase Edge Function for the Hokm Padeshahi project.

## Run locally

```bash
cd node-api
npm start
```

Optional environment variables:

- `PORT`: HTTP listen port (default: 3000).
- `HOKM_SUPABASE_FUNCTION_URL`: Supabase `hokm-api` function URL. The default points only to project `cfycepzmzvhytplqrnkn`.

## Routes

- `GET /health`: Node.js process health.
- `/api/*`: forwards to the isolated `hokm-api` function, preserving Authorization and JSON request bodies.
- `GET /ping`: forwards the upstream function ping.

No service-role key or database credential is stored in this repository. Wallet writes remain controlled by the Supabase server-side RPCs; this gateway does not expose a balance-mutation route.

## Render

Set the service root directory to `node-api`, build command to `npm install`, and start command to `npm start`. Use Node 20 or newer. Do not configure any D1 database for this service.
