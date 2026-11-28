import { getSession } from "@/modules/auth/actions";
import { subscribeLiveSse } from "@/lib/live/hub";
import { latestLiveSeq } from "@/lib/live/publish";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const fetchCache = "force-no-store";

const HEARTBEAT_MS = 20_000;

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || (session.mfa_required && !session.mfa_ok)) {
    return new Response("Unauthorized", { status: 401 });
  }

  let unsubscribe: (() => void) | undefined;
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
      });
      heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);
      heartbeat.unref?.();
      request.signal.addEventListener("abort", shutdown);
    },
    cancel() {
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe?.();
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
