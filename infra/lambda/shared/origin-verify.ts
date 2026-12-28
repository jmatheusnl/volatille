import { timingSafeEqual } from 'node:crypto';

export type OriginHeadersEvent = {
  headers?: Record<string, string | undefined>;
};

const ORIGIN_HEADER = 'x-origin-verify';

function getHeaderCaseInsensitive(
  headers: Record<string, string | undefined> | undefined,
  targetName: string,
): string | undefined {
  if (!headers) {
    return undefined;
  }

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === targetName) {
      return value;
    }
  }

  return undefined;
}

/**
 * Validates the shared secret header sent by CloudFront using constant-time comparison.
 */
export function hasValidOriginHeader(event: OriginHeadersEvent): boolean {
  const expected = process.env.ORIGIN_VERIFY_SECRET;
  if (!expected) {
    return false;
  }

  const received = getHeaderCaseInsensitive(event.headers, ORIGIN_HEADER);
  if (!received) {
    return false;
  }

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(received, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, receivedBuf);
}

export function forbiddenOriginResponse() {
  return {
    statusCode: 403,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'Acesso negado' }),
  };
}
