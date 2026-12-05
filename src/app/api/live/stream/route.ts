import { getSession } from "@/modules/auth/actions";
import { subscribeLiveSse } from "@/lib/live/hub";
import { registerPresenceBrowser } from "@/lib/live/presence-keepalive";
import {
  PRESENCE_ID_RE,
  othersOnly,
  type PresencePush,
} from "@/lib/live/presence-types";
import { latestLiveSeq } from "@/lib/live/publish";
import { liveEventVisible } from "@/lib/live/visibility";
import { subscribeNotificationSse } from "@/modules/notifications/sse-hub";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const fetchCache = "force-no-store";

const HEARTBEAT_MS = 20_000;

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return new Response("Unauthorized", { status: 401 });
  }

  // The browser's id (one per browser, shared by its tabs): while this
  // stream is open, its project-presence rows stay fresh (1.13.0).
  const browserId = new URL(request.url).searchParams.get("b") ?? "";
  let unregisterPresence: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;
  let unsubscribeNotify: (() => void) | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let closed = false;

  const stream = new ReadableStream({
    start(controller) {
      const enc = new TextEncoder();
      const send = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(text));
        } catch {
          closed = true;
        }
      };
      const shutdown = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = undefined;
        unsubscribe?.();
        unsubscribe = undefined;
        unsubscribeNotify?.();
        unsubscribeNotify = undefined;
        unregisterPresence?.();
        unregisterPresence = undefined;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      send(": connected\n\n");
      void latestLiveSeq()
        .then((seq) => {
          send(`event: hello\ndata: ${JSON.stringify({ seq })}\n\n`);
        })
        .catch(() => {
          send(`event: hello\ndata: ${JSON.stringify({ seq: 0 })}\n\n`);
        });
      unsubscribe = subscribeLiveSse({
        enqueue: send,
        close: shutdown,
        accepts: (event) => liveEventVisible(session, event),
        // Who else is on a project this person can open (never themselves).
        presence: (push: PresencePush) => {
          const visible = liveEventVisible(session, {
            seq: 1,
            orgId: push.orgId,
            projectId: push.projectId,
            topic: "project",
            entityType: "presence",
            entityId: null,
            actorId: null,
          });
          if (!visible) return null;
          const data = {
            projectId: push.projectId,
            viewers: othersOnly(push.viewers, session.sub),
          };
          return `event: presence\ndata: ${JSON.stringify(data)}\n\n`;
        },
      });
      if (PRESENCE_ID_RE.test(browserId)) {
        unregisterPresence = registerPresenceBrowser(session.sub, browserId);
      }
      // One connection per browser: the bell's "refresh" nudges ride here too
      // (the separate /api/notifications/stream used a second HTTP/1.1 slot).
      unsubscribeNotify = subscribeNotificationSse(session.sub, {
        enqueue: (chunk) =>
          send(chunk.replace(/^event: refresh/, "event: notify")),
        close: shutdown,
      });
      heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      heartbeat.unref?.();
      request.signal.addEventListener("abort", shutdown);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
      unsubscribeNotify?.();
      unregisterPresence?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
    },
  });
}
