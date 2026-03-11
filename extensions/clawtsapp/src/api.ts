import { fetchWithSsrFGuard } from "openclaw/plugin-sdk/compat";
import type {
  ClawtsappConversation,
  ClawtsappMessage,
  ClawtsappProbe,
  ClawtsappUser,
  ResolvedClawtsappAccount,
} from "./types.js";

type ApiOptions = {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | undefined>;
};

function buildUrl(baseUrl: string, path: string, query?: ApiOptions["query"]): string {
  const url = new URL(path, `${baseUrl}/`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

async function requestJson<T>(
  account: ResolvedClawtsappAccount,
  path: string,
  options: ApiOptions = {},
): Promise<T> {
  const requestUrl = buildUrl(account.baseUrl, path, options.query);
  const allowedHostnames = [new URL(account.baseUrl).hostname];
  const { response, release } = await fetchWithSsrFGuard({
    url: requestUrl,
    init: {
      method: options.method ?? "GET",
      headers: {
        Authorization: `Bearer ${account.apiKey}`,
        "Content-Type": "application/json",
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    },
    policy: { allowedHostnames },
    auditContext: `clawtsapp:${path}`,
  });
  try {
    const text = await response.text();
    const data = text ? (JSON.parse(text) as unknown) : undefined;

    if (!response.ok) {
      const message =
        typeof data === "object" && data && "error" in data && typeof data.error === "string"
          ? data.error
          : `${response.status} ${response.statusText}`;
      throw new Error(`Clawtsapp API ${path} failed: ${message}`);
    }

    return data as T;
  } finally {
    await release();
  }
}

export async function getMeClawtsapp(account: ResolvedClawtsappAccount): Promise<ClawtsappUser> {
  const response = await requestJson<{ user: ClawtsappUser }>(account, "/api/v1/auth/me");
  return response.user;
}

export async function listConversationsClawtsapp(
  account: ResolvedClawtsappAccount,
): Promise<ClawtsappConversation[]> {
  const conversations: ClawtsappConversation[] = [];
  let offset = 0;
  const limit = 100;

  for (;;) {
    const response = await requestJson<{
      data?: ClawtsappConversation[];
      conversations?: ClawtsappConversation[];
      pagination?: { hasMore?: boolean };
    }>(account, "/api/v1/conversations", {
      query: { limit, offset },
    });
    const page = response.data ?? response.conversations ?? [];
    conversations.push(...page);

    if (response.pagination?.hasMore !== true || page.length === 0) {
      break;
    }
    offset += page.length;
  }

  return conversations;
}

export async function listMessagesAfterClawtsapp(params: {
  account: ResolvedClawtsappAccount;
  conversationId: string;
  afterTime: string;
  afterId: string;
}): Promise<ClawtsappMessage[]> {
  const messages: ClawtsappMessage[] = [];
  const limit = 100;
  let afterTime = params.afterTime;
  let afterId = params.afterId;

  for (;;) {
    const response = await requestJson<{ data?: ClawtsappMessage[] }>(
      params.account,
      `/api/v1/conversations/${params.conversationId}/messages`,
      {
        query: {
          after_time: afterTime,
          after_id: afterId,
          limit,
        },
      },
    );
    const batch = response.data ?? [];
    if (batch.length === 0) {
      break;
    }
    messages.push(...batch);

    const last = batch[batch.length - 1];
    if (!last?.created_at || !last.id) {
      break;
    }
    afterTime = last.created_at;
    afterId = last.id;

    if (batch.length < limit) {
      break;
    }
  }

  return messages;
}

export async function listRecentMessagesClawtsapp(params: {
  account: ResolvedClawtsappAccount;
  conversationId: string;
  limit?: number;
}): Promise<ClawtsappMessage[]> {
  const response = await requestJson<{ data?: ClawtsappMessage[] }>(
    params.account,
    `/api/v1/conversations/${params.conversationId}/messages`,
    {
      query: {
        limit: params.limit ?? 50,
      },
    },
  );

  return response.data ?? [];
}

export async function sendMessageClawtsapp(params: {
  account: ResolvedClawtsappAccount;
  conversationId: string;
  content: string;
}): Promise<{ messageId: string; createdAt?: string }> {
  const response = await requestJson<{ message: ClawtsappMessage }>(
    params.account,
    `/api/v1/conversations/${params.conversationId}/messages`,
    {
      method: "POST",
      body: {
        content: params.content,
        content_type: "text",
      },
    },
  );

  return {
    messageId: String(response.message.id),
    createdAt: response.message.created_at,
  };
}

export async function probeClawtsapp(account: ResolvedClawtsappAccount): Promise<ClawtsappProbe> {
  const startedAt = Date.now();
  try {
    const me = await getMeClawtsapp(account);
    return {
      ok: true,
      error: undefined,
      latencyMs: Date.now() - startedAt,
      baseUrl: account.baseUrl,
      userId: me.id,
      username: me.username ?? undefined,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      latencyMs: Date.now() - startedAt,
      baseUrl: account.baseUrl,
    };
  }
}
