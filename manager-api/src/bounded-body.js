const DEFAULT_MAX_MULTIPART_BYTES = 6 * 1024 * 1024;

/**
 * Read an incoming request body with a hard streaming byte ceiling.
 * Do not call request.formData() before this guard: formData() buffers the
 * multipart body before application-level file-size checks can run.
 */
export async function readBoundedRequestBody(request, maxBytes = DEFAULT_MAX_MULTIPART_BYTES) {
  if (!request || !request.body || !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new Error("invalid_request_body");
  }

  const declaredLength = request.headers?.get?.("content-length");
  if (declaredLength !== null && declaredLength !== undefined && declaredLength !== "") {
    if (!/^\d+$/.test(declaredLength) || Number(declaredLength) > maxBytes) {
      throw new Error("request_body_too_large");
    }
  }

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (!(part.value instanceof Uint8Array)) {
        await reader.cancel("invalid_request_body").catch(() => {});
        throw new Error("invalid_request_body");
      }
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("request_body_too_large").catch(() => {});
        throw new Error("request_body_too_large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export const MAX_PUBLIC_APPLICATION_MULTIPART_BYTES = DEFAULT_MAX_MULTIPART_BYTES;
