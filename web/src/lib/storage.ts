/**
 * AccountStorage port (public/scripts/util/AccountStorage.js) and debounce helpers.
 * Persists small UI preferences inside `settings.account_storage` rather than browser localStorage.
 */

const MIGRATED_MARKER = '__migrated';
const MIGRATABLE_KEYS = [
    /^AlertRegex_/,
    /^AlertWI_/,
    /^Assets_SkipConfirm_/,
    /^Characters_PerPage$/,
    /^DataBank_sortField$/,
    /^DataBank_sortOrder$/,
    /^extension_update_nag$/,
    /^extensions_sortByName$/,
    /^FeatherlessModels_PerPage$/,
    /^GroupMembers_PerPage$/,
    /^GroupCandidates_PerPage$/,
    /^LNavLockOn$/,
    /^LNavOpened$/,
    /^mediaWarningShown:/,
    /^NavLockOn$/,
    /^NavOpened$/,
    /^Personas_PerPage$/,
    /^Personas_GridView$/,
    /^Proxy_SkipConfirm_/,
    /^qr--executeShortcut$/,
    /^qr--syntax$/,
    /^qr--tabSize$/,
    /^qr--wrap$/,
    /^RegenerateWithCtrlEnter$/,
    /^SelectedNavTab$/,
    /^sendAsNamelessWarningShown$/,
    /^StoryStringValidationCache$/,
    /^WINavOpened$/,
    /^WI_PerPage$/,
    /^world_info_sort_order$/,
];

export type SaveCallback = () => void;

export class AccountStorage {
    private state: Record<string, string> = {};
    private ready = false;
    private onMutate: SaveCallback | null = null;

    setSaveCallback(cb: SaveCallback): void {
        this.onMutate = cb;
    }

    private migrateLocalStorage(): void {
        if (typeof window === 'undefined' || !window.localStorage) return;
        const keys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i++) {
            const key = window.localStorage.key(i);
            if (key) keys.push(key);
        }
        for (const key of keys) {
            if (MIGRATABLE_KEYS.some((pattern) => pattern.test(key))) {
                const val = window.localStorage.getItem(key);
                if (val !== null) {
                    this.state[key] = val;
                    window.localStorage.removeItem(key);
                }
            }
        }
    }

    init(initialState?: Record<string, string> | null): void {
        if (initialState && typeof initialState === 'object') {
            this.state = { ...this.state, ...initialState };
        }

        if (!Object.hasOwn(this.state, MIGRATED_MARKER)) {
            this.migrateLocalStorage();
            this.state[MIGRATED_MARKER] = '1';
            this.onMutate?.();
        }

        this.ready = true;
    }

    getItem(key: string): string | null {
        if (!this.ready) {
            console.warn(`AccountStorage not ready (trying to read from ${key})`);
        }
        return Object.hasOwn(this.state, key) ? String(this.state[key]) : null;
    }

    setItem(key: string, value: string): void {
        if (!this.ready) {
            console.warn(`AccountStorage not ready (trying to write to ${key})`);
        }
        const normalized = String(value);
        if (Object.hasOwn(this.state, key) && this.state[key] === normalized) {
            return;
        }
        this.state[key] = normalized;
        this.onMutate?.();
    }

    removeItem(key: string): void {
        if (!this.ready) {
            console.warn(`AccountStorage not ready (trying to remove ${key})`);
        }
        if (!Object.hasOwn(this.state, key)) {
            return;
        }
        delete this.state[key];
        this.onMutate?.();
    }

    getState(): Record<string, string> {
        return structuredClone(this.state);
    }
}

export const accountStorage = new AccountStorage();

export function debounce<T extends (...args: never[]) => void>(
    fn: T,
    waitMs: number,
): T & { cancel: () => void; flush: () => void } {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingArgs: Parameters<T> | null = null;

    const debounced = ((...args: Parameters<T>) => {
        pendingArgs = args;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            const callArgs = pendingArgs;
            pendingArgs = null;
            if (callArgs) fn(...callArgs);
        }, waitMs);
    }) as T & { cancel: () => void; flush: () => void };

    debounced.cancel = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        pendingArgs = null;
    };

    debounced.flush = () => {
        if (timer) {
            clearTimeout(timer);
            timer = null;
            const callArgs = pendingArgs;
            pendingArgs = null;
            if (callArgs) fn(...callArgs);
        }
    };

    return debounced;
}
