const API_BASE = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000/api/v1').replace(/\/$/, '');

export class ApiError extends Error {
  public status: number;
  public errors: Record<string, string[]>;
  public payload: unknown;

  constructor(message: string, status: number, errors: Record<string, string[]> = {}, payload: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.payload = payload;
  }

  public firstDetail(): string {
    const firstKey = Object.keys(this.errors)[0];
    if (firstKey && this.errors[firstKey]?.length) {
      return this.errors[firstKey][0] ?? this.message;
    }
    return this.message;
  }
}

let authTokenGetter: (() => string | null) | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function configureApiClient(
  getToken: () => string | null,
  onUnauthorized: () => void,
): void {
  authTokenGetter = getToken;
  unauthorizedHandler = onUnauthorized;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  auth?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, idempotencyKey, auth = true } = options;

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (idempotencyKey) {
    headers['X-Idempotency-Key'] = idempotencyKey;
  }

  const token = auth ? authTokenGetter?.() : null;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path.startsWith('/') ? path : `/${path}`}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(`Unable to reach Venance API at ${API_BASE}. Ensure the backend server is running and CORS allows this origin.`);
  }

  if (response.status === 204) {
    return {} as T;
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }

  if (!response.ok) {
    if (response.status === 401 && auth) {
      unauthorizedHandler?.();
    }

    const msg =
      (typeof data?.message === 'string' && data.message) ||
      `Request failed (${response.status})`;
    const errs =
      data?.errors && typeof data.errors === 'object'
        ? (data.errors as Record<string, string[]>)
        : {};

    throw new ApiError(msg, response.status, errs, data);
  }

  return (data ?? {}) as T;
}
