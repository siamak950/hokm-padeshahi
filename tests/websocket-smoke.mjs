import WebSocket from "../node-api/node_modules/ws/index.js";

const base = process.env.HOKM_TEST_URL;
if (!base) throw new Error("Set HOKM_TEST_URL to the deployed Node.js game URL before running this smoke test.");

const endpoint = new URL("/ws", base);
endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
// The server accepts one-time tickets only; a long-lived session token is never
// accepted in the WebSocket URL.
endpoint.searchParams.set("ticket", "invalid");

const status = await new Promise((resolve, reject) => {
  const socket = new WebSocket(endpoint);
  const timer = setTimeout(() => {
    socket.terminate();
    reject(new Error("Node WebSocket auth check timed out"));
  }, 5000);

  socket.once("unexpected-response", (_request, response) => {
    clearTimeout(timer);
    resolve(response.statusCode);
    socket.terminate();
  });
  socket.once("open", () => {
    clearTimeout(timer);
    socket.terminate();
    resolve(101);
  });
  socket.once("error", error => {
    clearTimeout(timer);
    socket.terminate();
    reject(error);
  });
});

console.log(JSON.stringify({ websocketUnauthorizedStatus: status }));
if (status !== 401) {
  throw new Error("Expected invalid WebSocket ticket to be rejected with HTTP 401, got " + status);
}
