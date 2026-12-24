import { errorResponseSchema } from '@courtbook/shared';

/** Every failed API call throws this, whether the server answered or not. */
export class ApiError extends Error {
  constructor(
    /** An `ErrorCode` from the contract, or NETWORK_ERROR / INVALID_RESPONSE from the browser. */
    readonly code: string,
    /** Vietnamese text that can be shown to the user. */
    message: string,
    /** HTTP status, 0 when no response arrived. */
    readonly status: number,
    readonly details: Record<string, unknown> = {},
    /** Matches the server log. Empty when the server did not send one. */
    readonly requestId = '',
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function networkError() {
  return new ApiError('NETWORK_ERROR', 'Không kết nối được. Kiểm tra mạng rồi thử lại.', 0);
}

/** Turns a non-2xx response into an ApiError. */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = errorResponseSchema.safeParse(body);
  if (parsed.success) {
    const { code, message, details, requestId } = parsed.data;
    return new ApiError(code, message, response.status, details, requestId);
  }

  // The answer did not come from our API: a proxy error page, or the API is not running
  if (response.status === 429) {
    return new ApiError('TOO_MANY_REQUESTS', 'Bạn thao tác quá nhanh. Vui lòng đợi một chút.', 429);
  }
  return new ApiError(
    response.status >= 500 ? 'INTERNAL_ERROR' : 'INVALID_RESPONSE',
    // Often the proxy in front of a server that is still waking up
    'Máy chủ đang khởi động hoặc gặp sự cố. Đợi vài giây rồi thử lại.',
    response.status,
  );
}

/** Worth retrying automatically: the same request may work a moment later. */
export function isTemporaryError(error: unknown) {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500);
}
