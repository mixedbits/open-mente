// The ES module face of the stand-in (index.cjs): the same classes, which refuse to be made.
import WebSocket from "./index.cjs";

export const { WebSocketServer, Server, createWebSocketStream } = WebSocket;
export { WebSocket };
export default WebSocket;
