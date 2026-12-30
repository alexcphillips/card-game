// One match between two friends. It holds the whole match and sends each player only their own view (duel.ts). The match
// is stored after every action, and the sockets sleep between them, so a waiting match costs nothing.
import { DurableObject } from 'cloudflare:workers';
import type { DeckDef, PlayerId } from '../game/types';
import { readAction } from '../game/view';
import { VERSION } from '../online/protocol';
import type { FromRoom } from '../online/protocol';
import { act, concede, newDuel, stateFor, timeUp } from './duel';
import type { DuelSave, Outbox } from './duel';
import { lobbyOf } from './env';
import type { Env } from './env';

/** A finished match is kept this long, so a player who was away still sees how it ended. */
const KEPT_MS = 10 * 60_000;
const MESSAGE_MAX = 4000;

export class MatchRoom extends DurableObject<Env> {
  private duel: DuelSave | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      this.duel = (await ctx.storage.get<DuelSave>('duel')) ?? null;
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async open(matchId: string, names: [string, string], decks: [string | DeckDef, string | DeckDef]): Promise<void> {
    this.duel = newDuel(names, decks, crypto.getRandomValues(new Int32Array(1))[0]!, Date.now());
    await this.ctx.storage.put('id', matchId);
    await this.keep();
  }

  private async keep(): Promise<void> {
    const duel = this.duel!;
    await this.ctx.storage.put('duel', duel);
    if (duel.state.winner === null) return this.ctx.storage.setAlarm(duel.deadline);
    if (await this.ctx.storage.get('over')) return;
    await this.ctx.storage.put('over', true);
    await this.ctx.storage.setAlarm(Date.now() + KEPT_MS);
    await lobbyOf(this.env).matchOver((await this.ctx.storage.get<string>('id'))!);
  }

  override async alarm(): Promise<void> {
    if (!this.duel) return;
    if (this.duel.state.winner !== null) {
      for (const ws of this.ctx.getWebSockets()) ws.close(1000);
      this.duel = null;
      return this.ctx.storage.deleteAll();
    }
    const out = timeUp(this.duel, Date.now());
    await this.keep();
    this.send(out);
  }

  /** `X-Player` is set by the Worker once the lobby has said who is asking. */
  override fetch(request: Request): Response {
    const { 0: client, 1: socket } = new WebSocketPair();
    const p = this.duel?.names.indexOf(request.headers.get('X-Player') ?? '') ?? -1;
    const refuse = (message: FromRoom): Response => {
      socket.accept();
      socket.send(JSON.stringify(message));
      socket.close(1000);
      return new Response(null, { status: 101, webSocket: client });
    };
    if (new URL(request.url).searchParams.get('v') !== VERSION) return refuse({ type: 'old-page' });
    if (!this.duel || p < 0) return refuse({ type: 'gone' });
    const me = p as PlayerId;
    const foe: PlayerId = me === 0 ? 1 : 0;
    // The newest page is the one being played on.
    for (const old of this.ctx.getWebSockets(`${me}`)) old.close(1000);
    this.ctx.acceptWebSocket(socket, [`${me}`]);
    this.tell(socket, stateFor(this.duel, me, this.here(foe), Date.now()));
    this.toPlayer(foe, { type: 'here', here: true });
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (!this.duel || typeof raw !== 'string' || raw.length > MESSAGE_MAX) return;
    const p = Number(this.ctx.getTags(ws)[0]) as PlayerId;
    let sent: { type?: unknown; action?: unknown } | null;
    try {
      sent = JSON.parse(raw) as typeof sent;
    } catch {
      return;
    }
    let out: Outbox | null = null;
    if (sent?.type === 'concede') out = concede(this.duel, p, Date.now());
    else if (sent?.type === 'act') {
      const action = readAction(sent.action);
      out = action && act(this.duel, p, action, Date.now());
    }
    if (!out) return this.tell(ws, { type: 'refused' });
    // Stored before anyone hears of it, so what a player has seen can't be lost.
    await this.keep();
    this.send(out);
  }

  override webSocketClose(ws: WebSocket): void {
    const p = Number(this.ctx.getTags(ws)[0]) as PlayerId;
    if (!this.ctx.getWebSockets(`${p}`).some((other) => other !== ws && other.readyState === WebSocket.OPEN)) this.toPlayer(p === 0 ? 1 : 0, { type: 'here', here: false });
  }

  override webSocketError(ws: WebSocket): void {
    this.webSocketClose(ws);
  }

  private here(p: PlayerId): boolean {
    return this.ctx.getWebSockets(`${p}`).some((ws) => ws.readyState === WebSocket.OPEN);
  }

  private send(out: Outbox): void {
    for (const { to, message } of out) this.toPlayer(to, message.type === 'state' ? { ...message, here: this.here(to === 0 ? 1 : 0) } : message);
  }

  private toPlayer(p: PlayerId, message: FromRoom): void {
    for (const ws of this.ctx.getWebSockets(`${p}`)) this.tell(ws, message);
  }

  private tell(ws: WebSocket, message: FromRoom): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // Closing: the player gets the whole match again when they are back.
    }
  }
}
