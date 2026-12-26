'use client';

import { useState } from 'react';
import {
    ArrowDown,
    ArrowUp,
    Download,
    Eye,
    Pencil,
    Plus,
    Save,
    Trash2,
    Upload,
} from 'lucide-react';
import { useConnectionStore } from '@/stores/useConnectionStore';
import { useGenerationStore } from '@/stores/useGenerationStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useUiStore } from '@/stores/useUiStore';
import styles from './AiConfigDrawer.module.css';

interface SliderControlProps {
    id: string;
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    onChange: (val: number) => void;
}

function SliderControl({ id, label, value, min, max, step, onChange }: SliderControlProps) {
    return (
        <div className={styles.sliderField}>
            <div className={styles.sliderHeader}>
                <label htmlFor={id} className={styles.label}>
                    {label}
                </label>
                <input
                    id={id}
                    type="number"
                    className={styles.numInput}
                    value={Number.isFinite(value) ? value : 0}
                    min={min}
                    max={max}
                    step={step}
                    onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (!Number.isNaN(parsed)) onChange(parsed);
                    }}
                />
            </div>
            <input
                type="range"
                className={styles.range}
                aria-label={label}
                value={Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min}
                min={min}
                max={max}
                step={step}
                onChange={(e) => onChange(Number(e.target.value))}
            />
        </div>
    );
}

