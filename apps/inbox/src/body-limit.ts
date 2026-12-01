export const MAX_WEBHOOK_BODY_BYTES = 262_144; // 256 KB

export type ReadBodyResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; status: 413; error: string };

/**
 * Reads a Request body up to maxBytes, aborting early before buffering
 * oversized payloads (checks Content-Length first and enforces byte cap per chunk).
 */
export async function readRawBodyWithLimit(
  request: Request,
  maxBytes: number = MAX_WEBHOOK_BODY_BYTES
): Promise<ReadBodyResult> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: "Payload exceeds maximum allowed size.",
      };
    }
  }

  const bodyStream = request.body;
  if (!bodyStream) {
    return { ok: true, bytes: new Uint8Array(0) };
  }

  const reader = bodyStream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          status: 413,
          error: "Payload exceeds maximum allowed size.",
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, bytes: combined };
}
