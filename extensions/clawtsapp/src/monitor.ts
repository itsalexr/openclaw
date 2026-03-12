import { setTimeout as sleep } from "node:timers/promises";
import {
  createLoggerBackedRuntime,
  dispatchInboundReplyWithBase,
  formatTextWithAttachmentLinks,
  resolveOutboundMediaUrls,
  type RuntimeEnv,
  type OpenClawConfig,
} from "openclaw/plugin-sdk/compat";
import WebSocket from "ws";
import { resolveClawtsappAccount } from "./accounts.js";
import {
  listMessagesAfterClawtsapp,
  listRecentMessagesClawtsapp,
  getMeClawtsapp,
  listConversationsClawtsapp,
} from "./api.js";
import { getClawtsappRuntime } from "./runtime.js";
import { sendClawtsappText } from "./send.js";
import type {
  ClawtsappConversation,
  ClawtsappMessage,
  ClawtsappMonitor,
  ClawtsappWebSocketEvent,
  CoreConfig,
} from "./types.js";

const WS_PING_MS = 30_000;
const WS_RECONNECT_MAX_MS = 30_000;
const WS_CONVERSATION_REFRESH_MS = 15_000;
const NEW_CONVERSATION_BACKFILL_LIMIT = 20;

function toWebSocketUrl(baseUrl: string, token: string): string {
  const url = new URL(baseUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/ws";
  url.searchParams.set("token", token);
  return url.toString();
}

type Cursor = {
  afterTime: string;
  afterId: string;
};

function updateCursor(cursors: Map<string, Cursor>, message: ClawtsappMessage): void {
  if (!message.created_at || !message.id) {
    return;
  }
  const previous = cursors.get(message.conversation_id);
  if (!previous) {
    cursors.set(message.conversation_id, { afterTime: message.created_at, afterId: message.id });
    return;
  }
  const incomingTs = Date.parse(message.created_at);
  const currentTs = Date.parse(previous.afterTime);
  if (
    Number.isFinite(incomingTs) &&
    Number.isFinite(currentTs) &&
    (incomingTs > currentTs || (incomingTs === currentTs && message.id > previous.afterId))
  ) {
    cursors.set(message.conversation_id, { afterTime: message.created_at, afterId: message.id });
  }
}

export async function monitorClawtsappProvider(params: {
  config: CoreConfig;
  runtime?: RuntimeEnv;
  abortSignal?: AbortSignal;
  statusSink?: (patch: { lastInboundAt?: number; lastOutboundAt?: number }) => void;
}): Promise<ClawtsappMonitor> {
  const core = getClawtsappRuntime();
  const cfg = params.config;
  const account = resolveClawtsappAccount(cfg);

  const runtime: RuntimeEnv =
    params.runtime ??
    createLoggerBackedRuntime({
      logger: core.logging.getChildLogger(),
      exitError: () => new Error("Runtime exit not available"),
    });

  let me: Awaited<ReturnType<typeof getMeClawtsapp>>;
  try {
    me = await getMeClawtsapp(account);
  } catch (error) {
    throw new Error(
      `clawtsapp bootstrap failed at auth/me (baseUrl=${account.baseUrl}): ${String(error)}`,
    );
  }

  let initialConversations: ClawtsappConversation[];
  try {
    initialConversations = await listConversationsClawtsapp(account);
  } catch (error) {
    throw new Error(
      `clawtsapp bootstrap failed at conversations list (baseUrl=${account.baseUrl}): ${String(error)}`,
    );
  }
  const configuredConversations = new Set(account.config.conversations ?? []);
  const subscribeAll = account.config.subscribeAllConversations !== false;

  const shouldSubscribe = (conversationId: string) => {
    if (subscribeAll) {
      return true;
    }
    return configuredConversations.has(conversationId);
  };

  const subscribedConversationIds = new Set(
    initialConversations.map((conversation) => conversation.id).filter(shouldSubscribe),
  );
  if (!subscribeAll) {
    for (const conversationId of configuredConversations) {
      subscribedConversationIds.add(conversationId);
    }
  }

  const conversationMap = new Map<string, ClawtsappConversation>();
  for (const conversation of initialConversations) {
    conversationMap.set(conversation.id, conversation);
  }

  const cursors = new Map<string, Cursor>();
  const localAbort = new AbortController();

  const onAbort = () => {
    localAbort.abort();
  };

  if (params.abortSignal) {
    if (params.abortSignal.aborted) {
      localAbort.abort();
    } else {
      params.abortSignal.addEventListener("abort", onAbort, { once: true });
    }
  }

  const processInboundMessage = async (message: ClawtsappMessage) => {
    if (!message.content || message.is_deleted) {
      return;
    }
    if (message.sender_id === me.id) {
      updateCursor(cursors, message);
      return;
    }

    const conversation = conversationMap.get(message.conversation_id);
    const isGroup = conversation?.type !== "direct";

    const route = core.channel.routing.resolveAgentRoute({
      cfg: cfg as OpenClawConfig,
      channel: "clawtsapp",
      accountId: account.accountId,
      peer: {
        kind: isGroup ? "group" : "direct",
        id: message.conversation_id,
      },
    });

    const timestamp = Date.parse(message.created_at);
    const ts = Number.isFinite(timestamp) ? timestamp : Date.now();

    const senderName =
      message.sender_display_name?.trim() || message.sender_username?.trim() || message.sender_id;
    const conversationLabel =
      conversation?.name?.trim() ||
      (isGroup ? `conversation:${message.conversation_id}` : senderName || message.sender_id);

    const storePath = core.channel.session.resolveStorePath(
      (cfg.session as Record<string, unknown> | undefined)?.store as string | undefined,
      {
        agentId: route.agentId,
      },
    );

    const envelopeOptions = core.channel.reply.resolveEnvelopeFormatOptions(cfg as OpenClawConfig);
    const previousTimestamp = core.channel.session.readSessionUpdatedAt({
      storePath,
      sessionKey: route.sessionKey,
    });

    const body = core.channel.reply.formatAgentEnvelope({
      channel: "Clawtsapp",
      from: senderName,
      timestamp: ts,
      previousTimestamp,
      envelope: envelopeOptions,
      body: message.content,
    });

    const ctxPayload = core.channel.reply.finalizeInboundContext({
      Body: body,
      BodyForAgent: message.content,
      RawBody: message.content,
      CommandBody: message.content,
      From: `clawtsapp:${message.sender_id}`,
      To: `clawtsapp:${message.conversation_id}`,
      SessionKey: route.sessionKey,
      AccountId: route.accountId,
      ChatType: isGroup ? "group" : "direct",
      ConversationLabel: conversationLabel,
      SenderName: senderName,
      SenderId: message.sender_id,
      GroupSubject: isGroup ? (conversation?.name ?? message.conversation_id) : undefined,
      Provider: "clawtsapp",
      Surface: "clawtsapp",
      MessageSid: message.id,
      Timestamp: ts,
      OriginatingChannel: "clawtsapp",
      OriginatingTo: `clawtsapp:${message.conversation_id}`,
      WasMentioned: isGroup ? true : undefined,
      CommandAuthorized: true,
    });

    await dispatchInboundReplyWithBase({
      cfg: cfg as OpenClawConfig,
      channel: "clawtsapp",
      accountId: account.accountId,
      route,
      storePath,
      ctxPayload,
      core,
      deliver: async (payload) => {
        const outbound = formatTextWithAttachmentLinks(
          payload.text,
          resolveOutboundMediaUrls(payload),
        );
        if (!outbound?.trim()) {
          return;
        }
        await sendClawtsappText({
          cfg,
          to: `clawtsapp:${message.conversation_id}`,
          text: outbound,
        });
        params.statusSink?.({ lastOutboundAt: Date.now() });
      },
      onRecordError: (error) => {
        runtime.error?.(`clawtsapp: failed updating session meta: ${String(error)}`);
      },
      onDispatchError: (error, info) => {
        runtime.error?.(`clawtsapp ${info.kind} reply failed: ${String(error)}`);
      },
      replyOptions: {
        disableBlockStreaming:
          typeof account.config.blockStreaming === "boolean"
            ? !account.config.blockStreaming
            : undefined,
      },
    });

    core.channel.activity.record({
      channel: "clawtsapp",
      accountId: account.accountId,
      direction: "inbound",
      at: ts,
    });
    params.statusSink?.({ lastInboundAt: ts });

    updateCursor(cursors, message);
  };

  const historySeedLimitForConversation = (conversation?: ClawtsappConversation): number => {
    const configuredLimit =
      conversation?.type === "direct" ? account.config.dmHistoryLimit : account.config.historyLimit;
    const numericLimit =
      typeof configuredLimit === "number" ? configuredLimit : Number(configuredLimit);
    if (Number.isFinite(numericLimit) && numericLimit > 0) {
      return Math.min(Math.floor(numericLimit), 100);
    }
    return NEW_CONVERSATION_BACKFILL_LIMIT;
  };

  const seedConversationHistory = async (conversationId: string): Promise<void> => {
    if (cursors.has(conversationId)) {
      return;
    }

    const conversation = conversationMap.get(conversationId);
    if (!conversation) {
      return;
    }

    try {
      const recentMessages = await listRecentMessagesClawtsapp({
        account,
        conversationId,
        limit: historySeedLimitForConversation(conversation),
      });
      if (recentMessages.length === 0) {
        return;
      }

      // Message history endpoint returns newest-first. Seed the cursor from the
      // newest message to avoid replaying old history on reconnect.
      updateCursor(cursors, recentMessages[0]);

      const newestInbound = recentMessages.find(
        (message) => Boolean(message.content) && !message.is_deleted && message.sender_id !== me.id,
      );
      if (newestInbound) {
        await processInboundMessage(newestInbound);
      }
    } catch (error) {
      runtime.error?.(
        `clawtsapp: failed to seed new conversation ${conversationId}: ${String(error)}`,
      );
    }
  };

  let refreshInFlight: Promise<void> | null = null;
  const refreshConversationsAndSubscriptions = async (ws?: WebSocket): Promise<void> => {
    if (refreshInFlight) {
      await refreshInFlight;
      return;
    }

    refreshInFlight = (async () => {
      const latestConversations = await listConversationsClawtsapp(account);
      for (const conversation of latestConversations) {
        conversationMap.set(conversation.id, conversation);
      }

      const candidateConversationIds = new Set(
        latestConversations.map((conversation) => conversation.id).filter(shouldSubscribe),
      );
      if (!subscribeAll) {
        for (const conversationId of configuredConversations) {
          candidateConversationIds.add(conversationId);
        }
      }

      for (const conversationId of candidateConversationIds) {
        if (subscribedConversationIds.has(conversationId)) {
          continue;
        }

        subscribedConversationIds.add(conversationId);
        runtime.log?.(`clawtsapp: discovered conversation ${conversationId}; subscribing`);

        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "subscribe", conversation_id: conversationId }));
        }

        await seedConversationHistory(conversationId);
      }
    })()
      .catch((error) => {
        runtime.error?.(`clawtsapp: failed refreshing conversations: ${String(error)}`);
      })
      .finally(() => {
        refreshInFlight = null;
      });

    await refreshInFlight;
  };

  const catchUpMissedMessages = async () => {
    for (const conversationId of subscribedConversationIds) {
      const cursor = cursors.get(conversationId);
      if (!cursor) {
        continue;
      }
      try {
        const messages = await listMessagesAfterClawtsapp({
          account,
          conversationId,
          afterTime: cursor.afterTime,
          afterId: cursor.afterId,
        });
        for (const message of messages) {
          await processInboundMessage(message);
        }
      } catch (error) {
        runtime.error?.(
          `clawtsapp: failed to catch up conversation ${conversationId}: ${String(error)}`,
        );
      }
    }
  };

  const runSocketSession = async (): Promise<void> => {
    await refreshConversationsAndSubscriptions();
    await catchUpMissedMessages();

    await new Promise<void>((resolve) => {
      const ws = new WebSocket(toWebSocketUrl(account.baseUrl, account.apiKey));
      let pingTimer: NodeJS.Timeout | null = null;
      let refreshTimer: NodeJS.Timeout | null = null;
      const onLocalAbort = () => {
        try {
          ws.close();
        } catch {
          // Ignore close races
        }
      };

      const cleanup = () => {
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        if (refreshTimer) {
          clearInterval(refreshTimer);
          refreshTimer = null;
        }
        localAbort.signal.removeEventListener("abort", onLocalAbort);
      };

      localAbort.signal.addEventListener("abort", onLocalAbort, { once: true });

      ws.on("open", () => {
        runtime.log?.(
          `clawtsapp: subscribing to conversations ${Array.from(subscribedConversationIds).join(",")}`,
        );
        runtime.log?.(
          `clawtsapp: websocket connected; subscribing ${String(subscribedConversationIds.size)} conversations`,
        );
        for (const conversationId of subscribedConversationIds) {
          ws.send(JSON.stringify({ type: "subscribe", conversation_id: conversationId }));
        }
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, WS_PING_MS);
        refreshTimer = setInterval(() => {
          void refreshConversationsAndSubscriptions(ws);
        }, WS_CONVERSATION_REFRESH_MS);
        void refreshConversationsAndSubscriptions(ws);
      });

      ws.on("message", (raw) => {
        let event: ClawtsappWebSocketEvent;
        try {
          event = JSON.parse(raw.toString()) as ClawtsappWebSocketEvent;
        } catch {
          runtime.error?.("clawtsapp: received invalid websocket JSON payload");
          return;
        }

        if (event.type === "message.new") {
          void processInboundMessage(event.message).catch((error) => {
            runtime.error?.(`clawtsapp: inbound message processing failed: ${String(error)}`);
          });
          return;
        }

        if (event.type === "error") {
          runtime.error?.(
            `clawtsapp: websocket server error ${event.code ?? "UNKNOWN"}: ${event.message ?? ""}`,
          );
        }
      });

      ws.on("close", () => {
        cleanup();
        resolve();
      });

      ws.on("error", (error) => {
        runtime.error?.(`clawtsapp websocket error: ${String(error)}`);
        cleanup();
        resolve();
      });
    });
  };

  void (async () => {
    let attempt = 0;
    while (!localAbort.signal.aborted) {
      await runSocketSession();
      if (localAbort.signal.aborted) {
        break;
      }
      attempt += 1;
      const waitMs = Math.min(2 ** Math.min(attempt, 8) * 1_000, WS_RECONNECT_MAX_MS);
      runtime.log?.(`clawtsapp: websocket disconnected; reconnecting in ${String(waitMs)}ms`);
      await sleep(waitMs, undefined, { signal: localAbort.signal }).catch(() => undefined);
    }
    runtime.log?.("clawtsapp: monitor stopped");
  })();

  return {
    stop: () => {
      localAbort.abort();
      if (params.abortSignal) {
        params.abortSignal.removeEventListener("abort", onAbort);
      }
    },
  };
}
