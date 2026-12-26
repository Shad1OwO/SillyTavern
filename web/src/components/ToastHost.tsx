'use client';

import { X, CheckCircle2, AlertTriangle, Info, AlertCircle } from 'lucide-react';
import { useUiStore } from '@/stores/useUiStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import styles from './ToastHost.module.css';

export function ToastHost() {
    const toasts = useUiStore((s) => s.toasts);
    const dismissToast = useUiStore((s) => s.dismissToast);
    const uiStyle = useSettingsStore((s) => s.powerUser.ui_style ?? 'classic');

    if (toasts.length === 0) return null;

    const isModern = uiStyle === 'enhanced' || uiStyle === 'sidebar';

    return (
        <div
            className={`${styles.container} ${isModern ? styles.bottomRight : styles.topCenter}`}
            role="region"
            aria-label="Notifications"
            aria-live="polite"
        >
            {toasts.map((toast) => (
                <div key={toast.id} className={`${styles.toast} ${styles[toast.level]}`} role="status">
                    <span className={styles.icon} aria-hidden="true">
                        {toast.level === 'success' && <CheckCircle2 size={16} />}
                        {toast.level === 'warning' && <AlertTriangle size={16} />}
                        {toast.level === 'error' && <AlertCircle size={16} />}
                        {toast.level === 'info' && <Info size={16} />}
                    </span>
                    <div className={styles.body}>
                        {toast.title && <div className={styles.title}>{toast.title}</div>}
                        <div className={styles.message}>{toast.message}</div>
                    </div>
                    <button
                        type="button"
                        className={styles.close}
                        onClick={() => dismissToast(toast.id)}
                        aria-label="Dismiss notification"
                    >
                        <X size={14} />
                    </button>
                </div>
            ))}
        </div>
    );
}
