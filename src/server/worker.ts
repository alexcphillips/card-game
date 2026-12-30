// The way in. Only /api comes here; everything else is a built file. The lobby answers, except that a player's socket to
// their match goes to that match, once the lobby has said who they are.
import { lobbyOf } from './env';
import type { Env } from './env';

export { Lobby } from './lobby';
export { MatchRoom } from './room';

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    // A browser says which site a socket or a request comes from. Another site's page may not use a player's sign-in.
    const origin = request.headers.get('Origin');
    if (origin && new URL(origin).host !== url.host) return new Response(null, { status: 403 });
    const room = /^\/api\/match\/([0-9a-f-]{36})$/.exec(url.pathname)?.[1];
    if (!room) return lobbyOf(env).fetch(request);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 404 });
    const name = await lobbyOf(env).nameOf(request.headers.get('Cookie'));
    if (!name) return new Response(null, { status: 401 });
    const inside = new Request(request);
    inside.headers.set('X-Player', name);
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(inside);
  },
} satisfies ExportedHandler<Env>;
