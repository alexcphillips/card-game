// The two lines to the server: the lobby's, open while the game is, which tells of friends and challenges; and the
// match's, while playing a friend. Both come back by themselves when the connection drops.
import { VERSION } from '../online/protocol';
import type { FromRoom, LobbyMessage, ToRoom } from '../online/protocol';

const PING_MS = 20_000;
const RETRY_MS = [500, 1000, 2000, 4000, 8000];

export interface Line<Out> {
  send(message: Out): boolean;
  close(): void;
}

function openLine<In, Out>(path: string, hear: (message: In) => void, state: (up: boolean) => void): Line<Out> {
  let socket: WebSocket | null = null;
  let tries = 0;
  let closed = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let heard = 0;

  const connect = (): void => {
    clearTimeout(retry);
    const ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/api${path}?v=${VERSION}`);
    socket = ws;
    ws.onopen = () => {
      heard = Date.now();
    };
    ws.onmessage = (e) => {
      if (ws !== socket) return;
      heard = Date.now();
      if (e.data === 'pong') return;
      if (tries >= 0) state(true);
      tries = 0;
      hear(JSON.parse(e.data as string) as In);
    };
    ws.onclose = () => {
      if (ws !== socket || closed) return;
      socket = null;
      state(false);
      retry = setTimeout(connect, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    };
  };
  // A phone that slept has a dead line that still looks open, so an answer is asked for.
  const check = (): void => {
    if (closed) return;
    if (!socket) return connect();
    if (socket.readyState !== WebSocket.OPEN) return;
    if (Date.now() - heard > PING_MS * 2.5) {
      const dead = socket;
      socket = null;
      dead.close();
      state(false);
      return connect();
    }
    socket.send('ping');
  };
  const pinging = setInterval(check, PING_MS);
  const woken = (): void => {
    if (document.visibilityState === 'visible') check();
  };
  document.addEventListener('visibilitychange', woken);
  window.addEventListener('online', woken);
  connect();
  return {
    send: (message) => {
      if (socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(message));
      return true;
    },
    close: () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(pinging);
      document.removeEventListener('visibilitychange', woken);
      window.removeEventListener('online', woken);
      socket?.close();
    },
  };
}

export const openLobby = (hear: (message: LobbyMessage) => void, state: (up: boolean) => void): Line<never> => openLine('/lobby', hear, state);
export const openRoom = (id: string, hear: (message: FromRoom) => void, state: (up: boolean) => void): Line<ToRoom> => openLine(`/match/${id}`, hear, state);
