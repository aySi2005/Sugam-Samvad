
import { WS_BASE } from "../config";

export function createWebSocket({
  credential,
  onOpen,
  onMessage,
  onError,
  onClose,
}) {
  const socket = new WebSocket(
    `${WS_BASE}/ws`
  );

  socket.binaryType = "arraybuffer";

  socket.onopen = () => socket.send(JSON.stringify({ type: "authenticate", credential }));
  socket.onmessage = event => {
    if (typeof event.data === "string") {
      try {
        if (JSON.parse(event.data).type === "connection") onOpen?.();
      } catch { /* The message handler handles malformed data. */ }
    }
    onMessage?.(event);
  };
  socket.onerror = onError;
  socket.onclose = onClose;

  return socket;
}

export function createSessionWebSocket(
  sessionCode,
  participantId,
  {
    credential,
    onOpen,
    onMessage,
    onError,
    onClose,
  }
) {
  const wsUrl =
    `${WS_BASE}/ws/session/${sessionCode}/${participantId}`;

  const socket = new WebSocket(wsUrl);

  socket.onopen = () => {
    socket.send(JSON.stringify({ type: "authenticate", credential }));
    onOpen?.();
  };
  socket.onmessage = onMessage;
  socket.onerror = onError;
  socket.onclose = onClose;

  return socket;
}
