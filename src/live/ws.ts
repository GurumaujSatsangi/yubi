import type { Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import { INJECTIONS, LiveSession, type InjectionKind, type LiveDeps, type ServerMessage } from "./session.js";

const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("start"), borrowerId: z.string().min(1), startedAt: z.string().datetime({ offset: true }).optional() }),
  z.object({ type: z.literal("customer"), text: z.string().max(2000) }),
  z.object({ type: z.literal("inject"), kind: z.enum(Object.keys(INJECTIONS) as [InjectionKind, ...InjectionKind[]]) }),
  z.object({ type: z.literal("end") }),
]);

/** One LiveSession per WebSocket connection at /live. */
export function attachLive(server: Server, deps: LiveDeps): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/live", maxPayload: 16 * 1024 });
  wss.on("connection", (ws: WebSocket) => {
    let session: LiveSession | undefined;
    const send = (m: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
    };

    ws.on("message", (raw) => {
      let msg: z.infer<typeof ClientMessage>;
      try {
        msg = ClientMessage.parse(JSON.parse(String(raw)));
      } catch {
        return send({ type: "error", message: "invalid message" });
      }
      if (msg.type === "start") {
        if (session && !session.isEnded) return send({ type: "error", message: "call already running" });
        const borrower = deps.audit.store.getBorrower(msg.borrowerId);
        if (!borrower) return send({ type: "error", message: `unknown borrower ${msg.borrowerId}` });
        session = new LiveSession(deps, borrower, send, msg.startedAt ?? new Date().toISOString());
        return;
      }
      if (!session || session.isEnded) return send({ type: "error", message: "no active call; send start first" });
      if (msg.type === "customer") void session.customerSays(msg.text);
      else if (msg.type === "inject") session.arm(msg.kind);
      else void session.end();
    });

    // closing the tab still audits what was said
    ws.on("close", () => {
      if (session && !session.isEnded) void session.end("connection closed");
    });
  });
  return wss;
}
