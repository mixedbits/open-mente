// The gateway opens no WebSockets (D151): whatever asks for one (a model library's websocket transport, Pyodide's
// socket emulation) gets a class that refuses to be made.
"use strict";
function refuse() {
  throw new Error("Outbound request refused: the gateway opens no WebSockets (D151).");
}
class WebSocket {
  constructor() {
    refuse();
  }
}
class WebSocketServer {
  constructor() {
    refuse();
  }
}
const createWebSocketStream = refuse;
module.exports = WebSocket;
module.exports.WebSocket = WebSocket;
module.exports.WebSocketServer = WebSocketServer;
module.exports.Server = WebSocketServer;
module.exports.createWebSocketStream = createWebSocketStream;
