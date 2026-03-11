export function normalizeClawtsappTarget(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) {
    return undefined;
  }

  let value = trimmed;
  if (value.startsWith("clawtsapp:")) {
    value = value.slice("clawtsapp:".length).trim();
  }
  if (value.startsWith("conversation:")) {
    value = value.slice("conversation:".length).trim();
  }

  if (!value) {
    return undefined;
  }

  return `clawtsapp:${value}`;
}

export function looksLikeClawtsappTargetId(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  return (
    /^clawtsapp:/i.test(trimmed) ||
    /^conversation:/i.test(trimmed) ||
    /^[0-9a-f-]{12,}$/i.test(trimmed)
  );
}

export function conversationIdFromTarget(raw: string): string {
  const normalized = normalizeClawtsappTarget(raw);
  if (!normalized) {
    throw new Error(`Invalid Clawtsapp target: ${raw}`);
  }
  return normalized.slice("clawtsapp:".length);
}
