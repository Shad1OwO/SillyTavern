'use client';

import { useEffect, useMemo, useState } from 'react';
import {
    BookOpen,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    ChevronUp,
    Copy,
    Download,
    Gauge,
    Plus,
    Search,
    Trash2,
    Upload,
    X,
} from 'lucide-react';
import { useLorebookInspectorStore } from '@/lib/lorebook-inspector';
import { usePromptCacheStore } from '@/lib/prompt-cache-optimizer';
import {
    CHARACTER_FILTER_STATES,
    CHARACTER_FILTER_TYPES,
    migrateCharacterFilter,
    world_info_insertion_strategy,
    world_info_logic,
    world_info_position,
    type CharacterFilterItem,
    type CharacterFilterState,
    type CharacterFilterType,
    type WorldInfoEntry,
} from '@/lib/world-info-engine';
import { useCharacterStore } from '@/stores/useCharacterStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import { useWorldInfoStore } from '@/stores/useWorldInfoStore';
import styles from './WorldInfoDrawer.module.css';

const ENTRIES_PER_PAGE = 25;

const POSITION_OPTIONS = [
    { value: world_info_position.before, label: 'Before Char Defs', badge: '↑Char' },
    { value: world_info_position.after, label: 'After Char Defs', badge: '↓Char' },
    { value: world_info_position.ANTop, label: "Before Author's Note", badge: '↑AN' },
    { value: world_info_position.ANBottom, label: "After Author's Note", badge: '↓AN' },
    { value: world_info_position.atDepth, label: 'At Depth', badge: '@D' },
    { value: world_info_position.EMTop, label: 'Before Example Msgs', badge: '↑EM' },
    { value: world_info_position.EMBottom, label: 'After Example Msgs', badge: '↓EM' },
    { value: world_info_position.outlet, label: 'Outlet', badge: 'Out' },
];

const FILTER_STATE_CYCLE: CharacterFilterState[] = [
    CHARACTER_FILTER_STATES.ONE_OF,
    CHARACTER_FILTER_STATES.REQUIRED,
    CHARACTER_FILTER_STATES.EXCLUDED,
];

function positionBadge(entry: WorldInfoEntry): string {
    if (entry.position === world_info_position.atDepth) {
        return `@D${entry.depth ?? 4}`;
    }
    return POSITION_OPTIONS.find((p) => p.value === entry.position)?.badge ?? '↑Char';
}

