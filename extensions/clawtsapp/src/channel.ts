import {
  buildChannelConfigSchema,
  buildRuntimeAccountStatusSnapshot,
  buildProbeChannelStatusSummary,
  createAccountStatusSink,
  createDefaultChannelRuntimeState,
  runPassiveAccountLifecycle,
  type ChannelPlugin,
} from "openclaw/plugin-sdk/compat";
import { ClawtsappConfigSchema } from "./config-schema.js";
import { resolveClawtsappAccount } from "./accounts.js";
import { normalizeClawtsappTarget, looksLikeClawtsappTargetId } from "./normalize.js";
import { sendClawtsappText } from "./send.js";
import { monitorClawtsappProvider } from "./monitor.js";
import { probeClawtsapp } from "./api.js";
import { getClawtsappRuntime } from "./runtime.js";
import type { CoreConfig, ResolvedClawtsappAccount } from "./types.js";

const meta = {
  id: "clawtsapp",
  label: "Clawtsapp",
  selectionLabel: "Clawtsapp (API + WebSocket)",
  docsPath: "/channels/clawtsapp",
  docsLabel: "clawtsapp",
  blurb: "Clawtsapp API channel with real-time WebSocket events.",
  aliases: ["clawts"],
  order: 66,
};

export const clawtsappPlugin: ChannelPlugin<ResolvedClawtsappAccount> = {
  id: "clawtsapp",
  meta,
  capabilities: {
    chatTypes: ["direct", "group"],
    media: true,
    threads: false,
    blockStreaming: true,
  },
  reload: { configPrefixes: ["channels.clawtsapp"] },
  configSchema: buildChannelConfigSchema(ClawtsappConfigSchema),
  config: {
    listAccountIds: () => ["default"],
    resolveAccount: (cfg) => resolveClawtsappAccount(cfg as CoreConfig),
    defaultAccountId: () => "default",
    setAccountEnabled: ({ cfg, enabled }) => ({
      ...cfg,
      channels: {
        ...cfg.channels,
        clawtsapp: {
          ...cfg.channels?.clawtsapp,
          enabled,
        },
      },
    }),
    deleteAccount: ({ cfg }) => {
      const next = { ...cfg } as CoreConfig;
      const channels = { ...(cfg.channels ?? {}) } as Record<string, unknown>;
      delete channels.clawtsapp;
      if (Object.keys(channels).length > 0) {
        next.channels = channels as CoreConfig["channels"];
      } else {
        delete next.channels;
      }
      return next;
    },
    isConfigured: (account) => account.configured,
    describeAccount: (account) => ({
      accountId: account.accountId,
      enabled: account.enabled,
      configured: account.configured,
      baseUrl: account.baseUrl,
      apiKeySource: account.apiKeySource,
    }),
  },
  messaging: {
    normalizeTarget: normalizeClawtsappTarget,
    targetResolver: {
      looksLikeId: looksLikeClawtsappTargetId,
      hint: "<conversationId|clawtsapp:conversationId>",
    },
  },
  outbound: {
    deliveryMode: "direct",
    chunker: (text, limit) => getClawtsappRuntime().channel.text.chunkMarkdownText(text, limit),
    chunkerMode: "markdown",
    textChunkLimit: 4000,
    sendText: async ({ cfg, to, text }) => {
      const result = await sendClawtsappText({
        cfg: cfg as CoreConfig,
        to,
        text,
      });
      return {
        channel: "clawtsapp",
        messageId: result.messageId,
        target: result.target,
        timestamp: result.timestamp,
      };
    },
    sendMedia: async ({ cfg, to, text, mediaUrl }) => {
      const combined = mediaUrl ? `${text}\n\nAttachment: ${mediaUrl}` : text;
      const result = await sendClawtsappText({
        cfg: cfg as CoreConfig,
        to,
        text: combined,
      });
      return {
        channel: "clawtsapp",
        messageId: result.messageId,
        target: result.target,
        timestamp: result.timestamp,
      };
    },
  },
  status: {
    defaultRuntime: createDefaultChannelRuntimeState("default"),
    buildChannelSummary: ({ snapshot }) => buildProbeChannelStatusSummary(snapshot),
    probeAccount: async ({ account }) => await probeClawtsapp(account),
    buildAccountSnapshot: ({ account, runtime, probe }) => {
      const runtimeState = buildRuntimeAccountStatusSnapshot({ runtime });
      return {
        accountId: account.accountId,
        enabled: account.enabled,
        configured: account.configured,
        baseUrl: account.baseUrl,
        apiKeySource: account.apiKeySource,
        running: runtimeState.running,
        lastStartAt: runtimeState.lastStartAt,
        lastStopAt: runtimeState.lastStopAt,
        lastError: runtimeState.lastError,
        probe,
        lastProbeAt: runtime?.lastProbeAt ?? null,
        lastInboundAt: runtime?.lastInboundAt ?? null,
        lastOutboundAt: runtime?.lastOutboundAt ?? null,
      };
    },
  },
  gateway: {
    startAccount: async (ctx) => {
      const account = resolveClawtsappAccount(ctx.cfg as CoreConfig);
      if (!account.configured) {
        throw new Error(
          "Clawtsapp is not configured (missing API key). Set channels.clawtsapp.apiKey / apiKeyFile / CLAWTSAPP_API_KEY.",
        );
      }

      const statusSink = createAccountStatusSink({
        accountId: ctx.accountId,
        setStatus: ctx.setStatus,
      });

      await runPassiveAccountLifecycle({
        abortSignal: ctx.abortSignal,
        start: async () =>
          await monitorClawtsappProvider({
            config: ctx.cfg as CoreConfig,
            runtime: ctx.runtime,
            abortSignal: ctx.abortSignal,
            statusSink,
          }),
        stop: async (monitor) => {
          monitor.stop();
        },
      });
    },
  },
};
