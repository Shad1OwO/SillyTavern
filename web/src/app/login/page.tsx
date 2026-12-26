'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Lock, KeyRound, ArrowLeft, UserRound, LogIn } from 'lucide-react';
import type { UserViewModel } from '@/types/sillytavern';
import {
    ApiError,
    ensureCsrfToken,
    fetchUsersList,
    loginUser,
    recoverPasswordStep1,
    recoverPasswordStep2,
} from '@/lib/api';
import styles from './login.module.css';

type LoginStep = 'loading' | 'pick' | 'password' | 'recover';

function redirectToHome(): void {
    const currentUrl = new URL(window.location.href);
    currentUrl.searchParams.delete('noauto');
    currentUrl.pathname = '/';
    window.location.href = currentUrl.toString();
}

export default function LoginPage() {
    const [step, setStep] = useState<LoginStep>('loading');
    const [discreet, setDiscreet] = useState(false);
    const [users, setUsers] = useState<UserViewModel[]>([]);
    const [selectedUser, setSelectedUser] = useState<UserViewModel | null>(null);
    const [handle, setHandle] = useState('');
    const [password, setPassword] = useState('');
    const [recoveryCode, setRecoveryCode] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                await ensureCsrfToken(true);
                const result = await fetchUsersList();
                if (!active) return;

                if (result.discreet) {
                    setDiscreet(true);
                    setStep('password');
                } else {
                    setUsers(result.users);
                    setStep('pick');
                }
            } catch (error) {
                if (!active) return;
                const msg = error instanceof Error ? error.message : 'Unable to reach SillyTavern server.';
                setErrorMessage(msg);
                setStep('password');
            }
        })();
        return () => {
            active = false;
        };
    }, []);

    const performLogin = async (targetHandle: string, targetPassword: string) => {
        if (!targetHandle.trim()) {
            setErrorMessage('Enter a user handle.');
            return;
        }
        setSubmitting(true);
        setErrorMessage('');
        try {
            const res = await loginUser(targetHandle.trim(), targetPassword);
            if (res.handle) {
                redirectToHome();
            }
        } catch (error) {
            setErrorMessage(error instanceof ApiError ? error.message : String(error));
            setSubmitting(false);
        }
    };

    const handleUserCardClick = async (user: UserViewModel) => {
        setErrorMessage('');
        if (!user.password) {
            await performLogin(user.handle, '');
            return;
        }
        setSelectedUser(user);
        setHandle(user.handle);
        setPassword('');
        setStep('password');
    };

    const handleLoginSubmit = async (e: FormEvent) => {
        e.preventDefault();
        await performLogin(handle, password);
    };

    const handleStartRecovery = async () => {
        const target = handle.trim();
        if (!target) {
            setErrorMessage('Enter your user handle first.');
            return;
        }
        setSubmitting(true);
        setErrorMessage('');
        try {
            await recoverPasswordStep1(target);
            setRecoveryCode('');
            setNewPassword('');
            setStep('recover');
        } catch (error) {
            setErrorMessage(error instanceof ApiError ? error.message : String(error));
        } finally {
            setSubmitting(false);
        }
    };

    const handleRecoverySubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!recoveryCode.trim()) {
            setErrorMessage('Enter the 6-digit code printed in the server console.');
            return;
        }
        setSubmitting(true);
        setErrorMessage('');
        try {
            await recoverPasswordStep2(handle.trim(), recoveryCode.trim(), newPassword);
            await performLogin(handle.trim(), newPassword);
        } catch (error) {
            setErrorMessage(error instanceof ApiError ? error.message : String(error));
            setSubmitting(false);
        }
    };

    return (
        <main className={styles.page}>
            <section className={styles.card} aria-labelledby="login-heading">
                <header className={styles.header}>
                    <h1 id="login-heading" className={styles.title}>
                        SillyTavern
                    </h1>
                    <p className={styles.subtitle}>
                        {step === 'recover'
                            ? 'Enter the recovery code printed in the SillyTavern server console.'
                            : discreet
                                ? 'Sign in with your account handle and password.'
                                : selectedUser
                                    ? `Sign in as ${selectedUser.name}`
                                    : 'Select an account to continue.'}
                    </p>
                </header>

                {step === 'loading' && (
                    <div className={styles.loadingState} role="status">
                        Loading accounts...
                    </div>
                )}

                {step === 'pick' && (
                    <div id="userList" className={styles.userGrid}>
                        {users.map((user) => (
                            <button
                                key={user.handle}
                                type="button"
                                className={styles.userTile}
                                onClick={() => void handleUserCardClick(user)}
                                disabled={submitting}
                            >
                                <span className={styles.avatarFrame}>
                                    {user.avatar ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={user.avatar} alt="" className={styles.avatarImg} />
                                    ) : (
                                        <UserRound size={28} aria-hidden="true" />
                                    )}
                                </span>
                                <span className={styles.userName}>{user.name}</span>
                                <span className={styles.userHandle}>
                                    @{user.handle}
                                    {user.password && <Lock size={12} aria-label="Password protected" />}
                                </span>
                            </button>
                        ))}
                        {users.length === 0 && (
                            <p className={styles.emptyNote}>No enabled accounts were returned by the server.</p>
                        )}
                    </div>
                )}

                {step === 'password' && (
                    <form className={styles.form} onSubmit={(e) => void handleLoginSubmit(e)}>
                        {!discreet && selectedUser && (
                            <button
                                type="button"
                                className={styles.backLink}
                                onClick={() => {
                                    setSelectedUser(null);
                                    setHandle('');
                                    setPassword('');
                                    setErrorMessage('');
                                    setStep('pick');
                                }}
                            >
                                <ArrowLeft size={14} aria-hidden="true" />
                                Choose another account
                            </button>
                        )}

                        {discreet && (
                            <label className={styles.field}>
                                <span className={styles.label}>Handle</span>
                                <input
                                    id="userHandle"
                                    type="text"
                                    autoComplete="username"
                                    className={styles.input}
                                    value={handle}
                                    onChange={(e) => setHandle(e.target.value)}
                                    required
                                    autoFocus
                                />
                            </label>
                        )}

                        <label className={styles.field}>
                            <span className={styles.label}>Password</span>
                            <input
                                id="userPassword"
                                type="password"
                                autoComplete="current-password"
                                className={styles.input}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                autoFocus={!discreet}
                            />
                        </label>

                        <div className={styles.actions}>
                            <button
                                id="loginButton"
                                type="submit"
                                className={styles.primaryButton}
                                disabled={submitting}
                            >
                                <LogIn size={16} aria-hidden="true" />
                                {submitting ? 'Signing in...' : 'Sign in'}
                            </button>
                            <button
                                id="recoverPassword"
                                type="button"
                                className={styles.secondaryButton}
                                onClick={() => void handleStartRecovery()}
                                disabled={submitting}
                            >
                                <KeyRound size={15} aria-hidden="true" />
                                Forgot password
                            </button>
                        </div>
                    </form>
                )}

                {step === 'recover' && (
                    <form className={styles.form} onSubmit={(e) => void handleRecoverySubmit(e)}>
                        <label className={styles.field}>
                            <span className={styles.label}>Console recovery code</span>
                            <input
                                id="recoveryCode"
                                type="text"
                                inputMode="numeric"
                                className={styles.input}
                                value={recoveryCode}
                                onChange={(e) => setRecoveryCode(e.target.value)}
                                placeholder="6-digit code"
                                required
                                autoFocus
                            />
                        </label>

                        <label className={styles.field}>
                            <span className={styles.label}>New password (leave empty to remove)</span>
                            <input
                                id="newPassword"
                                type="password"
                                autoComplete="new-password"
                                className={styles.input}
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                            />
                        </label>

                        <div className={styles.actions}>
                            <button
                                id="sendRecovery"
                                type="submit"
                                className={styles.primaryButton}
                                disabled={submitting}
                            >
                                {submitting ? 'Resetting...' : 'Reset password'}
                            </button>
                            <button
                                type="button"
                                className={styles.secondaryButton}
                                onClick={() => {
                                    setErrorMessage('');
                                    setStep('password');
                                }}
                                disabled={submitting}
                            >
                                Cancel
                            </button>
                        </div>
                    </form>
                )}

                {errorMessage && (
                    <p id="errorMessage" className={styles.error} role="alert">
                        {errorMessage}
                    </p>
                )}
            </section>
        </main>
    );
}
