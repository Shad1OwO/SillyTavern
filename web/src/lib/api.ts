/**
 * SillyTavern Express backend HTTP client.
 * Manages CSRF tokens (/csrf-token + X-CSRF-Token), session cookies,
 * typed JSON/FormData requests, and unbuffered streaming generation requests.
 */

import type {
    CharacterSummary,
    CurrentUserProfile,
    ParsedSettings,
    ServerVersionInfo,
    SettingsGetResponse,
    UserViewModel,
} from '@/types/sillytavern';

let cachedCsrfToken: string | null = null;
let csrfInFlight: Promise<string> | null = null;

export class ApiError extends Error {
    readonly status: number;
    readonly body: unknown;

    constructor(message: string, status: number, body?: unknown) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.body = body;
    }
}

/**
 * Fetches and caches the Express CSRF token (supports `disabled` when --disableCsrf is active).
 */
export async function ensureCsrfToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && cachedCsrfToken) {
        return cachedCsrfToken;
    }

    if (!forceRefresh && csrfInFlight) {
        return csrfInFlight;
    }

    csrfInFlight = (async () => {
        const res = await fetch('/csrf-token', {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
        });

        if (!res.ok) {
            throw new ApiError(`Failed to acquire CSRF token (${res.status})`, res.status);
        }

        const data = (await res.json()) as { token?: string };
        const token = data.token ?? '';
        cachedCsrfToken = token;
        return token;
    })();

    try {
        return await csrfInFlight;
    } finally {
        csrfInFlight = null;
    }
}

/**
 * Clears the cached CSRF token (called on logout or 403 CSRF rejection).
 */
export function clearCsrfToken(): void {
    cachedCsrfToken = null;
}

/**
 * Synchronous header builder matching SillyTavern's `getRequestHeaders()`.
 * Call `ensureCsrfToken()` during app bootstrap so the token is populated.
 */
export function getRequestHeaders(options: { omitContentType?: boolean } = {}): Record<string, string> {
    const headers: Record<string, string> = {};
    if (!options.omitContentType) {
        headers['Content-Type'] = 'application/json';
    }
    if (cachedCsrfToken) {
        headers['X-CSRF-Token'] = cachedCsrfToken;
    }
    return headers;
}

async function parseErrorBody(res: Response): Promise<{ message: string; body: unknown }> {
    const contentType = res.headers.get('content-type') ?? '';
    try {
        if (contentType.includes('application/json')) {
            const json = (await res.json()) as { error?: string | { message?: string }; message?: string };
            const msg =
                typeof json.error === 'string'
                    ? json.error
                    : json.error?.message || json.message || res.statusText || `HTTP ${res.status}`;
            return { message: msg, body: json };
        }
        const text = await res.text();
        return { message: text.trim() || res.statusText || `HTTP ${res.status}`, body: text };
    } catch {
        return { message: res.statusText || `HTTP ${res.status}`, body: null };
    }
}

/**
 * Core fetch wrapper with automatic CSRF header injection and one-time CSRF token retry.
 */
export async function apiFetch(
    url: string,
    init: RequestInit & { omitContentType?: boolean; skipCsrf?: boolean } = {},
): Promise<Response> {
    const { omitContentType = false, skipCsrf = false, ...fetchInit } = init;
    const method = (fetchInit.method ?? 'GET').toUpperCase();
    const needsCsrf = !skipCsrf && !['GET', 'HEAD', 'OPTIONS'].includes(method);

    const buildHeaders = async (forceRefresh = false): Promise<Headers> => {
        const headers = new Headers(fetchInit.headers);
        if (needsCsrf) {
            const token = await ensureCsrfToken(forceRefresh);
            if (token && !headers.has('X-CSRF-Token')) {
                headers.set('X-CSRF-Token', token);
            }
        }
        if (
            !omitContentType &&
            fetchInit.body &&
            !(fetchInit.body instanceof FormData) &&
            !headers.has('Content-Type')
        ) {
            headers.set('Content-Type', 'application/json');
        }
        return headers;
    };

    let response = await fetch(url, {
        ...fetchInit,
        method,
        headers: await buildHeaders(false),
        credentials: 'same-origin',
    });

    // Retry once on stale CSRF token (e.g., server restart or fresh session cookie)
    if (response.status === 403 && needsCsrf) {
        const cloned = response.clone();
        const text = await cloned.text().catch(() => '');
        if (/csrf/i.test(text)) {
            clearCsrfToken();
            const retryHeaders = new Headers(fetchInit.headers);
            const freshToken = await ensureCsrfToken(true);
            if (freshToken) {
                retryHeaders.set('X-CSRF-Token', freshToken);
            }
            if (
                !omitContentType &&
                fetchInit.body &&
                !(fetchInit.body instanceof FormData) &&
                !retryHeaders.has('Content-Type')
            ) {
                retryHeaders.set('Content-Type', 'application/json');
            }
            response = await fetch(url, {
                ...fetchInit,
                method,
                headers: retryHeaders,
                credentials: 'same-origin',
            });
        }
    }

    return response;
}

