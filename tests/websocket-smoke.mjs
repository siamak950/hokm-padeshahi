import WebSocket from "ws";

const url = "wss://hokm-padeshahi-api.afshino950.workers.dev/ws?token=invalid";
const status = await new Promise((resolve, reject) => {
  const ws = new WebSocket(url);
  const finish = value => { clearTimeout(timer); ws.terminate(); resolve(value); };
  const timer = setTimeout(() => { ws.terminate(); reject(new Error("WebSocket auth check timed out")); }, 5000);
  ws.once("unexpected-response", (_request, response) => finish(response.statusCode));
  ws.once("open", () => finish(101));
  ws.once("error", error => { clearTimeout(timer); ws.terminate(); reject(error); });
});
console.log(JSON.stringify({ websocketUnauthorizedStatus: status }));
if (status !== 401) throw new Error("Expected invalid WebSocket token to be rejected with HTTP 401, got " + status);