export function WorldInfoDrawer() {
    useSettingsStore((s) => s.rawSettings);
    const books = useWorldInfoStore((s) => s.books);
    const bookCache = useWorldInfoStore((s) => s.bookCache);
    const activeBookName = useWorldInfoStore((s) => s.activeBookName);
    const loadingBook = useWorldInfoStore((s) => s.loadingBook);
    const loadBookList = useWorldInfoStore((s) => s.loadBookList);
    const selectActiveBook = useWorldInfoStore((s) => s.selectActiveBook);
    const createBook = useWorldInfoStore((s) => s.createBook);
    const deleteBook = useWorldInfoStore((s) => s.deleteBook);
    const importBooks = useWorldInfoStore((s) => s.importBooks);
    const exportBook = useWorldInfoStore((s) => s.exportBook);
    const addEntry = useWorldInfoStore((s) => s.addEntry);
    const updateEntry = useWorldInfoStore((s) => s.updateEntry);
    const deleteEntry = useWorldInfoStore((s) => s.deleteEntry);
    const duplicateEntry = useWorldInfoStore((s) => s.duplicateEntry);
    const getGlobalSettings = useWorldInfoStore((s) => s.getGlobalSettings);
    const updateGlobalSettings = useWorldInfoStore((s) => s.updateGlobalSettings);
    const toggleGlobalBook = useWorldInfoStore((s) => s.toggleGlobalBook);

    const setInspectorOpen = useLorebookInspectorStore((s) => s.setOpen);
    const setCacheOpen = usePromptCacheStore((s) => s.setDashboardOpen);
    const showInput = useUiStore((s) => s.showInput);
    const showConfirm = useUiStore((s) => s.showConfirm);

    const [entrySearch, setEntrySearch] = useState('');
    const [expandedUid, setExpandedUid] = useState<number | null>(null);
    const [page, setPage] = useState(0);

    useEffect(() => {
        if (books.length === 0) {
            void loadBookList();
        }
    }, [books.length, loadBookList]);

    const wiSettings = getGlobalSettings();
    const activeBook = activeBookName ? bookCache[activeBookName] : null;

    const allEntries = useMemo(() => {
        if (!activeBook?.entries) return [];
        return Object.values(activeBook.entries)
            .filter((e): e is WorldInfoEntry => Boolean(e && typeof e === 'object'))
            .sort((a, b) => (a.displayIndex ?? a.uid) - (b.displayIndex ?? b.uid));
    }, [activeBook]);

    const filteredEntries = useMemo(() => {
        const q = entrySearch.trim().toLowerCase();
        if (!q) return allEntries;
        return allEntries.filter(
            (e) =>
                (e.comment ?? '').toLowerCase().includes(q) ||
                (e.content ?? '').toLowerCase().includes(q) ||
                (Array.isArray(e.key) ? e.key.join(',').toLowerCase().includes(q) : false),
        );
    }, [allEntries, entrySearch]);

    const totalPages = Math.max(1, Math.ceil(filteredEntries.length / ENTRIES_PER_PAGE));
    const safePage = Math.min(page, totalPages - 1);
    const pagedEntries = filteredEntries.slice(
        safePage * ENTRIES_PER_PAGE,
        (safePage + 1) * ENTRIES_PER_PAGE,
    );

    const handleNewBook = async () => {
        const name = await showInput({
            title: 'Create Lorebook',
            message: 'Lorebook name',
            placeholder: 'e.g. Fantasy World',
            okText: 'Create',
        });
        if (name?.trim()) {
            await createBook(name.trim());
        }
    };

    const handleDeleteBook = async () => {
        if (!activeBookName) return;
        const ok = await showConfirm({
            title: 'Delete Lorebook',
            message: `Delete "${activeBookName}"? This action cannot be undone.`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await deleteBook(activeBookName);
            setExpandedUid(null);
        }
    };

    const handleImportClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.json,.lorebook,application/json';
        input.onchange = () => {
            const files = Array.from(input.files ?? []);
            if (files.length > 0) void importBooks(files);
        };
        input.click();
    };

    const handleNewEntry = async () => {
        if (!activeBookName) return;
        const created = await addEntry(activeBookName);
        if (created) {
            setExpandedUid(created.uid);
        }
    };

    return (
        <div className={styles.root}>
            <section className={styles.section}>
                <div className={styles.sectionHeader}>
                    <h3 className={styles.sectionHeading}>Active Global Lorebooks</h3>
                    <div className={styles.actionRow}>
                        <button
                            id="wi_open_inspector"
                            type="button"
                            className={styles.smallBtn}
                            onClick={() => setInspectorOpen(true)}
                            title="Inspect lorebook entries sent in this chat"
                        >
                            <BookOpen size={13} aria-hidden="true" />
                            Inspector
                        </button>
                        <button
                            id="wi_open_cache"
                            type="button"
                            className={styles.smallBtn}
                            onClick={() => setCacheOpen(true)}
                            title="Open Prompt Cache Optimizer"
                        >
                            <Gauge size={13} aria-hidden="true" />
                            Cache
                        </button>
                    </div>
                </div>

                {books.length === 0 ? (
                    <p className={styles.emptyHint}>No lorebooks yet. Create or import one below.</p>
                ) : (
                    <div className={styles.chipList} role="group" aria-label="Global lorebooks">
                        {books.map((book) => {
                            const active = wiSettings.globalSelect.includes(book.file_id);
                            return (
                                <button
                                    key={book.file_id}
                                    type="button"
                                    aria-pressed={active}
                                    className={`${styles.chip} ${active ? styles.chipActive : ''}`}
                                    onClick={() => toggleGlobalBook(book.file_id)}
                                    title={active ? 'Disable global lorebook' : 'Enable global lorebook'}
                                >
                                    {active && <Check size={12} aria-hidden="true" />}
                                    <span>{book.file_id}</span>
                                </button>
                            );
                        })}
                    </div>
                )}

                <details className={styles.details}>
                    <summary className={styles.detailsSummary}>Global Scan Settings</summary>
                    <div className={styles.detailsBody}>
                        <div className={styles.row3}>
                            <label className={styles.field}>
                                <span className={styles.label}>Scan Depth</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={1000}
                                    className={styles.input}
                                    value={wiSettings.depth}
                                    onChange={(e) =>
                                        updateGlobalSettings({ depth: Math.max(0, Number(e.target.value) || 0) })
                                    }
                                />
                            </label>
                            <label className={styles.field}>
                                <span className={styles.label}>Budget %</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    className={styles.input}
                                    value={wiSettings.budget}
                                    onChange={(e) =>
                                        updateGlobalSettings({
                                            budget: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                        })
                                    }
                                />
                            </label>
                            <label className={styles.field}>
                                <span className={styles.label}>Cap (0=off)</span>
                                <input
                                    type="number"
                                    min={0}
                                    className={styles.input}
                                    value={wiSettings.budgetCap}
                                    onChange={(e) =>
                                        updateGlobalSettings({ budgetCap: Math.max(0, Number(e.target.value) || 0) })
                                    }
                                />
                            </label>
                        </div>

                        <div className={styles.row2}>
                            <label className={styles.field}>
                                <span className={styles.label}>Insertion Strategy</span>
                                <select
                                    className={styles.select}
                                    value={wiSettings.characterStrategy}
                                    onChange={(e) =>
                                        updateGlobalSettings({ characterStrategy: Number(e.target.value) })
                                    }
                                >
                                    <option value={world_info_insertion_strategy.character_first}>Character first</option>
                                    <option value={world_info_insertion_strategy.global_first}>Global first</option>
                                    <option value={world_info_insertion_strategy.evenly}>Sorted evenly</option>
                                </select>
                            </label>
                            <label className={styles.field}>
                                <span className={styles.label}>Max Recursion Steps</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={20}
                                    className={styles.input}
                                    value={wiSettings.maxRecursionSteps}
                                    onChange={(e) =>
                                        updateGlobalSettings({
                                            maxRecursionSteps: Math.max(0, Number(e.target.value) || 0),
                                        })
                                    }
                                />
                            </label>
                        </div>

                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={wiSettings.recursive}
                                onChange={(e) => updateGlobalSettings({ recursive: e.target.checked })}
                            />
                            <span>Recursive scanning</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={wiSettings.caseSensitive}
                                onChange={(e) => updateGlobalSettings({ caseSensitive: e.target.checked })}
                            />
                            <span>Case-sensitive</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={wiSettings.matchWholeWords}
                                onChange={(e) => updateGlobalSettings({ matchWholeWords: e.target.checked })}
                            />
                            <span>Match whole words</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={wiSettings.useGroupScoring}
                                onChange={(e) => updateGlobalSettings({ useGroupScoring: e.target.checked })}
                            />
                            <span>Use group scoring</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={wiSettings.includeNames}
                                onChange={(e) => updateGlobalSettings({ includeNames: e.target.checked })}
                            />
                            <span>Include speaker names in scan</span>
                        </label>
                    </div>
                </details>
            </section>

            <section className={styles.section}>
                <div className={styles.sectionHeader}>
                    <h3 className={styles.sectionHeading}>Lorebook Editor</h3>
                    <div className={styles.actionRow}>
                        <button
                            id="wi_new_book"
                            type="button"
                            className={styles.primarySmallBtn}
                            onClick={() => void handleNewBook()}
                        >
                            <Plus size={13} aria-hidden="true" />
                            New
                        </button>
                        <button
                            id="wi_import_book"
                            type="button"
                            className={styles.iconBtn}
                            onClick={handleImportClick}
                            title="Import lorebook (ST, JanitorAI, RisuAI, NovelAI, Agnai)"
                            aria-label="Import lorebook"
                        >
                            <Upload size={14} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={styles.iconBtn}
                            disabled={!activeBookName}
                            onClick={() => activeBookName && void exportBook(activeBookName)}
                            title="Export lorebook JSON"
                            aria-label="Export lorebook"
                        >
                            <Download size={14} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={styles.dangerIconBtn}
                            disabled={!activeBookName}
                            onClick={() => void handleDeleteBook()}
                            title="Delete lorebook"
                            aria-label="Delete lorebook"
                        >
                            <Trash2 size={14} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                <select
                    id="world_editor_select"
                    className={styles.select}
                    value={activeBookName ?? ''}
                    onChange={(e) => {
                        setPage(0);
                        setExpandedUid(null);
                        void selectActiveBook(e.target.value || null);
                    }}
                    aria-label="Select lorebook to edit"
                >
                    <option value="">Select a lorebook to edit...</option>
                    {books.map((book) => (
                        <option key={book.file_id} value={book.file_id}>
                            {book.file_id}
                        </option>
                    ))}
                </select>

                {activeBookName && (
                    <>
                        <div className={styles.sectionHeader}>
                            <div style={{ flex: 1, minWidth: 140, position: 'relative' }}>
                                <input
                                    type="search"
                                    className={styles.input}
                                    placeholder={`Filter ${allEntries.length} entries...`}
                                    value={entrySearch}
                                    onChange={(e) => {
                                        setEntrySearch(e.target.value);
                                        setPage(0);
                                    }}
                                    aria-label="Filter entries"
                                />
                            </div>
                            <button
                                id="wi_add_entry"
                                type="button"
                                className={styles.primarySmallBtn}
                                onClick={() => void handleNewEntry()}
                            >
                                <Plus size={13} aria-hidden="true" />
                                Add Entry
                            </button>
                        </div>

                        {loadingBook ? (
                            <p className={styles.emptyHint}>Loading lorebook entries...</p>
                        ) : pagedEntries.length === 0 ? (
                            <p className={styles.emptyHint}>
                                {allEntries.length === 0
                                    ? 'No entries yet. Click Add Entry to create one.'
                                    : 'No entries match your filter.'}
                            </p>
                        ) : (
                            <div className={styles.entryList}>
                                {pagedEntries.map((entry) => {
                                    const expanded = expandedUid === entry.uid;
                                    return (
                                        <div
                                            key={`${activeBookName}-${entry.uid}`}
                                            className={`${styles.entryCard} ${entry.disable ? styles.entryDisabled : ''}`}
                                        >
                                            <div className={styles.entryHeader}>
                                                <input
                                                    type="checkbox"
                                                    checked={!entry.disable}
                                                    onChange={(e) =>
                                                        void updateEntry(activeBookName, entry.uid, {
                                                            disable: !e.target.checked,
                                                        })
                                                    }
                                                    aria-label={`Enable entry ${entry.comment || entry.uid}`}
                                                />
                                                <button
                                                    type="button"
                                                    className={styles.entryTitleBtn}
                                                    onClick={() => setExpandedUid(expanded ? null : entry.uid)}
                                                >
                                                    <span className={styles.entryTitle}>
                                                        {entry.comment || entry.key?.[0] || `Entry #${entry.uid}`}
                                                    </span>
                                                    <span
                                                        className={`${styles.badge} ${entry.constant ? styles.badgeConstant : ''}`}
                                                    >
                                                        {entry.constant ? 'Const' : 'Key'}
                                                    </span>
                                                    <span className={styles.badge}>{positionBadge(entry)}</span>
                                                    <span className={styles.badge}>#{entry.order}</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    className={styles.iconBtn}
                                                    onClick={() => void duplicateEntry(activeBookName, entry.uid)}
                                                    title="Duplicate entry"
                                                    aria-label="Duplicate entry"
                                                >
                                                    <Copy size={12} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    className={styles.dangerIconBtn}
                                                    onClick={() => void deleteEntry(activeBookName, entry.uid)}
                                                    title="Delete entry"
                                                    aria-label="Delete entry"
                                                >
                                                    <Trash2 size={12} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    className={styles.iconBtn}
                                                    onClick={() => setExpandedUid(expanded ? null : entry.uid)}
                                                    aria-label={expanded ? 'Collapse entry' : 'Expand entry'}
                                                >
                                                    {expanded ? (
                                                        <ChevronUp size={13} aria-hidden="true" />
                                                    ) : (
                                                        <ChevronDown size={13} aria-hidden="true" />
                                                    )}
                                                </button>
                                            </div>

                                            {expanded && (
                                                <WorldInfoEntryEditor
                                                    key={`${activeBookName}-${entry.uid}-editor`}
                                                    bookName={activeBookName}
                                                    entry={entry}
                                                    onUpdate={(patch) => void updateEntry(activeBookName, entry.uid, patch)}
                                                />
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        {totalPages > 1 && (
                            <div className={styles.pagination}>
                                <button
                                    type="button"
                                    className={styles.smallBtn}
                                    disabled={safePage === 0}
                                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                                >
                                    <ChevronLeft size={13} aria-hidden="true" />
                                    Prev
                                </button>
                                <span>
                                    Page {safePage + 1} / {totalPages} ({filteredEntries.length})
                                </span>
                                <button
                                    type="button"
                                    className={styles.smallBtn}
                                    disabled={safePage >= totalPages - 1}
                                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                                >
                                    Next
                                    <ChevronRight size={13} aria-hidden="true" />
                                </button>
                            </div>
                        )}
                    </>
                )}
            </section>
        </div>
    );
}

function WorldInfoEntryEditor({
    entry,
    onUpdate,
}: {
    bookName: string;
    entry: WorldInfoEntry;
    onUpdate: (patch: Partial<WorldInfoEntry>) => void;
}) {
    const characters = useCharacterStore((s) => s.characters);
    const personaAvatars = usePersonaStore((s) => s.avatars);
    const getPersonas = usePersonaStore((s) => s.getPersonas);
    const rawTags = useSettingsStore((s) => s.rawSettings.tags);
    const powerUserPersonas = useSettingsStore((s) => s.powerUser.personas);

    const personas = useMemo(
        () => {
            void personaAvatars;
            void powerUserPersonas;
            return getPersonas();
        },
        [personaAvatars, powerUserPersonas, getPersonas],
    );

    const [keysDraft, setKeysDraft] = useState((entry.key ?? []).join(', '));
    const [secKeysDraft, setSecKeysDraft] = useState((entry.keysecondary ?? []).join(', '));
    const [filterType, setFilterType] = useState<CharacterFilterType>(CHARACTER_FILTER_TYPES.CHARACTER);
    const [filterTarget, setFilterTarget] = useState('');

    const normalizedFilter = useMemo(() => {
        const copy = { ...entry };
        return migrateCharacterFilter(copy);
    }, [entry]);

    const parseCsv = (val: string) =>
        val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

    const addFilterItem = () => {
        if (!filterTarget) return;
        const exists = normalizedFilter.some((f) => f.type === filterType && f.name === filterTarget);
        if (exists) return;
        const next: CharacterFilterItem[] = [
            ...normalizedFilter,
            { type: filterType, name: filterTarget, state: CHARACTER_FILTER_STATES.ONE_OF },
        ];
        onUpdate({ characterFilter: next });
        setFilterTarget('');
    };

    const cycleFilterState = (index: number) => {
        const next = normalizedFilter.map((item, idx) => {
            if (idx !== index) return item;
            const curIdx = FILTER_STATE_CYCLE.indexOf(item.state);
            const nextState = FILTER_STATE_CYCLE[(curIdx + 1) % FILTER_STATE_CYCLE.length];
            return { ...item, state: nextState };
        });
        onUpdate({ characterFilter: next });
    };

    const removeFilterItem = (index: number) => {
        onUpdate({ characterFilter: normalizedFilter.filter((_, idx) => idx !== index) });
    };

    const filterTargetOptions = useMemo(() => {
        if (filterType === CHARACTER_FILTER_TYPES.CHARACTER) {
            return characters.map((c) => ({
                value: c.avatar.replace(/\.[^.]+$/, ''),
                label: c.name,
            }));
        }
        if (filterType === CHARACTER_FILTER_TYPES.TAG) {
            return (rawTags ?? []).map((t) => ({ value: t.id, label: t.name }));
        }
        return personas.map((p) => ({ value: p.avatar, label: p.name }));
    }, [filterType, characters, rawTags, personas]);

    return (
        <div className={styles.entryEditor}>
            <div className={styles.row2}>
                <label className={styles.field}>
                    <span className={styles.label}>Title / Memo</span>
                    <input
                        type="text"
                        className={styles.input}
                        placeholder="Entry title"
                        value={entry.comment ?? ''}
                        onChange={(e) => onUpdate({ comment: e.target.value })}
                    />
                </label>
                <label className={styles.field}>
                    <span className={styles.label}>Activation</span>
                    <select
                        className={styles.select}
                        value={entry.constant ? 'constant' : 'keyword'}
                        onChange={(e) => onUpdate({ constant: e.target.value === 'constant' })}
                    >
                        <option value="keyword">Keyword</option>
                        <option value="constant">Constant</option>
                    </select>
                </label>
            </div>

            {!entry.constant && (
                <>
                    <label className={styles.field}>
                        <span className={styles.label}>Primary Keys (comma-separated, supports /regex/i)</span>
                        <input
                            type="text"
                            className={styles.input}
                            placeholder="dragon, fire, /wyrm/i"
                            value={keysDraft}
                            onChange={(e) => setKeysDraft(e.target.value)}
                            onBlur={() => onUpdate({ key: parseCsv(keysDraft) })}
                        />
                    </label>
                    <div className={styles.row2}>
                        <label className={styles.field}>
                            <span className={styles.label}>Secondary Keys</span>
                            <input
                                type="text"
                                className={styles.input}
                                placeholder="Optional filter keys"
                                value={secKeysDraft}
                                onChange={(e) => setSecKeysDraft(e.target.value)}
                                onBlur={() => onUpdate({ keysecondary: parseCsv(secKeysDraft) })}
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Logic</span>
                            <select
                                className={styles.select}
                                value={entry.selectiveLogic ?? world_info_logic.AND_ANY}
                                onChange={(e) => onUpdate({ selectiveLogic: Number(e.target.value) })}
                            >
                                <option value={world_info_logic.AND_ANY}>AND ANY</option>
                                <option value={world_info_logic.AND_ALL}>AND ALL</option>
                                <option value={world_info_logic.NOT_ANY}>NOT ANY</option>
                                <option value={world_info_logic.NOT_ALL}>NOT ALL</option>
                            </select>
                        </label>
                    </div>
                </>
            )}

            <label className={styles.field}>
                <span className={styles.label}>Content</span>
                <textarea
                    className={styles.textarea}
                    rows={4}
                    placeholder="Prompt text injected when this entry activates"
                    value={entry.content ?? ''}
                    onChange={(e) => onUpdate({ content: e.target.value })}
                />
            </label>

            <div className={styles.row3}>
                <label className={styles.field}>
                    <span className={styles.label}>Position</span>
                    <select
                        className={styles.select}
                        value={entry.position ?? 0}
                        onChange={(e) => onUpdate({ position: Number(e.target.value) })}
                    >
                        {POSITION_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </select>
                </label>
                <label className={styles.field}>
                    <span className={styles.label}>Order</span>
                    <input
                        type="number"
                        className={styles.input}
                        value={entry.order ?? 100}
                        onChange={(e) => onUpdate({ order: Number(e.target.value) || 0 })}
                    />
                </label>
                <label className={styles.field}>
                    <span className={styles.label}>Trigger %</span>
                    <input
                        type="number"
                        min={0}
                        max={100}
                        className={styles.input}
                        value={entry.probability ?? 100}
                        onChange={(e) =>
                            onUpdate({ probability: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })
                        }
                    />
                </label>
            </div>

            {entry.position === world_info_position.atDepth && (
                <div className={styles.row2}>
                    <label className={styles.field}>
                        <span className={styles.label}>Depth</span>
                        <input
                            type="number"
                            min={0}
                            className={styles.input}
                            value={entry.depth ?? 4}
                            onChange={(e) => onUpdate({ depth: Math.max(0, Number(e.target.value) || 0) })}
                        />
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>Role</span>
                        <select
                            className={styles.select}
                            value={entry.role ?? 0}
                            onChange={(e) => onUpdate({ role: Number(e.target.value) })}
                        >
                            <option value={0}>System</option>
                            <option value={1}>User</option>
                            <option value={2}>Assistant</option>
                        </select>
                    </label>
                </div>
            )}

            {entry.position === world_info_position.outlet && (
                <label className={styles.field}>
                    <span className={styles.label}>Outlet Name (use with {'{{outlet::name}}'})</span>
                    <input
                        type="text"
                        className={styles.input}
                        value={entry.outletName ?? ''}
                        onChange={(e) => onUpdate({ outletName: e.target.value })}
                    />
                </label>
            )}

            <details className={styles.details}>
                <summary className={styles.detailsSummary}>Inclusion Group, Timers &amp; Filters</summary>
                <div className={styles.detailsBody}>
                    <div className={styles.row2}>
                        <label className={styles.field}>
                            <span className={styles.label}>Inclusion Group</span>
                            <input
                                type="text"
                                className={styles.input}
                                placeholder="group1, group2"
                                value={entry.group ?? ''}
                                onChange={(e) => onUpdate({ group: e.target.value })}
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Group Weight</span>
                            <input
                                type="number"
                                min={0}
                                className={styles.input}
                                value={entry.groupWeight ?? 100}
                                onChange={(e) => onUpdate({ groupWeight: Math.max(0, Number(e.target.value) || 0) })}
                            />
                        </label>
                    </div>

                    <label className={styles.checkboxRow}>
                        <input
                            type="checkbox"
                            checked={Boolean(entry.groupOverride)}
                            onChange={(e) => onUpdate({ groupOverride: e.target.checked })}
                        />
                        <span>Prioritize inclusion</span>
                    </label>
                    <label className={styles.checkboxRow}>
                        <input
                            type="checkbox"
                            checked={Boolean(entry.useInsertionOrder)}
                            onChange={(e) => onUpdate({ useInsertionOrder: e.target.checked })}
                        />
                        <span>Use insertion order for group winner</span>
                    </label>

                    <div className={styles.row3}>
                        <label className={styles.field}>
                            <span className={styles.label}>Sticky</span>
                            <input
                                type="number"
                                min={0}
                                className={styles.input}
                                value={entry.sticky ?? ''}
                                placeholder="0"
                                onChange={(e) =>
                                    onUpdate({ sticky: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })
                                }
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Cooldown</span>
                            <input
                                type="number"
                                min={0}
                                className={styles.input}
                                value={entry.cooldown ?? ''}
                                placeholder="0"
                                onChange={(e) =>
                                    onUpdate({
                                        cooldown: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                                    })
                                }
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Delay</span>
                            <input
                                type="number"
                                min={0}
                                className={styles.input}
                                value={entry.delay ?? ''}
                                placeholder="0"
                                onChange={(e) =>
                                    onUpdate({ delay: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })
                                }
                            />
                        </label>
                    </div>

                    <label className={styles.checkboxRow}>
                        <input
                            type="checkbox"
                            checked={Boolean(entry.ignoreBudget)}
                            onChange={(e) => onUpdate({ ignoreBudget: e.target.checked })}
                        />
                        <span>Ignore token budget</span>
                    </label>
                    <label className={styles.checkboxRow}>
                        <input
                            type="checkbox"
                            checked={Boolean(entry.excludeRecursion)}
                            onChange={(e) => onUpdate({ excludeRecursion: e.target.checked })}
                        />
                        <span>Non-recursable (cannot activate via recursion)</span>
                    </label>
                    <label className={styles.checkboxRow}>
                        <input
                            type="checkbox"
                            checked={Boolean(entry.preventRecursion)}
                            onChange={(e) => onUpdate({ preventRecursion: e.target.checked })}
                        />
                        <span>Prevent further recursion</span>
                    </label>

                    <div className={styles.field}>
                        <span className={styles.label}>Character / Tag / Persona Filter</span>
                        <div className={styles.row2}>
                            <select
                                className={styles.select}
                                value={filterType}
                                onChange={(e) => {
                                    setFilterType(e.target.value as CharacterFilterType);
                                    setFilterTarget('');
                                }}
                                aria-label="Filter item type"
                            >
                                <option value={CHARACTER_FILTER_TYPES.CHARACTER}>Character</option>
                                <option value={CHARACTER_FILTER_TYPES.TAG}>Tag</option>
                                <option value={CHARACTER_FILTER_TYPES.PERSONA}>Persona</option>
                            </select>
                            <select
                                className={styles.select}
                                value={filterTarget}
                                onChange={(e) => setFilterTarget(e.target.value)}
                                aria-label="Filter target"
                            >
                                <option value="">Select...</option>
                                {filterTargetOptions.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <button
                            type="button"
                            className={styles.smallBtn}
                            disabled={!filterTarget}
                            onClick={addFilterItem}
                        >
                            <Search size={12} aria-hidden="true" />
                            Add Filter Rule
                        </button>

                        {normalizedFilter.length > 0 && (
                            <div className={styles.filterChipRow}>
                                {normalizedFilter.map((item, idx) => (
                                    <span key={`${item.type}-${item.name}-${idx}`} className={styles.filterChip}>
                                        <span>
                                            {item.type}: {item.name}
                                        </span>
                                        <button
                                            type="button"
                                            className={styles.filterStateBtn}
                                            onClick={() => cycleFilterState(idx)}
                                            title="Cycle state (oneOf / required / excluded)"
                                        >
                                            [{item.state}]
                                        </button>
                                        <button
                                            type="button"
                                            className={styles.filterRemoveBtn}
                                            onClick={() => removeFilterItem(idx)}
                                            aria-label={`Remove ${item.name}`}
                                        >
                                            <X size={11} aria-hidden="true" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </details>
        </div>
    );
}
