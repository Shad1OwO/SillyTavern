'use client';

import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { useUiStore } from '@/stores/useUiStore';
import styles from './PopupHost.module.css';

export function PopupHost() {
    const popup = useUiStore((s) => s.popup);
    const resolvePopup = useUiStore((s) => s.resolvePopup);

    if (!popup) return null;

    return <PopupDialog key={popup.id} popup={popup} onResolve={resolvePopup} />;
}

function PopupDialog({
    popup,
    onResolve,
}: {
    popup: NonNullable<ReturnType<typeof useUiStore.getState>['popup']>;
    onResolve: (val: boolean | string | null) => void;
}) {
    const [inputValue, setInputValue] = useState(popup.defaultValue ?? '');

    const handleSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (popup.kind === 'input') {
            onResolve(inputValue);
        } else {
            onResolve(true);
        }
    };

    const handleCancel = () => {
        onResolve(popup.kind === 'input' ? null : false);
    };

    return (
        <div
            className={styles.backdrop}
            role="dialog"
            aria-modal="true"
            aria-labelledby="st-popup-title"
            onClick={(e) => {
                if (e.target === e.currentTarget) handleCancel();
            }}
        >
            <form className={styles.card} onSubmit={handleSubmit}>
                <header className={styles.header}>
                    <h2 id="st-popup-title" className={styles.title}>
                        {popup.title}
                    </h2>
                    <button
                        type="button"
                        className={styles.closeBtn}
                        onClick={handleCancel}
                        aria-label="Close dialog"
                    >
                        <X size={16} aria-hidden="true" />
                    </button>
                </header>

                <p className={styles.message}>{popup.message}</p>

                {popup.kind === 'input' && (
                    <input
                        type="text"
                        className={styles.input}
                        value={inputValue}
                        placeholder={popup.placeholder}
                        onChange={(e) => setInputValue(e.target.value)}
                        autoFocus
                    />
                )}

                <footer className={styles.actions}>
                    <button type="button" className={styles.cancelBtn} onClick={handleCancel}>
                        {popup.cancelText ?? 'Cancel'}
                    </button>
                    <button
                        type="submit"
                        className={popup.danger ? styles.dangerBtn : styles.okBtn}
                        autoFocus={popup.kind !== 'input'}
                    >
                        {popup.okText ?? 'Confirm'}
                    </button>
                </footer>
            </form>
        </div>
    );
}
