/**
 * SillyTavern Express backend HTTP client.
 * Manages CSRF tokens (/csrf-token + X-CSRF-Token), session cookies,
 * typed JSON/FormData requests, and unbuffered streaming generation requests.
 */

import type {
    CharacterSummary,
    ChatHeaderLine,
    ChatListItem,
    ChatMessage,
    CurrentUserProfile,
    GroupChat,
    ParsedSettings,
    PinnedChatRef,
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

export async function fetchOneCharacter(avatarUrl: string): Promise<CharacterSummary> {
    return apiJson<CharacterSummary>('/api/characters/get', { avatar_url: avatarUrl });
}

export async function createCharacterCard(formData: FormData): Promise<string> {
    return apiUpload<string>('/api/characters/create', formData);
}

export async function editCharacterCard(formData: FormData): Promise<void> {
    await apiUpload<unknown>('/api/characters/edit', formData);
}

export async function deleteCharacterCard(avatarUrl: string, deleteChats = false): Promise<void> {
    await apiFetch('/api/characters/delete', {
        method: 'POST',
        body: JSON.stringify({ avatar_url: avatarUrl, delete_chats: deleteChats }),
    }).then(async (res) => {
        if (!res.ok) {
            const { message, body } = await parseErrorBody(res);
            throw new ApiError(message, res.status, body);
        }
    });
}

export async function duplicateCharacterCard(avatarUrl: string): Promise<{ path?: string }> {
    return apiJson<{ path?: string }>('/api/characters/duplicate', { avatar_url: avatarUrl });
}

export async function importCharacterFile(file: File, preservedName?: string): Promise<{ file_name?: string; error?: boolean }> {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'json';
    const formData = new FormData();
    formData.append('avatar', file);
    formData.append('file_type', ext);
    if (preservedName) {
        formData.append('preserved_name', preservedName);
    }
    return apiUpload<{ file_name?: string; error?: boolean }>('/api/characters/import', formData);
}

export async function exportCharacterFile(avatarUrl: string, format: 'png' | 'json' = 'png'): Promise<Blob> {
    const response = await apiFetch('/api/characters/export', {
        method: 'POST',
        body: JSON.stringify({ avatar_url: avatarUrl, format }),
    });
    if (!response.ok) {
        const { message, body } = await parseErrorBody(response);
        throw new ApiError(message, response.status, body);
    }
    return response.blob();
}

export async function fetchCharacterChats(avatarUrl: string): Promise<ChatListItem[]> {
    const data = await apiJson<ChatListItem[] | { error?: boolean }>('/api/characters/chats', {
        avatar_url: avatarUrl,
    });
    return Array.isArray(data) ? data : [];
}

/**
 * Checks whether a dropped JSON/lorebook file is a World Info lorebook rather than a character card
 * (matching uxplus isLorebookFile in public/scripts/world-info.js).
 */
export async function isLorebookFile(file: File): Promise<boolean> {
    try {
        const text = await file.text();
        const json = JSON.parse(text) as Record<string, unknown>;
        if (!json || typeof json !== 'object') return false;
        if (json.lorebookVersion !== undefined) return true;
        if (json.kind === 'memory') return true;
        if (json.type === 'risu') return true;
        return json.entries !== undefined && json.spec === undefined && json.data === undefined;
    } catch {
        return false;
    }
}

export async function importWorldInfoFile(file: File): Promise<{ name?: string }> {
    const formData = new FormData();
    formData.append('avatar', file);
    return apiUpload<{ name?: string }>('/api/worldinfo/import', formData);
}

/* ---------- Chats & Recent Chats ---------- */

export type RawChatArray = [ChatHeaderLine, ...ChatMessage[]];

export async function fetchCharacterChat(
    chName: string,
    fileName: string,
    avatarUrl: string,
): Promise<unknown[]> {
    const data = await apiJson<unknown[] | Record<string, never>>('/api/chats/get', {
        ch_name: chName,
        file_name: fileName,
        avatar_url: avatarUrl,
    });
    return Array.isArray(data) ? data : [];
}

export async function saveCharacterChat(params: {
    ch_name: string;
    file_name: string;
    avatar_url: string;
    chat: unknown[];
    force?: boolean;
    new_chat?: boolean;
}): Promise<{ ok?: boolean }> {
    return apiJson<{ ok?: boolean }>('/api/chats/save', params);
}

export async function renameChatFile(params: {
    is_group: boolean;
    avatar_url?: string;
    original_file: string;
    renamed_file: string;
}): Promise<{ ok?: boolean; sanitizedFileName?: string }> {
    return apiJson<{ ok?: boolean; sanitizedFileName?: string }>('/api/chats/rename', params);
}

export async function deleteCharacterChat(chatfile: string, avatarUrl: string): Promise<void> {
    await apiJson<unknown>('/api/chats/delete', { chatfile, avatar_url: avatarUrl });
}

export async function fetchRecentChats(max = 12, pinned: PinnedChatRef[] = []): Promise<ChatListItem[]> {
    const data = await apiJson<ChatListItem[]>('/api/chats/recent', { max, pinned });
    return Array.isArray(data) ? data : [];
}

/* ---------- Group Chats ---------- */

export async function fetchGroupsList(): Promise<GroupChat[]> {
    const data = await apiJson<GroupChat[]>('/api/groups/all', {});
    return Array.isArray(data) ? data : [];
}

export async function createGroup(group: Partial<GroupChat>): Promise<GroupChat> {
    return apiJson<GroupChat>('/api/groups/create', group);
}

export async function editGroup(group: GroupChat): Promise<{ ok?: boolean }> {
    return apiJson<{ ok?: boolean }>('/api/groups/edit', group);
}

export async function deleteGroup(id: string): Promise<void> {
    await apiJson<unknown>('/api/groups/delete', { id });
}

export async function fetchGroupChat(id: string): Promise<unknown[]> {
    const data = await apiJson<unknown[]>('/api/chats/group/get', { id });
    return Array.isArray(data) ? data : [];
}

export async function saveGroupChat(
    id: string,
    chat: unknown[],
    options: { force?: boolean; new_chat?: boolean } = {},
): Promise<{ ok?: boolean }> {
    return apiJson<{ ok?: boolean }>('/api/chats/group/save', {
        id,
        chat,
        ...options,
    });
}

export async function deleteGroupChat(id: string): Promise<void> {
    await apiJson<unknown>('/api/chats/group/delete', { id });
}

/* ---------- User Avatars / Personas & File Uploads ---------- */

export async function fetchUserAvatars(): Promise<string[]> {
    const data = await apiJson<string[]>('/api/avatars/get', {});
    return Array.isArray(data) ? data : [];
}

export async function uploadUserAvatar(file: File, overwriteName?: string): Promise<{ path: string }> {
    const formData = new FormData();
    formData.append('avatar', file);
    if (overwriteName) {
        formData.append('overwrite_name', overwriteName);
    }
    return apiUpload<{ path: string }>('/api/avatars/upload', formData);
}

export async function deleteUserAvatar(avatar: string): Promise<void> {
    await apiJson<unknown>('/api/avatars/delete', { avatar });
}

export async function uploadUserFile(name: string, base64Data: string): Promise<{ path?: string }> {
    return apiJson<{ path?: string }>('/api/files/upload', { name, data: base64Data });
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

/* ---------- Asset URL & Date Utilities ---------- */

export function getCharacterThumbnailUrl(avatar: string): string {
    if (!avatar || avatar === 'none') return '/img/ai4.png';
    return `/thumbnail?type=avatar&file=${encodeURIComponent(avatar)}`;
}

export function getPersonaThumbnailUrl(avatar: string): string {
    if (!avatar) return '/img/user-default.png';
    return `/thumbnail?type=persona&file=${encodeURIComponent(avatar)}`;
}

export function humanizedDateTime(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}@${pad(date.getHours())}h${pad(date.getMinutes())}m${pad(date.getSeconds())}s`;
}

