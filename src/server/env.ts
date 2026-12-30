import type { Lobby } from './lobby';
import type { MatchRoom } from './room';

export interface Env {
  LOBBY: DurableObjectNamespace<Lobby>;
  ROOMS: DurableObjectNamespace<MatchRoom>;
}

/** There is one lobby, for everyone: accounts, saves, friends and who is online. */
export const lobbyOf = (env: Env): DurableObjectStub<Lobby> => env.LOBBY.get(env.LOBBY.idFromName('main'));
