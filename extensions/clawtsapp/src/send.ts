import { resolveClawtsappAccount } from "./accounts.js";
import { sendMessageClawtsapp } from "./api.js";
import { conversationIdFromTarget } from "./normalize.js";
import { getClawtsappRuntime } from "./runtime.js";
import type { CoreConfig } from "./types.js";

export async function sendClawtsappText(params: {
  cfg: CoreConfig;
  to: string;
  text: string;
}): Promise<{ messageId: string; target: string; timestamp?: number }> {
  const account = resolveClawtsappAccount(params.cfg);
  if (!account.configured) {
    throw new Error(
      "Clawtsapp is not configured. Set channels.clawtsapp.apiKey (or apiKeyFile / CLAWTSAPP_API_KEY).",
    );
  }

  const conversationId = conversationIdFromTarget(params.to);
  const tableMode = getClawtsappRuntime().channel.text.resolveMarkdownTableMode({
    cfg: params.cfg,
    channel: "clawtsapp",
    accountId: account.accountId,
  });
  const message = getClawtsappRuntime().channel.text.convertMarkdownTables(
    params.text.trim(),
    tableMode,
  );

  if (!message) {
    throw new Error("Message must be non-empty for Clawtsapp sends");
  }

  const result = await sendMessageClawtsapp({
    account,
    conversationId,
    content: message,
  });

  getClawtsappRuntime().channel.activity.record({
    channel: "clawtsapp",
    accountId: account.accountId,
    direction: "outbound",
  });

  return {
    messageId: result.messageId,
    target: `clawtsapp:${conversationId}`,
    timestamp: result.createdAt ? Date.parse(result.createdAt) : undefined,
  };
}