export function AiConfigDrawer() {
    const rawSettings = useSettingsStore((s) => s.rawSettings);
    const basicMode = useSettingsStore((s) => Boolean(s.powerUser.ui_basic_settings));
    const openaiPresetNames = useSettingsStore((s) => s.openaiPresetNames);
    const textgenPresetNames = useSettingsStore((s) => s.textgenPresetNames);
    const patchRawSettings = useSettingsStore((s) => s.patchRawSettings);

    const getMainApi = useConnectionStore((s) => s.getMainApi);
    const getOaiSettings = useConnectionStore((s) => s.getOaiSettings);
    const updateOaiSettings = useConnectionStore((s) => s.updateOaiSettings);
    const getTextGenSettings = useConnectionStore((s) => s.getTextGenSettings);
    const updateTextGenSettings = useConnectionStore((s) => s.updateTextGenSettings);
    const getPromptManagerState = useConnectionStore((s) => s.getPromptManagerState);
    const togglePromptEnabled = useConnectionStore((s) => s.togglePromptEnabled);
    const movePromptOrder = useConnectionStore((s) => s.movePromptOrder);
    const updatePromptEntry = useConnectionStore((s) => s.updatePromptEntry);
    const addCustomPromptEntry = useConnectionStore((s) => s.addCustomPromptEntry);
    const removeCustomPromptEntry = useConnectionStore((s) => s.removeCustomPromptEntry);
    const selectOpenAIPreset = useConnectionStore((s) => s.selectOpenAIPreset);
    const selectTextGenPreset = useConnectionStore((s) => s.selectTextGenPreset);
    const saveCurrentOpenAIPreset = useConnectionStore((s) => s.saveCurrentOpenAIPreset);
    const deleteOpenAIPreset = useConnectionStore((s) => s.deleteOpenAIPreset);
    const importOpenAIPreset = useConnectionStore((s) => s.importOpenAIPreset);
    const exportCurrentOpenAIPreset = useConnectionStore((s) => s.exportCurrentOpenAIPreset);

    const setItemizationOpen = useGenerationStore((s) => s.setItemizationOpen);
    const showInput = useUiStore((s) => s.showInput);
    const showConfirm = useUiStore((s) => s.showConfirm);

    const [editingPromptId, setEditingPromptId] = useState<string | null>(null);
    const [addingPrompt, setAddingPrompt] = useState(false);
    const [newName, setNewName] = useState('');
    const [newRole, setNewRole] = useState<'system' | 'user' | 'assistant'>('system');
    const [newContent, setNewContent] = useState('');

    const mainApi = getMainApi();
    const oai = getOaiSettings();
    const tg = getTextGenSettings();
    const { prompts, order } = getPromptManagerState();
    const promptMap = new Map(prompts.map((p) => [p.identifier, p]));

    const handleSaveAs = async () => {
        const name = await showInput({
            title: 'Save Preset',
            message: 'Preset name',
            defaultValue: oai.preset_settings_openai || 'Custom Preset',
            okText: 'Save',
        });
        if (name?.trim()) {
            await saveCurrentOpenAIPreset(name.trim());
        }
    };

    const handleDeletePreset = async () => {
        const current = oai.preset_settings_openai;
        if (!current) return;
        const ok = await showConfirm({
            title: 'Delete Preset',
            message: `Delete preset "${current}"? This action cannot be undone.`,
            okText: 'Delete',
            danger: true,
        });
        if (ok) {
            await deleteOpenAIPreset(current);
        }
    };

    const handleImportClick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.onchange = () => {
            const file = input.files?.[0];
            if (file) void importOpenAIPreset(file);
        };
        input.click();
    };

    const handleAddCustomPrompt = () => {
        addCustomPromptEntry(newName, newRole, newContent);
        setNewName('');
        setNewRole('system');
        setNewContent('');
        setAddingPrompt(false);
    };

    return (
        <div className={styles.root}>
            {mainApi === 'openai' ? (
                <>
                    <section className={styles.section}>
                        <div className={styles.sectionHeader}>
                            <h3 className={styles.sectionHeading}>Completion Preset</h3>
                            <div className={styles.iconActions}>
                                <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={() => void saveCurrentOpenAIPreset(oai.preset_settings_openai || 'Default')}
                                    title="Save preset"
                                    aria-label="Save preset"
                                >
                                    <Save size={14} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={() => void handleSaveAs()}
                                    title="Save preset as"
                                    aria-label="Save preset as"
                                >
                                    <Plus size={14} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={handleImportClick}
                                    title="Import preset JSON"
                                    aria-label="Import preset JSON"
                                >
                                    <Upload size={14} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.iconBtn}
                                    onClick={exportCurrentOpenAIPreset}
                                    title="Export preset JSON"
                                    aria-label="Export preset JSON"
                                >
                                    <Download size={14} aria-hidden="true" />
                                </button>
                                <button
                                    type="button"
                                    className={styles.dangerIconBtn}
                                    onClick={() => void handleDeletePreset()}
                                    disabled={!oai.preset_settings_openai}
                                    title="Delete preset"
                                    aria-label="Delete preset"
                                >
                                    <Trash2 size={14} aria-hidden="true" />
                                </button>
                            </div>
                        </div>

                        <div className={styles.presetRow}>
                            <select
                                id="settings_preset_openai"
                                className={styles.select}
                                value={oai.preset_settings_openai ?? ''}
                                onChange={(e) => selectOpenAIPreset(e.target.value)}
                                aria-label="Chat Completion preset"
                            >
                                {!openaiPresetNames.includes(oai.preset_settings_openai) && (
                                    <option value={oai.preset_settings_openai || ''}>
                                        {oai.preset_settings_openai || 'Current settings'}
                                    </option>
                                )}
                                {openaiPresetNames.map((name) => (
                                    <option key={name} value={name}>
                                        {name}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </section>

                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Sampling</h3>

                        <SliderControl
                            id="openai_max_context"
                            label="Context Size (tokens)"
                            value={Number(oai.openai_max_context)}
                            min={1024}
                            max={200000}
                            step={512}
                            onChange={(v) => updateOaiSettings({ openai_max_context: v })}
                        />
                        <SliderControl
                            id="openai_max_tokens"
                            label="Max Response (tokens)"
                            value={Number(oai.openai_max_tokens)}
                            min={16}
                            max={32768}
                            step={16}
                            onChange={(v) => updateOaiSettings({ openai_max_tokens: v })}
                        />
                        <SliderControl
                            id="temp_openai"
                            label="Temperature"
                            value={Number(oai.temp)}
                            min={0}
                            max={2}
                            step={0.05}
                            onChange={(v) => updateOaiSettings({ temp: v })}
                        />

                        <label className={styles.checkboxRow}>
                            <input
                                id="stream_toggle"
                                type="checkbox"
                                checked={Boolean(oai.stream_openai)}
                                onChange={(e) => updateOaiSettings({ stream_openai: e.target.checked })}
                            />
                            <span>Streaming</span>
                        </label>

                        <label className={styles.checkboxRow}>
                            <input
                                id="openai_show_thoughts"
                                type="checkbox"
                                checked={Boolean(oai.show_thoughts)}
                                onChange={(e) => updateOaiSettings({ show_thoughts: e.target.checked })}
                            />
                            <span>Request model reasoning</span>
                        </label>

                        {!basicMode ? (
                            <>
                                <SliderControl
                                    id="top_p_openai"
                                    label="Top P"
                                    value={Number(oai.top_p)}
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    onChange={(v) => updateOaiSettings({ top_p: v })}
                                />
                                <SliderControl
                                    id="top_k_openai"
                                    label="Top K"
                                    value={Number(oai.top_k)}
                                    min={0}
                                    max={200}
                                    step={1}
                                    onChange={(v) => updateOaiSettings({ top_k: v })}
                                />
                                <SliderControl
                                    id="min_p_openai"
                                    label="Min P"
                                    value={Number(oai.min_p)}
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    onChange={(v) => updateOaiSettings({ min_p: v })}
                                />
                                <SliderControl
                                    id="freq_pen_openai"
                                    label="Frequency Penalty"
                                    value={Number(oai.frequency_penalty)}
                                    min={-2}
                                    max={2}
                                    step={0.05}
                                    onChange={(v) => updateOaiSettings({ frequency_penalty: v })}
                                />
                                <SliderControl
                                    id="pres_pen_openai"
                                    label="Presence Penalty"
                                    value={Number(oai.presence_penalty)}
                                    min={-2}
                                    max={2}
                                    step={0.05}
                                    onChange={(v) => updateOaiSettings({ presence_penalty: v })}
                                />
                                <SliderControl
                                    id="rep_pen_openai"
                                    label="Repetition Penalty"
                                    value={Number(oai.repetition_penalty)}
                                    min={1}
                                    max={2}
                                    step={0.01}
                                    onChange={(v) => updateOaiSettings({ repetition_penalty: v })}
                                />

                                <div className={styles.row2}>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Reasoning Effort</span>
                                        <select
                                            className={styles.select}
                                            value={oai.reasoning_effort ?? 'medium'}
                                            onChange={(e) =>
                                                updateOaiSettings({ reasoning_effort: e.target.value })
                                            }
                                        >
                                            <option value="auto">Auto</option>
                                            <option value="min">Minimum</option>
                                            <option value="low">Low</option>
                                            <option value="medium">Medium</option>
                                            <option value="high">High</option>
                                            <option value="max">Maximum</option>
                                        </select>
                                    </label>
                                    <label className={styles.field}>
                                        <span className={styles.label}>Seed (-1 = random)</span>
                                        <input
                                            type="number"
                                            className={styles.input}
                                            value={Number(oai.seed ?? -1)}
                                            onChange={(e) => {
                                                const v = Number(e.target.value);
                                                if (!Number.isNaN(v)) updateOaiSettings({ seed: v });
                                            }}
                                        />
                                    </label>
                                </div>
                            </>
                        ) : (
                            <p className={styles.basicNote}>
                                Basic settings view is active. Switch to advanced view in Settings for full sampler controls.
                            </p>
                        )}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHeader}>
                            <h3 className={styles.sectionHeading}>Prompts</h3>
                            <div className={styles.iconActions}>
                                <button
                                    type="button"
                                    className={styles.smallBtn}
                                    onClick={() => setItemizationOpen(true)}
                                    title="Inspect last sent prompt"
                                >
                                    <Eye size={13} aria-hidden="true" />
                                    Inspect
                                </button>
                                <button
                                    type="button"
                                    className={styles.primarySmallBtn}
                                    onClick={() => setAddingPrompt((v) => !v)}
                                >
                                    <Plus size={13} aria-hidden="true" />
                                    Add
                                </button>
                            </div>
                        </div>

                        {addingPrompt && (
                            <div className={styles.addForm}>
                                <div className={styles.row2}>
                                    <input
                                        type="text"
                                        className={styles.input}
                                        placeholder="Prompt name"
                                        value={newName}
                                        onChange={(e) => setNewName(e.target.value)}
                                    />
                                    <select
                                        className={styles.select}
                                        value={newRole}
                                        onChange={(e) =>
                                            setNewRole(e.target.value as 'system' | 'user' | 'assistant')
                                        }
                                        aria-label="Prompt role"
                                    >
                                        <option value="system">System</option>
                                        <option value="user">User</option>
                                        <option value="assistant">Assistant</option>
                                    </select>
                                </div>
                                <textarea
                                    className={styles.textarea}
                                    rows={3}
                                    placeholder="Prompt content (supports {{char}}, {{user}}, macros)"
                                    value={newContent}
                                    onChange={(e) => setNewContent(e.target.value)}
                                />
                                <div className={styles.formFooter}>
                                    <button
                                        type="button"
                                        className={styles.smallBtn}
                                        onClick={() => setAddingPrompt(false)}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        className={styles.primarySmallBtn}
                                        onClick={handleAddCustomPrompt}
                                    >
                                        Add Prompt
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className={styles.promptList}>
                            {order.map((item, idx) => {
                                const entry = promptMap.get(item.identifier);
                                if (!entry) return null;
                                const isEditing = editingPromptId === item.identifier;
                                const isCustom = !entry.marker && !entry.system_prompt;

                                return (
                                    <div
                                        key={item.identifier}
                                        className={`${styles.promptItem} ${!item.enabled ? styles.promptItemDisabled : ''}`}
                                    >
                                        <div className={styles.promptRow}>
                                            <input
                                                type="checkbox"
                                                checked={Boolean(item.enabled)}
                                                onChange={() => togglePromptEnabled(item.identifier)}
                                                aria-label={`Enable ${entry.name}`}
                                            />
                                            <div className={styles.promptNameWrap}>
                                                <span className={styles.promptName}>{entry.name}</span>
                                                <span className={styles.roleTag}>
                                                    {entry.marker ? 'marker' : entry.role}
                                                </span>
                                            </div>
                                            <div className={styles.iconActions}>
                                                <button
                                                    type="button"
                                                    className={styles.iconBtn}
                                                    disabled={idx === 0}
                                                    onClick={() => movePromptOrder(item.identifier, 'up')}
                                                    title="Move up"
                                                    aria-label={`Move ${entry.name} up`}
                                                >
                                                    <ArrowUp size={12} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    className={styles.iconBtn}
                                                    disabled={idx === order.length - 1}
                                                    onClick={() => movePromptOrder(item.identifier, 'down')}
                                                    title="Move down"
                                                    aria-label={`Move ${entry.name} down`}
                                                >
                                                    <ArrowDown size={12} aria-hidden="true" />
                                                </button>
                                                {!entry.marker && (
                                                    <button
                                                        type="button"
                                                        className={styles.iconBtn}
                                                        onClick={() =>
                                                            setEditingPromptId(isEditing ? null : item.identifier)
                                                        }
                                                        title="Edit prompt"
                                                        aria-label={`Edit ${entry.name}`}
                                                    >
                                                        <Pencil size={12} aria-hidden="true" />
                                                    </button>
                                                )}
                                                {isCustom && (
                                                    <button
                                                        type="button"
                                                        className={styles.dangerIconBtn}
                                                        onClick={() => removeCustomPromptEntry(item.identifier)}
                                                        title="Delete prompt"
                                                        aria-label={`Delete ${entry.name}`}
                                                    >
                                                        <Trash2 size={12} aria-hidden="true" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {isEditing && !entry.marker && (
                                            <div className={styles.promptEditor}>
                                                <div className={styles.row2}>
                                                    <label className={styles.field}>
                                                        <span className={styles.label}>Name</span>
                                                        <input
                                                            type="text"
                                                            className={styles.input}
                                                            value={entry.name}
                                                            onChange={(e) =>
                                                                updatePromptEntry(item.identifier, {
                                                                    name: e.target.value,
                                                                })
                                                            }
                                                        />
                                                    </label>
                                                    <label className={styles.field}>
                                                        <span className={styles.label}>Role</span>
                                                        <select
                                                            className={styles.select}
                                                            value={entry.role}
                                                            onChange={(e) =>
                                                                updatePromptEntry(item.identifier, {
                                                                    role: e.target.value as
                                                                        | 'system'
                                                                        | 'user'
                                                                        | 'assistant',
                                                                })
                                                            }
                                                        >
                                                            <option value="system">System</option>
                                                            <option value="user">User</option>
                                                            <option value="assistant">Assistant</option>
                                                        </select>
                                                    </label>
                                                </div>

                                                {isCustom && (
                                                    <div className={styles.row2}>
                                                        <label className={styles.field}>
                                                            <span className={styles.label}>Position</span>
                                                            <select
                                                                className={styles.select}
                                                                value={entry.injection_position ?? 0}
                                                                onChange={(e) =>
                                                                    updatePromptEntry(item.identifier, {
                                                                        injection_position: Number(e.target.value),
                                                                    })
                                                                }
                                                            >
                                                                <option value={0}>Relative</option>
                                                                <option value={1}>In-chat</option>
                                                            </select>
                                                        </label>
                                                        {entry.injection_position === 1 && (
                                                            <label className={styles.field}>
                                                                <span className={styles.label}>Depth</span>
                                                                <input
                                                                    type="number"
                                                                    min={0}
                                                                    className={styles.input}
                                                                    value={entry.injection_depth ?? 4}
                                                                    onChange={(e) =>
                                                                        updatePromptEntry(item.identifier, {
                                                                            injection_depth: Math.max(
                                                                                0,
                                                                                Number(e.target.value) || 0,
                                                                            ),
                                                                        })
                                                                    }
                                                                />
                                                            </label>
                                                        )}
                                                    </div>
                                                )}

                                                <textarea
                                                    className={styles.textarea}
                                                    rows={4}
                                                    value={entry.content}
                                                    onChange={(e) =>
                                                        updatePromptEntry(item.identifier, {
                                                            content: e.target.value,
                                                        })
                                                    }
                                                />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </section>
                </>
            ) : (
                <>
                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Text Completion Preset</h3>
                        <select
                            id="settings_preset_textgenerationwebui"
                            className={styles.select}
                            value={tg.preset ?? ''}
                            onChange={(e) => selectTextGenPreset(e.target.value)}
                            aria-label="Text Completion preset"
                        >
                            {!textgenPresetNames.includes(tg.preset) && (
                                <option value={tg.preset || ''}>{tg.preset || 'Default'}</option>
                            )}
                            {textgenPresetNames.map((name) => (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            ))}
                        </select>
                    </section>

                    <section className={styles.section}>
                        <h3 className={styles.sectionHeading}>Sampling</h3>

                        <SliderControl
                            id="max_context_slider"
                            label="Context Size (tokens)"
                            value={Number(rawSettings.max_context ?? 8192)}
                            min={512}
                            max={131072}
                            step={256}
                            onChange={(v) => patchRawSettings({ max_context: v })}
                        />
                        <SliderControl
                            id="amount_gen_slider"
                            label="Response Length (tokens)"
                            value={Number(rawSettings.amount_gen ?? 350)}
                            min={16}
                            max={8192}
                            step={16}
                            onChange={(v) => patchRawSettings({ amount_gen: v })}
                        />
                        <SliderControl
                            id="temp_textgen"
                            label="Temperature"
                            value={Number(tg.temp)}
                            min={0}
                            max={2}
                            step={0.05}
                            onChange={(v) => updateTextGenSettings({ temp: v })}
                        />
                        <label className={styles.checkboxRow}>
                            <input
                                type="checkbox"
                                checked={Boolean(tg.streaming)}
                                onChange={(e) => updateTextGenSettings({ streaming: e.target.checked })}
                            />
                            <span>Streaming</span>
                        </label>

                        {!basicMode && (
                            <>
                                <SliderControl
                                    id="top_p_textgen"
                                    label="Top P"
                                    value={Number(tg.top_p)}
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    onChange={(v) => updateTextGenSettings({ top_p: v })}
                                />
                                <SliderControl
                                    id="top_k_textgen"
                                    label="Top K"
                                    value={Number(tg.top_k)}
                                    min={0}
                                    max={200}
                                    step={1}
                                    onChange={(v) => updateTextGenSettings({ top_k: v })}
                                />
                                <SliderControl
                                    id="min_p_textgen"
                                    label="Min P"
                                    value={Number(tg.min_p)}
                                    min={0}
                                    max={1}
                                    step={0.01}
                                    onChange={(v) => updateTextGenSettings({ min_p: v })}
                                />
                                <SliderControl
                                    id="rep_pen_textgen"
                                    label="Repetition Penalty"
                                    value={Number(tg.rep_pen)}
                                    min={1}
                                    max={1.5}
                                    step={0.01}
                                    onChange={(v) => updateTextGenSettings({ rep_pen: v })}
                                />
                            </>
                        )}
                    </section>
                </>
            )}
        </div>
    );
}