/**
 * Typed JSON API helper (defaults to POST like SillyTavern's backend routes).
 */
export async function apiJson<T>(
    url: string,
    body?: unknown,
    init: Omit<RequestInit, 'body'> = {},
): Promise<T> {
    const method = init.method ?? (body !== undefined ? 'POST' : 'GET');
    const response = await apiFetch(url, {
        ...init,
        method,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
        const { message, body: errorBody } = await parseErrorBody(response);
        throw new ApiError(message, response.status, errorBody);
    }

    if (response.status === 204) {
        return undefined as T;
    }

    return (await response.json()) as T;
}

/**
 * Multipart FormData upload helper (preserves browser multipart boundary).
 */
export async function apiUpload<T>(
    url: string,
    formData: FormData,
    init: Omit<RequestInit, 'body' | 'method'> = {},
): Promise<T> {
    const response = await apiFetch(url, {
        ...init,
        method: 'POST',
        body: formData,
        omitContentType: true,
    });

    if (!response.ok) {
        const { message, body: errorBody } = await parseErrorBody(response);
        throw new ApiError(message, response.status, errorBody);
    }

    if (response.status === 204) {
        return undefined as T;
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
        return (await response.json()) as T;
    }
    return (await response.text()) as unknown as T;
}

/**
 * Opens an unbuffered streaming POST request (used for LLM generation SSE endpoints).
 */
export async function apiStream(
    url: string,
    body: unknown,
    signal?: AbortSignal,
): Promise<Response> {
    const response = await apiFetch(url, {
        method: 'POST',
        body: JSON.stringify(body),
        signal,
    });

    if (!response.ok) {
        const { message, body: errorBody } = await parseErrorBody(response);
        throw new ApiError(message, response.status, errorBody);
    }

    return response;
}

/* ---------- High-Level Typed Endpoint Helpers ---------- */

export async function fetchVersion(): Promise<ServerVersionInfo> {
    return apiJson<ServerVersionInfo>('/version', undefined, { method: 'GET' });
}

export async function fetchCurrentUser(): Promise<CurrentUserProfile | null> {
    const response = await apiFetch('/api/users/me', { method: 'GET' });
    if (response.status === 401 || response.status === 403) {
        return null;
    }
    if (!response.ok) {
        const { message, body } = await parseErrorBody(response);
        throw new ApiError(message, response.status, body);
    }
    return (await response.json()) as CurrentUserProfile;
}

export async function fetchUsersList(): Promise<{ discreet: boolean; users: UserViewModel[] }> {
    const response = await apiFetch('/api/users/list', {
        method: 'POST',
        body: JSON.stringify({}),
    });

    if (response.status === 204) {
        return { discreet: true, users: [] };
    }

    if (!response.ok) {
        const { message, body } = await parseErrorBody(response);
        throw new ApiError(message, response.status, body);
    }

    const users = (await response.json()) as UserViewModel[];
    return { discreet: false, users };
}

export async function loginUser(handle: string, password: string): Promise<{ handle: string }> {
    const result = await apiJson<{ handle: string }>('/api/users/login', { handle, password });
    // Session changed; fetch fresh CSRF token on next authenticated call
    clearCsrfToken();
    return result;
}

export async function logoutUser(): Promise<void> {
    await apiJson<void>('/api/users/logout', {});
    clearCsrfToken();
}

export async function recoverPasswordStep1(handle: string): Promise<void> {
    await apiJson<void>('/api/users/recover-step1', { handle });
}

export async function recoverPasswordStep2(
    handle: string,
    code: string,
    newPassword: string,
): Promise<void> {
    await apiJson<void>('/api/users/recover-step2', { handle, code, newPassword });
}

export async function fetchSettingsBundle(): Promise<SettingsGetResponse> {
    return apiJson<SettingsGetResponse>('/api/settings/get', {});
}

export async function saveSettingsRaw(settings: ParsedSettings): Promise<{ result: string }> {
    return apiJson<{ result: string }>('/api/settings/save', settings);
}

export async function fetchCharactersList(): Promise<CharacterSummary[]> {
    return apiJson<CharacterSummary[]>('/api/characters/all', {});
}

export async function fetchScriptsList(): Promise<string[]> {
    const response = await apiFetch('/api/scripts/list', { method: 'POST', body: JSON.stringify({}) });
    if (!response.ok) return [];
    const data = (await response.json()) as string[] | { scripts?: string[] };
    return Array.isArray(data) ? data : (data.scripts ?? []);
}

export async function pingSession(extend = false): Promise<boolean> {
    const response = await apiFetch(extend ? '/api/ping?extend=1' : '/api/ping', {
        method: 'POST',
        body: JSON.stringify({}),
    });
    return response.ok;
}
