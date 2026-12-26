'use client';

import { MessageSquare, Plus, Trash2, X, Check } from 'lucide-react';
import { translate } from '@/lib/i18n';
import { useChatStore } from '@/stores/useChatStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './ChatManagerModal.module.css';

export function ChatManagerModal() {
    const open = useUiStore((s) => s.chatManagerOpen);
    const setOpen = useUiStore((s) => s.setChatManagerOpen);
    const showConfirm = useUiStore((s) => s.showConfirm);

    const chatId = useChatStore((s) => s.chatId);
    const entityChats = useChatStore((s) => s.entityChats);
    const switchChat = useChatStore((s) => s.switchChat);
    const startNewChat = useChatStore((s) => s.startNewChat);
    const deleteChatFile = useChatStore((s) => s.deleteChatFile);

    if (!open) return null;

    const handleDelete = async (fileName: string) => {
        const ok = await showConfirm({
            title: 'Delete chat',
            message: `Permanently delete chat "${fileName.replace(/\.jsonl$/i, '')}"?`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await deleteChatFile(fileName);
        }
    };

    return (
        <div
            className={styles.backdrop}
            role="dialog"
            aria-modal="true"
            aria-labelledby="chat-manager-title"
            onClick={(e) => {
                if (e.target === e.currentTarget) setOpen(false);
            }}
        >
            <div className={styles.card}>
                <header className={styles.header}>
                    <h2 id="chat-manager-title" className={styles.title}>
                        Manage Chat Files ({entityChats.length})
                    </h2>
                    <div className={styles.headerRight}>
                        <button
                            type="button"
                            className={styles.newBtn}
                            onClick={() => {
                                setOpen(false);
                                void startNewChat();
                            }}
                        >
                            <Plus size={14} aria-hidden="true" />
                            New Chat
                        </button>
                        <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={() => setOpen(false)}
                            aria-label="Close chat manager"
                        >
                            <X size={16} aria-hidden="true" />
                        </button>
                    </div>
                </header>

                <div className={styles.list}>
                    {entityChats.length === 0 ? (
                        <p className={styles.empty}>No saved chats found for this character yet.</p>
                    ) : (
                        entityChats.map((item) => {
                            const cleanName = (item.file_id ?? item.file_name).replace(/\.jsonl$/i, '');
                            const isCurrent = cleanName === chatId;
                            return (
                                <div
                                    key={item.file_name}
                                    className={`${styles.row} ${isCurrent ? styles.rowActive : ''}`}
                                >
                                    <button
                                        type="button"
                                        className={styles.rowMain}
                                        onClick={() => {
                                            setOpen(false);
                                            void switchChat(item.file_name);
                                        }}
                                    >
                                        <span className={styles.rowTop}>
                                            <span className={styles.rowName}>
                                                {cleanName}
                                                {isCurrent && <Check size={14} className={styles.activeCheck} aria-label="Current chat" />}
                                            </span>
                                            <span className={styles.rowMeta}>
                                                {item.chat_items !== undefined && (
                                                    <span>
                                                        <MessageSquare size={11} aria-hidden="true" /> {item.chat_items}
                                                    </span>
                                                )}
                                                {item.file_size && <span>{item.file_size}</span>}
                                            </span>
                                        </span>
                                        {(item.mes || item.is_empty) && (
                                            <span className={styles.rowPreview}>
                                                {item.is_empty
                                                    ? translate('No messages, only chat details')
                                                    : item.mes}
                                            </span>
                                        )}
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.deleteBtn}
                                        onClick={() => void handleDelete(item.file_name)}
                                        title="Delete chat file"
                                        aria-label={`Delete chat ${cleanName}`}
                                    >
                                        <Trash2 size={14} aria-hidden="true" />
                                    </button>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
}
