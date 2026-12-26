export interface PipeEvents {
  onOpen(): void;
  onMessage(data: string): void;
  /** Ainda tentando; `text` explica a espera a quem está jogando. */
  onWaiting(text: string): void;
  /** Chamado uma vez, também quando a conexão nem chegou a abrir. */
  onClose(problem?: string): void;
}

/** Um canal de texto até o host, seja qual for a tecnologia por baixo. */
export interface Pipe {
  send(data: string): boolean;
  close(): void;
}

/** Os eventos nunca chegam antes de a função retornar. */
export type OpenPipe = (events: PipeEvents) => Pipe;

const CONNECT_MS = 10_000;

export function webSocketUrl(path: string): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
}

export const socketPipe =
  (path: string): OpenPipe =>
  (events) => {
    const socket = new WebSocket(webSocketUrl(path));
    const timer = setTimeout(() => socket.close(), CONNECT_MS);
    socket.onopen = () => {
      clearTimeout(timer);
      events.onOpen();
    };
    socket.onmessage = ({ data }) => events.onMessage(String(data));
    socket.onclose = () => {
      clearTimeout(timer);
      events.onClose();
    };
    return {
      send(data) {
        if (socket.readyState !== WebSocket.OPEN) return false;
        socket.send(data);
        return true;
      },
      close: () => socket.close(),
    };
  };
