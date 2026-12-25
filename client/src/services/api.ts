import type { ApiErrorResponse, ApiFieldError, ApiSuccessResponse } from '../types';

const API_BASE_URL = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ApiFieldError[];

  constructor(message: string, status: number, code: string, details?: ApiFieldError[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type UnauthorizedHandler = (code: string, message: string) => void;
let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null) {
  unauthorizedHandler = handler;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipUnauthorizedRedirect?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<ApiSuccessResponse<T>> {
  const { body, headers, skipUnauthorizedRedirect = false, ...rest } = options;

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    credentials: 'include',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let payload: ApiSuccessResponse<T> | ApiErrorResponse | null = null;
  try {
    payload = (await response.json()) as ApiSuccessResponse<T> | ApiErrorResponse;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || !payload.success) {
    const errorInfo =
      payload && !payload.success
        ? payload.error
        : { code: 'REQUEST_FAILED', message: 'Unable to reach the SyncZone server.' };

    if (
      response.status === 401 &&
      !skipUnauthorizedRedirect &&
      unauthorizedHandler &&
      (errorInfo.code === 'SESSION_EXPIRED' || errorInfo.code === 'SESSION_REVOKED')
    ) {
      unauthorizedHandler(errorInfo.code, errorInfo.message);
    }

    throw new ApiError(errorInfo.message, response.status, errorInfo.code, errorInfo.details);
  }

  return payload;
}
