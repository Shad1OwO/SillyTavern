'use client';

import { useEffect, useState } from 'react';
import { Code2, Download, Play, Plus, Save, Trash2, Upload } from 'lucide-react';
import { normalizeScript, type DedicatedScript } from '@/lib/scripts-engine';
import { world_info_logic } from '@/lib/world-info-engine';
import { useScriptsStore } from '@/stores/useScriptsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './ScriptsDrawer.module.css';

export function ScriptsDrawer() {
    const scripts = useScriptsStore((s) => s.scripts);
    const loaded = useScriptsStore((s) => s.loaded);
    const activeScriptName = useScriptsStore((s) => s.activeScriptName);
    const loadAll = useScriptsStore((s) => s.loadAll);
    const selectScript = useScriptsStore((s) => s.selectScript);
    const createScript = useScriptsStore((s) => s.createScript);
    const saveScript = useScriptsStore((s) => s.saveScript);
    const deleteScript = useScriptsStore((s) => s.deleteScript);
    const importScripts = useScriptsStore((s) => s.importScripts);
    const exportScript = useScriptsStore((s) => s.exportScript);

    const showInput = useUiStore((s) => s.showInput);
    const showConfirm = useUiStore((s) => s.showConfirm);

    useEffect(() => {
        if (!loaded) {
            void loadAll();
        }
    }, [loaded, loadAll]);

    const activeScript = scripts.find((s) => s.name === activeScriptName) ?? null;

    const handleNew = async () => {
        const name = await showInput({
            title: 'Create Script',
            message: 'Script name',
            placeholder: 'e.g. Dynamic Mood',
            okText: 'Create',
        });
        if (name?.trim()) {
            await createScript(name.trim());
        }
    };

    const handleDelete = async () => {
        if (!activeScriptName) return;
        const ok = await showConfirm({
            title: 'Delete Script',
            message: `Delete script "${activeScriptName}"? This action cannot be undone.`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await deleteScript(activeScriptName);
        }
    };

    const handleImportClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.accept = '.json,.js,application/json,text/javascript';
        input.onchange = () => {
            const files = Array.from(input.files ?? []);
            if (files.length > 0) void importScripts(files);
        };
        input.click();
    };

    return (
        <div className={styles.root}>
            <section className={styles.section}>
                <div className={styles.sectionHeader}>
                    <h3 className={styles.sectionHeading}>JavaScript Scripts ({scripts.length})</h3>
                    <div className={styles.actionRow}>
                        <button
                            id="scripts_new_btn"
                            type="button"
                            className={styles.primarySmallBtn}
                            onClick={() => void handleNew()}
                        >
                            <Plus size={13} aria-hidden="true" />
                            New
                        </button>
                        <button
                            type="button"
                            className={styles.iconBtn}
                            onClick={handleImportClick}
                            title="Import script (.json or .js)"
                            aria-label="Import script"
                        >
                            <Upload size={14} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={styles.iconBtn}
                            disabled={!activeScriptName}
                            onClick={() => activeScriptName && exportScript(activeScriptName)}
                            title="Export script JSON"
                            aria-label="Export script"
                        >
                            <Download size={14} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={styles.dangerIconBtn}
                            disabled={!activeScriptName}
                            onClick={() => void handleDelete()}
                            title="Delete script"
                            aria-label="Delete script"
                        >
                            <Trash2 size={14} aria-hidden="true" />
                        </button>
                    </div>
                </div>

                {scripts.length === 0 ? (
                    <p className={styles.emptyHint}>
                        No scripts yet. Scripts run in a sandboxed worker and mutate transient character fields or chat variables.
                    </p>
                ) : (
                    <div className={styles.list}>
                        {scripts.map((script) => {
                            const selected = script.name === activeScriptName;
                            return (
                                <div
                                    key={script.name}
                                    className={`${styles.scriptRow} ${selected ? styles.scriptRowActive : ''}`}
                                >
                                    <input
                                        type="checkbox"
                                        checked={script.enabled}
                                        onChange={(e) =>
                                            void saveScript({ ...script, enabled: e.target.checked })
                                        }
                                        aria-label={`Enable ${script.name}`}
                                    />
                                    <button
                                        type="button"
                                        className={styles.scriptSelectBtn}
                                        onClick={() => selectScript(script.name)}
                                    >
                                        <span className={styles.scriptName}>{script.name}</span>
                                        <span className={styles.badge}>
                                            {script.constant ? 'Constant' : `${script.keys.length} key(s)`}
                                        </span>
                                        <span className={styles.badge}>#{script.order}</span>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {activeScript && (
                <ScriptEditorPanel key={activeScript.name} initial={activeScript} />
            )}
        </div>
    );
}

function ScriptEditorPanel({ initial }: { initial: DedicatedScript }) {
    const saveScript = useScriptsStore((s) => s.saveScript);
    const saving = useScriptsStore((s) => s.saving);
    const runTest = useScriptsStore((s) => s.runTest);
    const runningTest = useScriptsStore((s) => s.runningTest);
    const lastTestOutput = useScriptsStore((s) => s.lastTestOutput);
    const pushToast = useUiStore((s) => s.pushToast);

    const [draft, setDraft] = useState<DedicatedScript>(initial);
    const [keysText, setKeysText] = useState(initial.keys.join(', '));
    const [secKeysText, setSecKeysText] = useState(initial.secondaryKeys.join(', '));
    const [viewMode, setViewMode] = useState<'editor' | 'json'>('editor');
    const [jsonDraft, setJsonDraft] = useState(() => JSON.stringify(initial, null, 2));

    const parseCsv = (val: string) =>
        val
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);

    const buildMerged = (): DedicatedScript => ({
        ...draft,
        keys: parseCsv(keysText),
        secondaryKeys: parseCsv(secKeysText),
    });

    const handleSave = async () => {
        if (viewMode === 'json') {
            try {
                const parsed = JSON.parse(jsonDraft) as unknown;
                const normalized = normalizeScript(parsed, draft.name);
                if (!normalized.name) normalized.name = draft.name;
                setDraft(normalized);
                setKeysText(normalized.keys.join(', '));
                setSecKeysText(normalized.secondaryKeys.join(', '));
                const ok = await saveScript(normalized);
                if (ok) pushToast('success', `Saved script "${normalized.name}".`, 'Scripts');
            } catch (error) {
                pushToast(
                    'error',
                    error instanceof Error ? error.message : 'Invalid JSON',
                    'JSON parse error',
                );
            }
            return;
        }
        const merged = buildMerged();
        const ok = await saveScript(merged);
        if (ok) {
            setJsonDraft(JSON.stringify(merged, null, 2));
            pushToast('success', `Saved script "${merged.name}".`, 'Scripts');
        }
    };

    const handleTestRun = async () => {
        const merged = buildMerged();
        await runTest(merged);
    };

    const firstResult = lastTestOutput?.results?.[0] ?? null;

    return (
        <section className={styles.section}>
            <div className={styles.sectionHeader}>
                <h3 className={styles.sectionHeading}>{draft.name}</h3>
                <div className={styles.actionRow}>
                    <div className={styles.tabGroup} role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'editor'}
                            className={`${styles.tabBtn} ${viewMode === 'editor' ? styles.tabBtnActive : ''}`}
                            onClick={() => setViewMode('editor')}
                        >
                            Editor
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={viewMode === 'json'}
                            className={`${styles.tabBtn} ${viewMode === 'json' ? styles.tabBtnActive : ''}`}
                            onClick={() => {
                                setJsonDraft(JSON.stringify(buildMerged(), null, 2));
                                setViewMode('json');
                            }}
                        >
                            <Code2 size={11} aria-hidden="true" /> JSON
                        </button>
                    </div>
                    <button
                        id="scripts_test_btn"
                        type="button"
                        className={styles.smallBtn}
                        disabled={runningTest}
                        onClick={() => void handleTestRun()}
                    >
                        <Play size={12} aria-hidden="true" />
                        {runningTest ? 'Running...' : 'Test Run'}
                    </button>
                    <button
                        id="scripts_save_btn"
                        type="button"
                        className={styles.primarySmallBtn}
                        disabled={saving}
                        onClick={() => void handleSave()}
                    >
                        <Save size={12} aria-hidden="true" />
                        Save
                    </button>
                </div>
            </div>

            {viewMode === 'json' ? (
                <label className={styles.field}>
                    <span className={styles.label}>Raw Script JSON</span>
                    <textarea
                        className={styles.codeArea}
                        rows={14}
                        value={jsonDraft}
                        onChange={(e) => setJsonDraft(e.target.value)}
                    />
                </label>
            ) : (
                <>
                    <div className={styles.row2}>
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={draft.enabled}
                                onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                            />
                            <span>Enabled</span>
                        </label>
                        <label className={styles.checkboxRow}>
                            <input
                                id="script_constant_toggle"
                                type="checkbox"
                                checked={draft.constant}
                                onChange={(e) => setDraft({ ...draft, constant: e.target.checked })}
                            />
                            <span>Constant (always run)</span>
                        </label>
                    </div>

                    {!draft.constant && (
                        <>
                            <label className={styles.field}>
                                <span className={styles.label}>Trigger Keys (comma-separated, supports /regex/i)</span>
                                <input
                                    id="script_keys_input"
                                    type="text"
                                    className={styles.input}
                                    placeholder="battle, sword, /magic/i"
                                    value={keysText}
                                    onChange={(e) => setKeysText(e.target.value)}
                                />
                            </label>
                            <div className={styles.row2}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Secondary Keys</span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={secKeysText}
                                        onChange={(e) => setSecKeysText(e.target.value)}
                                    />
                                </label>
                                <label className={styles.field}>
                                    <span className={styles.label}>Logic</span>
                                    <select
                                        className={styles.select}
                                        value={draft.selectiveLogic}
                                        onChange={(e) =>
                                            setDraft({ ...draft, selectiveLogic: Number(e.target.value) })
                                        }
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
                        <span className={styles.label}>JavaScript Code (`context.character`, `context.variables`, `context.chat`)</span>
                        <textarea
                            id="script_code_input"
                            className={styles.codeArea}
                            rows={9}
                            value={draft.code}
                            onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                        />
                    </label>

                    <div className={styles.row3}>
                        <label className={styles.field}>
                            <span className={styles.label}>Order</span>
                            <input
                                type="number"
                                className={styles.input}
                                value={draft.order}
                                onChange={(e) => setDraft({ ...draft, order: Number(e.target.value) || 0 })}
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Trigger %</span>
                            <input
                                type="number"
                                min={0}
                                max={100}
                                className={styles.input}
                                value={draft.probability}
                                onChange={(e) =>
                                    setDraft({
                                        ...draft,
                                        probability: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                                    })
                                }
                            />
                        </label>
                        <label className={styles.field}>
                            <span className={styles.label}>Min Msgs</span>
                            <input
                                type="number"
                                min={0}
                                className={styles.input}
                                value={draft.minMessages}
                                onChange={(e) =>
                                    setDraft({ ...draft, minMessages: Math.max(0, Number(e.target.value) || 0) })
                                }
                            />
                        </label>
                    </div>

                    <details className={styles.details}>
                        <summary className={styles.detailsSummary}>Inclusion Group &amp; Scan Options</summary>
                        <div className={styles.detailsBody}>
                            <div className={styles.row2}>
                                <label className={styles.field}>
                                    <span className={styles.label}>Inclusion Group</span>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        value={draft.group}
                                        onChange={(e) => setDraft({ ...draft, group: e.target.value })}
                                    />
                                </label>
                                <label className={styles.field}>
                                    <span className={styles.label}>Group Weight</span>
                                    <input
                                        type="number"
                                        min={0}
                                        className={styles.input}
                                        value={draft.groupWeight}
                                        onChange={(e) =>
                                            setDraft({ ...draft, groupWeight: Math.max(0, Number(e.target.value) || 0) })
                                        }
                                    />
                                </label>
                            </div>
                            <label className={styles.checkboxRow}>
                                <input
                                    type="checkbox"
                                    checked={draft.groupOverride}
                                    onChange={(e) => setDraft({ ...draft, groupOverride: e.target.checked })}
                                />
                                <span>Prioritize inclusion</span>
                            </label>
                            <label className={styles.checkboxRow}>
                                <input
                                    type="checkbox"
                                    checked={draft.useInsertionOrder}
                                    onChange={(e) => setDraft({ ...draft, useInsertionOrder: e.target.checked })}
                                />
                                <span>Use insertion order</span>
                            </label>
                            <label className={styles.checkboxRow}>
                                <input
                                    type="checkbox"
                                    checked={draft.caseSensitive}
                                    onChange={(e) => setDraft({ ...draft, caseSensitive: e.target.checked })}
                                />
                                <span>Case-sensitive</span>
                            </label>
                            <label className={styles.checkboxRow}>
                                <input
                                    type="checkbox"
                                    checked={draft.matchWholeWords}
                                    onChange={(e) => setDraft({ ...draft, matchWholeWords: e.target.checked })}
                                />
                                <span>Match whole words</span>
                            </label>
                        </div>
                    </details>
                </>
            )}

            {firstResult && (
                <div className={styles.testPanel} role="status">
                    <div className={firstResult.ok ? styles.testOk : styles.testErr}>
                        {firstResult.ok
                            ? `Test succeeded in ${firstResult.ms} ms`
                            : `Test failed: ${firstResult.error}`}
                    </div>
                    {firstResult.logs.length > 0 && (
                        <pre className={styles.testPre}>
                            {firstResult.logs.map(([lvl, msg]) => `[${lvl}] ${msg}`).join('\n')}
                        </pre>
                    )}
                    {lastTestOutput?.overrides && (
                        <pre className={styles.testPre}>
                            {`Character overrides:\n${JSON.stringify(lastTestOutput.overrides.character, null, 2)}`}
                        </pre>
                    )}
                    {lastTestOutput?.variables && (
                        <pre className={styles.testPre}>
                            {`Variables:\n${JSON.stringify(lastTestOutput.variables, null, 2)}`}
                        </pre>
                    )}
                </div>
            )}
        </section>
    );
}
