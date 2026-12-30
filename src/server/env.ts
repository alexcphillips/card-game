import type { Lobby } from './lobby';
import type { MatchRoom } from './room';

export interface Env {
  LOBBY: DurableObjectNamespace<Lobby>;
  ROOMS: DurableObjectNamespace<MatchRoom>;
  /** The one player whose matches against the computer are kept, to judge the balance by (wrangler.jsonc). */
  RECORDED_PLAYER?: string;
  /** A secret: whoever has it may read those matches. Without one nobody can. */
  RECORDS_KEY?: string;
}

/** There is one lobby, for everyone: accounts, saves, friends and who is online. */
export const lobbyOf = (env: Env): DurableObjectStub<Lobby> => env.LOBBY.get(env.LOBBY.idFromName('main'));
