'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const { createClient } = require('@supabase/supabase-js');
const PORT = Number(process.env.PORT || 10000);
const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const db = URL && KEY ? createClient(URL, KEY, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    const body = JSON.stringify({ ok: true, service: 'hokm-padeshahi-ws', authConfigured: !!db, gameEngine: 'pending_integration' });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(body);
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{"error":"not_found"}');
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
server.on('upgrade', (req, socket, head) => {
  if (req.url !== '/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});
wss.on('connection', ws => {
  let user = null;
  const timer = setTimeout(() => ws.close(4401, 'authentication_timeout'), 8000);
  ws.on('message', async raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { ws.close(4400, 'invalid_json'); return; }
    if (!user) {
      if (msg.t !== 'hello' || typeof msg.token !== 'string' || !/^[a-f0-9]{64}$/.test(msg.token) || !db) {
        ws.close(4401, 'invalid_session'); return;
      }
      try {
        const { data: session, error } = await db.from('hokm_sessions').select('user_id,expires_at').eq('token_hash', sha(msg.token)).maybeSingle();
        if (error || !session || Number(session.expires_at) < Date.now()) { ws.close(4401, 'invalid_session'); return; }
        const { data: profile } = await db.from('hokm_users').select('id,username,display_name,role,level,banned').eq('id', session.user_id).maybeSingle();
        if (!profile || profile.banned) { ws.close(4403, 'account_unavailable'); return; }
        const { data: wallet } = await db.from('hokm_wallets').select('balance').eq('user_id', profile.id).maybeSingle();
        user = { id: profile.id, username: profile.username, displayName: profile.display_name, role: profile.role, level: profile.level, balance: Number(wallet?.balance || 0) };
        clearTimeout(timer);
        ws.send(JSON.stringify({ t: 'welcome', user, coins: user.balance, online: wss.clients.size }));
      } catch (e) { console.error('ws_auth_failed', e.message); ws.close(1011, 'auth_failed'); }
      return;
    }
    if (msg.t === 'ping') { ws.send(JSON.stringify({ t: 'pong', at: Date.now() })); return; }
    ws.send(JSON.stringify({ t: 'error', code: 'GAME_ENGINE_NOT_READY', msg: 'موتور اتاق‌ها هنوز متصل نشده است.' }));
  });
  ws.on('close', () => clearTimeout(timer));
  ws.on('error', err => console.error('ws_error', err.message));
});
server.listen(PORT, '0.0.0.0', () => console.log(`Hokm Padeshahi listening on ${PORT}`));