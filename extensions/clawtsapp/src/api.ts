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

function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const details: string[] = [error.message];
  const withCause = error as Error & { cause?: unknown };
  if (withCause.cause instanceof Error) {
    const cause = withCause.cause as Error & {
      code?: string;
      errno?: string | number;
      address?: string;
      port?: number;
    };
    const fragments = [cause.message];
    if (cause.code) fragments.push(`code=${cause.code}`);
    if (cause.errno !== undefined) fragments.push(`errno=${String(cause.errno)}`);
    if (cause.address) fragments.push(`address=${cause.address}`);
    if (cause.port !== undefined) fragments.push(`port=${String(cause.port)}`);
    details.push(`cause: ${fragments.join(" ")}`);
  } else if (withCause.cause !== undefined) {
    details.push(`cause: ${String(withCause.cause)}`);
  }
  return details.join(" | ");
}

function truncateBody(text: string, max = 280): string {
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, max)}…`;
}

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
  let guarded: { response: Response; release: () => Promise<void> };
  try {
    guarded = await fetchWithSsrFGuard({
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
  } catch (error) {
    throw new Error(
      `Clawtsapp API ${path} request failed (url=${requestUrl}): ${describeError(error)}`,
    );
  }

  const { response, release } = guarded;
  try {
    const text = await response.text();
    let data: unknown;
    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        throw new Error(
          `Clawtsapp API ${path} returned non-JSON response (url=${requestUrl}, status=${response.status}): ${truncateBody(text)}`,
        );
      }
    }

    if (!response.ok) {
      const message =
        typeof data === "object" && data && "error" in data && typeof data.error === "string"
          ? data.error
          : `${response.status} ${response.statusText} body=${truncateBody(text || "<empty>")}`;
      throw new Error(`Clawtsapp API ${path} failed (url=${requestUrl}): ${message}`);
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
