import type { BaseProbeResult, OpenClawConfig } from "openclaw/plugin-sdk/compat";

export type ClawtsappChannelConfig = {
  enabled?: boolean;
  baseUrl?: string;
  apiKey?: string;
  apiKeyFile?: string;
  subscribeAllConversations?: boolean;
  conversations?: string[];
  historyLimit?: number;
  dmHistoryLimit?: number;
  textChunkLimit?: number;
  chunkMode?: "length" | "newline";
  blockStreaming?: boolean;
  blockStreamingCoalesce?: {
    minChars?: number;
    idleMs?: number;
  };
};

export type CoreConfig = OpenClawConfig & {
  channels?: OpenClawConfig["channels"] & {
    clawtsapp?: ClawtsappChannelConfig;
  };
};

export type ResolvedClawtsappAccount = {
  accountId: "default";
  enabled: boolean;
  configured: boolean;
  baseUrl: string;
  apiKey: string;
  apiKeySource: "env" | "file" | "config" | "none";
  config: ClawtsappChannelConfig;
};

export type ClawtsappUser = {
  id: string;
  username?: string | null;
  display_name?: string | null;
};

export type ClawtsappConversation = {
  id: string;
  type?: "direct" | "group" | string;
  name?: string | null;
};

export type ClawtsappMessage = {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string | null;
  content_type?: string | null;
  created_at: string;
  sender_username?: string | null;
  sender_display_name?: string | null;
  is_deleted?: boolean;
};

export type ClawtsappWebSocketEvent =
  | {
      type: "message.new";
      conversation_id: string;
      message: ClawtsappMessage;
    }
  | {
      type: "message.updated";
      conversation_id: string;
      message: Partial<ClawtsappMessage> & { id: string };
    }
  | {
      type: "message.deleted";
      conversation_id: string;
      message_id: string;
    }
  | {
      type: "typing.start" | "typing.stop";
      conversation_id: string;
      user_id: string;
      username?: string;
    }
  | {
      type: "member.joined";
      conversation_id: string;
      user: ClawtsappUser;
    }
  | {
      type: "member.left";
      conversation_id: string;
      user_id: string;
    }
  | {
      type: "conversation.updated";
      conversation: ClawtsappConversation;
    }
  | {
      type: "pong";
    }
  | {
      type: "error";
      code?: string;
      message?: string;
    };

export type ClawtsappMonitor = {
  stop: () => void;
};

export type ClawtsappProbe = BaseProbeResult<string> & {
  baseUrl: string;
  latencyMs?: number;
  userId?: string;
  username?: string;
};
