'use client';

import { useState, type FormEvent } from 'react';
import {
    Plus,
    Star,
    Lock,
    Unlock,
    Trash2,
    Download,
    Upload,
    Check,
    UserRound,
} from 'lucide-react';
import { getPersonaThumbnailUrl } from '@/lib/api';
import { useChatStore } from '@/stores/useChatStore';
import { usePersonaStore } from '@/stores/usePersonaStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './PersonaDrawer.module.css';

export function PersonaDrawer() {
    // Subscribe to settings changes so persona list refreshes immediately
    useSettingsStore((s) => s.powerUser);
    useSettingsStore((s) => s.rawSettings.user_avatar);
    const worldNames = useSettingsStore((s) => s.worldNames);

    const chatMode = useChatStore((s) => s.mode);
    const lockedChatPersona = useChatStore((s) => s.metadata.persona ?? null);
    const updateChatMetadata = useChatStore((s) => s.updateMetadata);

    const avatars = usePersonaStore((s) => s.avatars);
    const getPersonas = usePersonaStore((s) => s.getPersonas);
    const selectPersona = usePersonaStore((s) => s.selectPersona);
    const createPersona = usePersonaStore((s) => s.createPersona);
    const updatePersona = usePersonaStore((s) => s.updatePersona);
    const setDefaultPersona = usePersonaStore((s) => s.setDefaultPersona);
    const deletePersona = usePersonaStore((s) => s.deletePersona);
    const exportPersonasBackup = usePersonaStore((s) => s.exportPersonasBackup);
    const importPersonasBackup = usePersonaStore((s) => s.importPersonasBackup);

    const showConfirm = useUiStore((s) => s.showConfirm);
    const pushToast = useUiStore((s) => s.pushToast);

    const personas = getPersonas(lockedChatPersona);
    const activePersona = personas.find((p) => p.isActive) ?? personas[0] ?? null;

    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState('');
    const [newDesc, setNewDesc] = useState('');
    const [newFile, setNewFile] = useState<File | null>(null);

    const handleCreate = async (e: FormEvent) => {
        e.preventDefault();
        const created = await createPersona(newName, newDesc, newFile);
        if (created) {
            setCreating(false);
            setNewName('');
            setNewDesc('');
            setNewFile(null);
        }
    };

    const handleToggleChatLock = async (avatar: string) => {
        if (chatMode === 'welcome') return;
        const nextLock = lockedChatPersona === avatar ? '' : avatar;
        await updateChatMetadata({ persona: nextLock || undefined });
        pushToast(
            'info',
            nextLock ? 'Persona locked to this chat.' : 'Unlocked persona from this chat.',
            'Persona',
        );
    };

    const handleDelete = async (avatar: string, name: string) => {
        const ok = await showConfirm({
            title: 'Delete persona',
            message: `Remove persona "${name}"?`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await deletePersona(avatar);
        }
    };

    const handleRestore = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json';
        input.onchange = () => {
            const file = input.files?.[0];
            if (file) void importPersonasBackup(file);
        };
        input.click();
    };

    return (
        <div className={styles.root}>
            <div className={styles.toolbar}>
                <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={() => setCreating((v) => !v)}
                >
                    <Plus size={14} aria-hidden="true" />
                    {creating ? 'Cancel' : 'Create Persona'}
                </button>
                <div className={styles.toolbarRight}>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={exportPersonasBackup}
                        title="Backup personas to JSON"
                        aria-label="Backup personas"
                    >
                        <Download size={15} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        className={styles.iconBtn}
                        onClick={handleRestore}
                        title="Restore personas from JSON"
                        aria-label="Restore personas"
                    >
                        <Upload size={15} aria-hidden="true" />
                    </button>
                </div>
            </div>

            {creating && (
                <form className={styles.createForm} onSubmit={(e) => void handleCreate(e)}>
                    <label className={styles.field}>
                        <span className={styles.label}>Persona name</span>
                        <input
                            type="text"
                            className={styles.input}
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            placeholder="e.g. Alex"
                            required
                            autoFocus
                        />
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>Description</span>
                        <textarea
                            className={styles.textarea}
                            rows={3}
                            value={newDesc}
                            onChange={(e) => setNewDesc(e.target.value)}
                            placeholder="Optional persona details injected into prompts..."
                        />
                    </label>
                    <label className={styles.field}>
                        <span className={styles.label}>Avatar image (optional)</span>
                        <input
                            type="file"
                            accept="image/*"
                            className={styles.fileInput}
                            onChange={(e) => setNewFile(e.target.files?.[0] ?? null)}
                        />
                    </label>
                    <button type="submit" className={styles.primaryBtn}>
                        Save Persona
                    </button>
                </form>
            )}

            <div className={styles.list} aria-label="Persona list">
                {personas.map((persona) => {
                    const hasRealAvatar = avatars.includes(persona.avatar);
                    return (
                        <button
                            key={persona.avatar}
                            type="button"
                            className={`${styles.personaRow} ${persona.isActive ? styles.personaRowActive : ''}`}
                            onClick={() => selectPersona(persona.avatar)}
                        >
                            <span className={styles.avatar}>
                                {hasRealAvatar ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                        src={getPersonaThumbnailUrl(persona.avatar)}
                                        alt=""
                                        className={styles.avatarImg}
                                    />
                                ) : (
                                    <UserRound size={18} aria-hidden="true" />
                                )}
                            </span>
                            <span className={styles.personaMeta}>
                                <span className={styles.personaName}>{persona.name}</span>
                                {persona.title && <span className={styles.personaTitle}>{persona.title}</span>}
                            </span>
                            <span className={styles.badges}>
                                {persona.isDefault && <Star size={13} className={styles.starBadge} aria-label="Default" />}
                                {persona.isLockedToChat && <Lock size={13} className={styles.lockBadge} aria-label="Locked to chat" />}
                                {persona.isActive && <Check size={14} className={styles.activeBadge} aria-label="Active" />}
                            </span>
                        </button>
                    );
                })}
            </div>

            {activePersona && (
                <section className={styles.editor} aria-label="Active persona details">
                    <div className={styles.editorHeader}>
                        <h3 className={styles.editorHeading}>Active Persona</h3>
                        <div className={styles.editorActions}>
                            <button
                                type="button"
                                className={styles.smallBtn}
                                onClick={() => setDefaultPersona(activePersona.avatar)}
                                title="Toggle default persona"
                            >
                                <Star size={13} aria-hidden="true" />
                                {activePersona.isDefault ? 'Default' : 'Set Default'}
                            </button>
                            {chatMode !== 'welcome' && (
                                <button
                                    type="button"
                                    className={styles.smallBtn}
                                    onClick={() => void handleToggleChatLock(activePersona.avatar)}
                                    title="Lock persona to current chat"
                                >
                                    {activePersona.isLockedToChat ? (
                                        <Unlock size={13} aria-hidden="true" />
                                    ) : (
                                        <Lock size={13} aria-hidden="true" />
                                    )}
                                    {activePersona.isLockedToChat ? 'Unlock Chat' : 'Lock Chat'}
                                </button>
                            )}
                            <button
                                type="button"
                                className={styles.dangerIconBtn}
                                onClick={() => void handleDelete(activePersona.avatar, activePersona.name)}
                                title="Delete persona"
                                aria-label="Delete persona"
                            >
                                <Trash2 size={14} aria-hidden="true" />
                            </button>
                        </div>
                    </div>

                    <label className={styles.field}>
                        <span className={styles.label}>Display Name</span>
                        <input
                            type="text"
                            className={styles.input}
                            value={activePersona.name}
                            onChange={(e) =>
                                updatePersona(activePersona.avatar, { name: e.target.value })
                            }
                        />
                    </label>

                    <label className={styles.field}>
                        <span className={styles.label}>Title / Memo</span>
                        <input
                            type="text"
                            className={styles.input}
                            value={activePersona.title}
                            placeholder="Optional short note to tell personas apart"
                            onChange={(e) =>
                                updatePersona(activePersona.avatar, { title: e.target.value })
                            }
                        />
                    </label>

                    <label className={styles.field}>
                        <span className={styles.label}>Persona Description</span>
                        <textarea
                            className={styles.textarea}
                            rows={5}
                            value={activePersona.description}
                            onChange={(e) =>
                                updatePersona(activePersona.avatar, { description: e.target.value })
                            }
                            placeholder="Describe your persona..."
                        />
                    </label>

                    <div className={styles.row2}>
                        <label className={styles.field}>
                            <span className={styles.label}>Position</span>
                            <select
                                className={styles.select}
                                value={activePersona.position}
                                onChange={(e) =>
                                    updatePersona(activePersona.avatar, { position: Number(e.target.value) })
                                }
                            >
                                <option value={0}>In Prompt</option>
                                <option value={2}>Top of Author&apos;s Note</option>
                                <option value={3}>Bottom of Author&apos;s Note</option>
                                <option value={4}>At Depth</option>
                                <option value={9}>None</option>
                            </select>
                        </label>
                        {activePersona.position === 4 && (
                            <label className={styles.field}>
                                <span className={styles.label}>Depth</span>
                                <input
                                    type="number"
                                    min={0}
                                    max={999}
                                    className={styles.input}
                                    value={activePersona.depth}
                                    onChange={(e) =>
                                        updatePersona(activePersona.avatar, { depth: Number(e.target.value) })
                                    }
                                />
                            </label>
                        )}
                    </div>

                    <label className={styles.field}>
                        <span className={styles.label}>Persona Lorebook</span>
                        <select
                            className={styles.select}
                            value={activePersona.lorebook}
                            onChange={(e) =>
                                updatePersona(activePersona.avatar, { lorebook: e.target.value })
                            }
                        >
                            <option value="">None</option>
                            {worldNames.map((world) => (
                                <option key={world} value={world}>
                                    {world}
                                </option>
                            ))}
                        </select>
                    </label>
                </section>
            )}
        </div>
    );
}
