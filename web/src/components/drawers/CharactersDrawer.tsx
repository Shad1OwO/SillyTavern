'use client';

import { useMemo, useState, type FormEvent } from 'react';
import {
    ArrowLeft,
    Copy,
    Download,
    Grid2X2,
    List,
    MessageSquare,
    Pencil,
    Plus,
    Search,
    Star,
    Tag,
    Trash2,
    Upload,
    UserPlus,
    Users,
    X,
} from 'lucide-react';
import type { CharacterSummary, GroupChat } from '@/types/sillytavern';
import { getCharacterThumbnailUrl } from '@/lib/api';
import {
    characterToFormFields,
    createEmptyCharacterFields,
    useCharacterStore,
    type CharacterFormFields,
} from '@/stores/useCharacterStore';
import { useChatStore } from '@/stores/useChatStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './CharactersDrawer.module.css';

export function CharactersDrawer() {
    const characters = useCharacterStore((s) => s.characters);
    const groups = useCharacterStore((s) => s.groups);
    const searchQuery = useCharacterStore((s) => s.searchQuery);
    const selectedTagIds = useCharacterStore((s) => s.selectedTagIds);
    const favoritesOnly = useCharacterStore((s) => s.favoritesOnly);
    const viewMode = useCharacterStore((s) => s.viewMode);
    const sortBy = useCharacterStore((s) => s.sortBy);
    const editingCharacterAvatar = useCharacterStore((s) => s.editingCharacterAvatar);
    const creatingCharacter = useCharacterStore((s) => s.creatingCharacter);
    const editingGroupId = useCharacterStore((s) => s.editingGroupId);
    const creatingGroup = useCharacterStore((s) => s.creatingGroup);

    const setSearchQuery = useCharacterStore((s) => s.setSearchQuery);
    const toggleTagFilter = useCharacterStore((s) => s.toggleTagFilter);
    const clearFilters = useCharacterStore((s) => s.clearFilters);
    const setFavoritesOnly = useCharacterStore((s) => s.setFavoritesOnly);
    const setViewMode = useCharacterStore((s) => s.setViewMode);
    const setSortBy = useCharacterStore((s) => s.setSortBy);
    const openCharacterEditor = useCharacterStore((s) => s.openCharacterEditor);
    const startCreateCharacter = useCharacterStore((s) => s.startCreateCharacter);
    const openGroupEditor = useCharacterStore((s) => s.openGroupEditor);
    const startCreateGroup = useCharacterStore((s) => s.startCreateGroup);
    const createTag = useCharacterStore((s) => s.createTag);
    const deleteTag = useCharacterStore((s) => s.deleteTag);
    const toggleFavorite = useCharacterStore((s) => s.toggleFavorite);
    const importDroppedFiles = useCharacterStore((s) => s.importDroppedFiles);

    const openCharacterChat = useChatStore((s) => s.openCharacterChat);
    const openGroupChat = useChatStore((s) => s.openGroupChat);
    const activeCharAvatar = useChatStore((s) => s.characterAvatar);
    const activeGroupId = useChatStore((s) => s.groupId);

    const rawTags = useSettingsStore((s) => s.rawSettings.tags);
    const rawTagMap = useSettingsStore((s) => s.rawSettings.tag_map);
    const tags = useMemo(() => rawTags ?? [], [rawTags]);
    const tagMap = useMemo(() => rawTagMap ?? {}, [rawTagMap]);
    const showInput = useUiStore((s) => s.showInput);

    const filteredCharacters = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const filtered = characters.filter((char) => {
            if (favoritesOnly && !(char.fav === true || char.fav === 'true')) {
                return false;
            }
            if (q) {
                const haystack = `${char.name} ${char.description ?? ''} ${(char.tags ?? []).join(' ')}`.toLowerCase();
                if (!haystack.includes(q)) return false;
            }
            if (selectedTagIds.length > 0) {
                const entityTags = tagMap[char.avatar] ?? [];
                if (!selectedTagIds.every((id) => entityTags.includes(id))) {
                    return false;
                }
            }
            return true;
        });

        return [...filtered].sort((a, b) => {
            if (sortBy === 'date_added') return (b.date_added ?? 0) - (a.date_added ?? 0);
            if (sortBy === 'date_last_chat') return (b.date_last_chat ?? 0) - (a.date_last_chat ?? 0);
            return a.name.localeCompare(b.name);
        });
    }, [characters, favoritesOnly, searchQuery, selectedTagIds, sortBy, tagMap]);

    const filteredGroups = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return groups.filter((group) => {
            if (favoritesOnly && !group.fav) return false;
            if (q && !group.name.toLowerCase().includes(q)) return false;
            if (selectedTagIds.length > 0) {
                const entityTags = tagMap[group.id] ?? [];
                if (!selectedTagIds.every((id) => entityTags.includes(id))) return false;
            }
            return true;
        });
    }, [favoritesOnly, groups, searchQuery, selectedTagIds, tagMap]);

    const handleImport = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.png,.json,.yaml,.yml,.charx,.byaf,.lorebook';
        input.onchange = () => {
            if (input.files && input.files.length > 0) {
                void importDroppedFiles(Array.from(input.files), { allowLorebooks: true });
            }
        };
        input.click();
    };

    const handleAddTag = async () => {
        const name = await showInput({
            title: 'Create Tag',
            message: 'Enter a name for the new tag.',
            placeholder: 'e.g. Sci-Fi, Fantasy, Assistant',
            okText: 'Create',
        });
        if (name?.trim()) {
            createTag(name.trim());
        }
    };

    if (creatingCharacter) {
        return (
            <CharacterEditor
                character={null}
                onBack={() => openCharacterEditor(null)}
            />
        );
    }

    if (editingCharacterAvatar) {
        const target = characters.find((c) => c.avatar === editingCharacterAvatar) ?? null;
        if (target) {
            return (
                <CharacterEditor
                    key={`${target.avatar}-${target.shallow ? 'shallow' : 'full'}`}
                    character={target}
                    onBack={() => openCharacterEditor(null)}
                />
            );
        }
    }

    if (creatingGroup) {
        return <GroupEditor group={null} onBack={() => openGroupEditor(null)} />;
    }

    if (editingGroupId) {
        const targetGroup = groups.find((g) => g.id === editingGroupId) ?? null;
        if (targetGroup) {
            return (
                <GroupEditor
                    key={targetGroup.id}
                    group={targetGroup}
                    onBack={() => openGroupEditor(null)}
                />
            );
        }
    }

    return (
        <div className={styles.root}>
            <div className={styles.topActions}>
                <button type="button" className={styles.primaryBtn} onClick={startCreateCharacter}>
                    <UserPlus size={14} aria-hidden="true" />
                    New Character
                </button>
                <button type="button" className={styles.secondaryBtn} onClick={startCreateGroup}>
                    <Users size={14} aria-hidden="true" />
                    New Group
                </button>
                <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={handleImport}
                    title="Import character cards or lorebooks"
                    aria-label="Import character cards or lorebooks"
                >
                    <Upload size={15} aria-hidden="true" />
                </button>
            </div>

            <div className={styles.searchRow}>
                <div className={styles.searchWrap}>
                    <Search size={14} aria-hidden="true" />
                    <input
                        type="search"
                        className={styles.searchInput}
                        placeholder="Filter characters & groups..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                    />
                </div>
                <button
                    type="button"
                    className={`${styles.iconBtn} ${favoritesOnly ? styles.iconBtnActive : ''}`}
                    onClick={() => setFavoritesOnly(!favoritesOnly)}
                    title="Favorites only"
                    aria-pressed={favoritesOnly}
                >
                    <Star size={14} aria-hidden="true" />
                </button>
                <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={() => setViewMode(viewMode === 'list' ? 'grid' : 'list')}
                    title={viewMode === 'list' ? 'Switch to grid view' : 'Switch to list view'}
                >
                    {viewMode === 'list' ? <Grid2X2 size={14} aria-hidden="true" /> : <List size={14} aria-hidden="true" />}
                </button>
            </div>

            <div className={styles.filterMeta}>
                <select
                    className={styles.sortSelect}
                    aria-label="Sort characters"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as 'name' | 'date_added' | 'date_last_chat')}
                >
                    <option value="name">Sort: Name (A–Z)</option>
                    <option value="date_last_chat">Sort: Last Chat</option>
                    <option value="date_added">Sort: Recently Added</option>
                </select>
                <button type="button" className={styles.tagAddBtn} onClick={() => void handleAddTag()}>
                    <Tag size={12} aria-hidden="true" />
                    + Tag
                </button>
            </div>

            {tags.length > 0 && (
                <div className={styles.tagBar} aria-label="Tag filters">
                    {tags.map((tag) => {
                        const active = selectedTagIds.includes(tag.id);
                        return (
                            <span key={tag.id} className={`${styles.tagChip} ${active ? styles.tagChipActive : ''}`}>
                                <button
                                    type="button"
                                    className={styles.tagChipBtn}
                                    onClick={() => toggleTagFilter(tag.id)}
                                >
                                    {tag.name}
                                </button>
                                <button
                                    type="button"
                                    className={styles.tagRemoveBtn}
                                    onClick={() => deleteTag(tag.id)}
                                    aria-label={`Delete tag ${tag.name}`}
                                >
                                    <X size={10} aria-hidden="true" />
                                </button>
                            </span>
                        );
                    })}
                    {(selectedTagIds.length > 0 || searchQuery || favoritesOnly) && (
                        <button type="button" className={styles.clearBtn} onClick={clearFilters}>
                            Reset
                        </button>
                    )}
                </div>
            )}

            {filteredGroups.length > 0 && (
                <div className={styles.groupSection}>
                    <h3 className={styles.subHeading}>Groups ({filteredGroups.length})</h3>
                    <div className={styles.list}>
                        {filteredGroups.map((group) => (
                            <div
                                key={group.id}
                                className={`${styles.entityRow} ${activeGroupId === group.id ? styles.entityRowActive : ''}`}
                            >
                                <button
                                    type="button"
                                    className={styles.entityMain}
                                    onClick={() => void openGroupChat(group.id)}
                                >
                                    <span className={styles.groupIcon}>
                                        <Users size={16} aria-hidden="true" />
                                    </span>
                                    <span className={styles.entityText}>
                                        <span className={styles.entityName}>{group.name}</span>
                                        <span className={styles.entityMeta}>
                                            {group.members?.length ?? 0} member(s)
                                        </span>
                                    </span>
                                </button>
                                <button
                                    type="button"
                                    className={styles.rowActionBtn}
                                    onClick={() => openGroupEditor(group.id)}
                                    title="Edit group"
                                    aria-label={`Edit group ${group.name}`}
                                >
                                    <Pencil size={14} aria-hidden="true" />
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <div className={styles.charSection}>
                <h3 className={styles.subHeading}>Characters ({filteredCharacters.length})</h3>
                {filteredCharacters.length === 0 ? (
                    <p className={styles.emptyText}>No characters match your current filter.</p>
                ) : (
                    <div className={viewMode === 'grid' ? styles.grid : styles.list}>
                        {filteredCharacters.map((char) => {
                            const isFav = char.fav === true || char.fav === 'true';
                            const isActive = activeCharAvatar === char.avatar;
                            return (
                                <div
                                    key={char.avatar}
                                    className={`${viewMode === 'grid' ? styles.gridCard : styles.entityRow} ${isActive ? styles.entityRowActive : ''}`}
                                >
                                    <button
                                        type="button"
                                        className={viewMode === 'grid' ? styles.gridMain : styles.entityMain}
                                        onClick={() => void openCharacterChat(char.avatar)}
                                    >
                                        <span className={viewMode === 'grid' ? styles.gridAvatar : styles.avatar}>
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img
                                                src={getCharacterThumbnailUrl(char.avatar)}
                                                alt=""
                                                className={styles.avatarImg}
                                            />
                                        </span>
                                        <span className={styles.entityText}>
                                            <span className={styles.entityName}>{char.name}</span>
                                            {viewMode === 'list' && char.data?.creator && (
                                                <span className={styles.entityMeta}>by {char.data.creator}</span>
                                            )}
                                        </span>
                                    </button>
                                    <div className={styles.rowActions}>
                                        <button
                                            type="button"
                                            className={`${styles.rowActionBtn} ${isFav ? styles.starActive : ''}`}
                                            onClick={() => void toggleFavorite(char.avatar)}
                                            title={isFav ? 'Remove favorite' : 'Favorite character'}
                                            aria-label={isFav ? `Unfavorite ${char.name}` : `Favorite ${char.name}`}
                                        >
                                            <Star size={14} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className={styles.rowActionBtn}
                                            onClick={() => openCharacterEditor(char.avatar)}
                                            title="Edit character"
                                            aria-label={`Edit ${char.name}`}
                                        >
                                            <Pencil size={14} aria-hidden="true" />
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}

function CharacterEditor({
    character,
    onBack,
}: {
    character: CharacterSummary | null;
    onBack: () => void;
}) {
    const createCharacter = useCharacterStore((s) => s.createCharacter);
    const saveCharacter = useCharacterStore((s) => s.saveCharacter);
    const deleteCharacter = useCharacterStore((s) => s.deleteCharacter);
    const duplicateCharacter = useCharacterStore((s) => s.duplicateCharacter);
    const exportCharacter = useCharacterStore((s) => s.exportCharacter);
    const toggleEntityTag = useCharacterStore((s) => s.toggleEntityTag);

    const openCharacterChat = useChatStore((s) => s.openCharacterChat);
    const worldNames = useSettingsStore((s) => s.worldNames);
    const rawTags = useSettingsStore((s) => s.rawSettings.tags);
    const rawTagMap = useSettingsStore((s) => s.rawSettings.tag_map);
    const tags = rawTags ?? [];
    const tagMap = rawTagMap ?? {};
    const showConfirm = useUiStore((s) => s.showConfirm);

    const [fields, setFields] = useState<CharacterFormFields>(() =>
        character ? characterToFormFields(character) : createEmptyCharacterFields(),
    );
    const [avatarFile, setAvatarFile] = useState<File | null>(null);
    const [saving, setSaving] = useState(false);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            if (character) {
                await saveCharacter(character, fields, avatarFile);
            } else {
                const avatarName = await createCharacter(fields, avatarFile);
                if (avatarName) {
                    await openCharacterChat(avatarName);
                }
            }
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!character) return;
        const ok = await showConfirm({
            title: 'Delete character',
            message: `Delete "${character.name}"? Chat history files will be kept unless removed separately.`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await deleteCharacter(character.avatar, false);
            onBack();
        }
    };

    const assignedTagIds = character ? (tagMap[character.avatar] ?? []) : [];

    return (
        <form className={styles.editorForm} onSubmit={(e) => void handleSubmit(e)}>
            <div className={styles.editorTopBar}>
                <button type="button" className={styles.backBtn} onClick={onBack}>
                    <ArrowLeft size={15} aria-hidden="true" />
                    Back
                </button>
                <div className={styles.editorTopActions}>
                    {character && (
                        <>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => void openCharacterChat(character.avatar)}
                                title="Open chat"
                            >
                                <MessageSquare size={15} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => void duplicateCharacter(character.avatar)}
                                title="Duplicate character"
                            >
                                <Copy size={15} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className={styles.iconBtn}
                                onClick={() => void exportCharacter(character.avatar, 'png')}
                                title="Export PNG card"
                            >
                                <Download size={15} aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className={styles.dangerBtn}
                                onClick={() => void handleDelete()}
                                title="Delete character"
                            >
                                <Trash2 size={15} aria-hidden="true" />
                            </button>
                        </>
                    )}
                </div>
            </div>

            <div className={styles.avatarHeader}>
                {character && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                        src={getCharacterThumbnailUrl(character.avatar)}
                        alt=""
                        className={styles.editorAvatarPreview}
                    />
                )}
                <div className={styles.avatarFields}>
                    <label className={styles.field}>
                        <span className={styles.label}>Character Name</span>
                        <input
                            type="text"
                            className={styles.input}
                            value={fields.name}
                            onChange={(e) => setFields({ ...fields, name: e.target.value })}
                            placeholder="Character name"
                            required
                        />
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>Avatar Image</span>
                        <input
                            type="file"
                            accept="image/*"
                            className={styles.fileInput}
                            onChange={(e) => setAvatarFile(e.target.files?.[0] ?? null)}
                        />
                    </label>
                </div>
            </div>

            <label className={styles.field}>
                <span className={styles.label}>Description</span>
                <textarea
                    className={styles.textarea}
                    rows={4}
                    value={fields.description}
                    onChange={(e) => setFields({ ...fields, description: e.target.value })}
                />
            </label>

            <label className={styles.field}>
                <span className={styles.label}>First Message</span>
                <textarea
                    className={styles.textarea}
                    rows={4}
                    value={fields.first_mes}
                    onChange={(e) => setFields({ ...fields, first_mes: e.target.value })}
                    placeholder="Opening greeting ({{user}} and {{char}} supported)"
                />
            </label>

            <div className={styles.altGreetings}>
                <div className={styles.altHeader}>
                    <span className={styles.label}>
                        Alternate Greetings ({fields.alternate_greetings.length})
                    </span>
                    <button
                        type="button"
                        className={styles.tagAddBtn}
                        onClick={() =>
                            setFields({
                                ...fields,
                                alternate_greetings: [...fields.alternate_greetings, ''],
                            })
                        }
                    >
                        <Plus size={12} aria-hidden="true" />
                        Add Greeting
                    </button>
                </div>
                {fields.alternate_greetings.map((greeting, idx) => (
                    <div key={idx} className={styles.altItem}>
                        <textarea
                            className={styles.textarea}
                            rows={2}
                            value={greeting}
                            placeholder={`Alternate greeting #${idx + 1}`}
                            onChange={(e) => {
                                const next = [...fields.alternate_greetings];
                                next[idx] = e.target.value;
                                setFields({ ...fields, alternate_greetings: next });
                            }}
                        />
                        <button
                            type="button"
                            className={styles.dangerBtn}
                            onClick={() =>
                                setFields({
                                    ...fields,
                                    alternate_greetings: fields.alternate_greetings.filter((_, i) => i !== idx),
                                })
                            }
                            aria-label={`Remove alternate greeting ${idx + 1}`}
                        >
                            <X size={13} aria-hidden="true" />
                        </button>
                    </div>
                ))}
            </div>

            <label className={styles.field}>
                <span className={styles.label}>Personality Summary</span>
                <textarea
                    className={styles.textarea}
                    rows={2}
                    value={fields.personality}
                    onChange={(e) => setFields({ ...fields, personality: e.target.value })}
                />
            </label>

            <label className={styles.field}>
                <span className={styles.label}>Scenario</span>
                <textarea
                    className={styles.textarea}
                    rows={2}
                    value={fields.scenario}
                    onChange={(e) => setFields({ ...fields, scenario: e.target.value })}
                />
            </label>

            <label className={styles.field}>
                <span className={styles.label}>Example Dialogue</span>
                <textarea
                    className={styles.textarea}
                    rows={3}
                    value={fields.mes_example}
                    onChange={(e) => setFields({ ...fields, mes_example: e.target.value })}
                />
            </label>

            <details className={styles.advancedDetails}>
                <summary className={styles.advancedSummary}>Advanced Definitions (V2)</summary>
                <div className={styles.advancedBody}>
                    <label className={styles.field}>
                        <span className={styles.label}>Character Lorebook (Primary World)</span>
                        <select
                            className={styles.select}
                            value={fields.world}
                            onChange={(e) => setFields({ ...fields, world: e.target.value })}
                        >
                            <option value="">None</option>
                            {worldNames.map((w) => (
                                <option key={w} value={w}>
                                    {w}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>System Prompt Override</span>
                        <textarea
                            className={styles.textarea}
                            rows={2}
                            value={fields.system_prompt}
                            onChange={(e) => setFields({ ...fields, system_prompt: e.target.value })}
                        />
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>Post-History Instructions</span>
                        <textarea
                            className={styles.textarea}
                            rows={2}
                            value={fields.post_history_instructions}
                            onChange={(e) =>
                                setFields({ ...fields, post_history_instructions: e.target.value })
                            }
                        />
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>Creator&apos;s Notes</span>
                        <textarea
                            className={styles.textarea}
                            rows={2}
                            value={fields.creator_notes}
                            onChange={(e) => setFields({ ...fields, creator_notes: e.target.value })}
                        />
                    </label>
                    <div className={styles.row2}>
                        <label className={styles.field}>
                            <span className={styles.label}>Creator</span>
                            <input
                                type="text"
                                className={styles.input}
                                value={fields.creator}
                                onChange={(e) => setFields({ ...fields, creator: e.target.value })}
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Version</span>
                            <input
                                type="text"
                                className={styles.input}
                                value={fields.character_version}
                                onChange={(e) =>
                                    setFields({ ...fields, character_version: e.target.value })
                                }
                            />
                        </label>
                    </div>
                    <label className={styles.field}>
                        <span className={styles.label}>Character Note (Depth Prompt)</span>
                        <textarea
                            className={styles.textarea}
                            rows={2}
                            value={fields.depth_prompt_prompt}
                            onChange={(e) =>
                                setFields({ ...fields, depth_prompt_prompt: e.target.value })
                            }
                        />
                    </label>
                    <div className={styles.row2}>
                        <label className={styles.field}>
                            <span className={styles.label}>Note Depth</span>
                            <input
                                type="number"
                                min={0}
                                max={999}
                                className={styles.input}
                                value={fields.depth_prompt_depth}
                                onChange={(e) =>
                                    setFields({ ...fields, depth_prompt_depth: Number(e.target.value) })
                                }
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Note Role</span>
                            <select
                                className={styles.select}
                                value={fields.depth_prompt_role}
                                onChange={(e) =>
                                    setFields({ ...fields, depth_prompt_role: e.target.value })
                                }
                            >
                                <option value="system">System</option>
                                <option value="user">User</option>
                                <option value="assistant">Assistant</option>
                            </select>
                        </label>
                    </div>
                </div>
            </details>

            {character && tags.length > 0 && (
                <div className={styles.field}>
                    <span className={styles.label}>Tags</span>
                    <div className={styles.tagBar}>
                        {tags.map((tag) => {
                            const selected = assignedTagIds.includes(tag.id);
                            return (
                                <button
                                    key={tag.id}
                                    type="button"
                                    className={`${styles.tagChipBtnStandalone} ${selected ? styles.tagChipActive : ''}`}
                                    onClick={() => toggleEntityTag(character.avatar, tag.id)}
                                >
                                    {tag.name}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            <div className={styles.editorSubmitRow}>
                <button type="submit" className={styles.primaryBtn} disabled={saving}>
                    {saving ? 'Saving...' : character ? 'Save Character' : 'Create & Open Chat'}
                </button>
            </div>
        </form>
    );
}

function GroupEditor({ group, onBack }: { group: GroupChat | null; onBack: () => void }) {
    const characters = useCharacterStore((s) => s.characters);
    const createNewGroup = useCharacterStore((s) => s.createNewGroup);
    const saveGroup = useCharacterStore((s) => s.saveGroup);
    const removeGroup = useCharacterStore((s) => s.removeGroup);
    const openGroupChat = useChatStore((s) => s.openGroupChat);
    const showConfirm = useUiStore((s) => s.showConfirm);

    const [name, setName] = useState(group?.name ?? 'New Group');
    const [members, setMembers] = useState<string[]>(group?.members ?? []);
    const [allowSelf, setAllowSelf] = useState(Boolean(group?.allow_self_responses));
    const [strategy, setStrategy] = useState(group?.activation_strategy ?? 0);
    const [genMode, setGenMode] = useState(group?.generation_mode ?? 0);

    const toggleMember = (avatar: string) => {
        setMembers((prev) =>
            prev.includes(avatar) ? prev.filter((m) => m !== avatar) : [...prev, avatar],
        );
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (group) {
            await saveGroup({
                ...group,
                name: name.trim() || 'Group',
                members,
                allow_self_responses: allowSelf,
                activation_strategy: strategy,
                generation_mode: genMode,
            });
        } else {
            const created = await createNewGroup({
                name: name.trim() || 'New Group',
                members,
                allow_self_responses: allowSelf,
                activation_strategy: strategy,
                generation_mode: genMode,
            });
            if (created) {
                await openGroupChat(created.id);
            }
        }
    };

    const handleDelete = async () => {
        if (!group) return;
        const ok = await showConfirm({
            title: 'Delete group',
            message: `Delete group "${group.name}" and its group chats?`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await removeGroup(group.id);
            onBack();
        }
    };

    return (
        <form className={styles.editorForm} onSubmit={(e) => void handleSubmit(e)}>
            <div className={styles.editorTopBar}>
                <button type="button" className={styles.backBtn} onClick={onBack}>
                    <ArrowLeft size={15} aria-hidden="true" />
                    Back
                </button>
                {group && (
                    <div className={styles.editorTopActions}>
                        <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={() => void openGroupChat(group.id)}
                            title="Open group chat"
                        >
                            <MessageSquare size={15} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={styles.dangerBtn}
                            onClick={() => void handleDelete()}
                            title="Delete group"
                        >
                            <Trash2 size={15} aria-hidden="true" />
                        </button>
                    </div>
                )}
            </div>

            <label className={styles.field}>
                <span className={styles.label}>Group Name</span>
                <input
                    type="text"
                    className={styles.input}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                />
            </label>

            <div className={styles.field}>
                <span className={styles.label}>Members ({members.length} selected)</span>
                <div className={styles.memberPicker}>
                    {characters.map((char) => (
                        <label key={char.avatar} className={styles.memberRow}>
                            <input
                                type="checkbox"
                                checked={members.includes(char.avatar)}
                                onChange={() => toggleMember(char.avatar)}
                            />
                            <span>{char.name}</span>
                        </label>
                    ))}
                </div>
            </div>

            <label className={styles.field}>
                <span className={styles.label}>Activation Strategy</span>
                <select
                    className={styles.select}
                    value={strategy}
                    onChange={(e) => setStrategy(Number(e.target.value))}
                >
                    <option value={0}>Natural order</option>
                    <option value={1}>List order</option>
                    <option value={2}>Pooled</option>
                    <option value={3}>Manual</option>
                </select>
            </label>

            <label className={styles.field}>
                <span className={styles.label}>Character Card Handling</span>
                <select
                    className={styles.select}
                    value={genMode}
                    onChange={(e) => setGenMode(Number(e.target.value))}
                >
                    <option value={0}>Swap character cards</option>
                    <option value={1}>Join cards (active members)</option>
                    <option value={2}>Join cards (including muted)</option>
                </select>
            </label>

            <label className={styles.checkboxLabel}>
                <input
                    type="checkbox"
                    checked={allowSelf}
                    onChange={(e) => setAllowSelf(e.target.checked)}
                />
                <span>Allow self responses</span>
            </label>

            <div className={styles.editorSubmitRow}>
                <button type="submit" className={styles.primaryBtn}>
                    {group ? 'Save Group' : 'Create & Open Group Chat'}
                </button>
            </div>
        </form>
    );
}
