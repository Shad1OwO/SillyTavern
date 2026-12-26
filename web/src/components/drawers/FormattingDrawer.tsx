'use client';

import { useChatStore } from '@/stores/useChatStore';
import { useConnectionStore } from '@/stores/useConnectionStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import styles from './FormattingDrawer.module.css';

export function FormattingDrawer() {
    const powerUser = useSettingsStore((s) => s.powerUser);
    const instructTemplates = useSettingsStore((s) => s.instructTemplates);
    const contextTemplates = useSettingsStore((s) => s.contextTemplates);
    const syspromptTemplates = useSettingsStore((s) => s.syspromptTemplates);
    const reasoningTemplates = useSettingsStore((s) => s.reasoningTemplates);

    const setFormattingTemplate = useConnectionStore((s) => s.setFormattingTemplate);
    const setInstructEnabled = useConnectionStore((s) => s.setInstructEnabled);

    const chatMode = useChatStore((s) => s.mode);
    const chatId = useChatStore((s) => s.chatId);
    const metadata = useChatStore((s) => s.metadata);
    const updateMetadata = useChatStore((s) => s.updateMetadata);

    const instructCfg = (powerUser.instruct as { enabled?: boolean; preset?: string } | undefined) ?? {};
    const contextCfg = (powerUser.context as { preset?: string } | undefined) ?? {};
    const syspromptCfg = (powerUser.sysprompt as { enabled?: boolean; name?: string } | undefined) ?? {};
    const reasoningCfg = (powerUser.reasoning as { name?: string } | undefined) ?? {};

    const selectedInstruct = instructTemplates.find((t) => String(t.name ?? '') === (instructCfg.preset ?? '')) as
        | { input_sequence?: string; output_sequence?: string; system_sequence?: string }
        | undefined;
    const selectedSysprompt = syspromptTemplates.find((t) => String(t.name ?? '') === (syspromptCfg.name ?? '')) as
        | { content?: string }
        | undefined;

    return (
        <div className={styles.root}>
            <section className={styles.section}>
                <div className={styles.sectionHeader}>
                    <h3 className={styles.sectionHeading}>Author&apos;s Note</h3>
                    {chatId && <span className={styles.chatTag}>{chatId}</span>}
                </div>

                {chatMode === 'welcome' ? (
                    <p className={styles.emptyHint}>Open a chat to configure its Author&apos;s Note.</p>
                ) : (
                    <>
                        <label className={styles.field}>
                            <span className={styles.label}>Prompt</span>
                            <textarea
                                id="extension_floating_prompt"
                                className={styles.textarea}
                                rows={4}
                                placeholder="Injected into chat history at the configured depth"
                                value={metadata.note_prompt ?? ''}
                                onChange={(e) => void updateMetadata({ note_prompt: e.target.value })}
                            />
                        </label>

                        <div className={styles.row2}>
                            <label className={styles.field}>
                                <span className={styles.label}>Depth</span>
                                <input
                                    id="extension_floating_depth"
                                    type="number"
                                    min={0}
                                    className={styles.input}
                                    value={typeof metadata.note_depth === 'number' ? metadata.note_depth : 4}
                                    onChange={(e) => {
                                        const val = Math.max(0, Number(e.target.value) || 0);
                                        void updateMetadata({ note_depth: val });
                                    }}
                                />
                            </label>
                            <label className={styles.field}>
                                <span className={styles.label}>Role</span>
                                <select
                                    id="extension_floating_role"
                                    className={styles.select}
                                    value={metadata.note_role ?? 0}
                                    onChange={(e) =>
                                        void updateMetadata({ note_role: Number(e.target.value) })
                                    }
                                >
                                    <option value={0}>System</option>
                                    <option value={1}>User</option>
                                    <option value={2}>Assistant</option>
                                </select>
                            </label>
                        </div>
                    </>
                )}
            </section>

            <section className={styles.section}>
                <h3 className={styles.sectionHeading}>Instruct Mode</h3>
                <label className={styles.checkboxRow}>
                    <input
                        id="instruct_enabled"
                        type="checkbox"
                        checked={Boolean(instructCfg.enabled)}
                        onChange={(e) => setInstructEnabled(e.target.checked)}
                    />
                    <span>Enabled (Text Completion)</span>
                </label>

                <label className={styles.field}>
                    <span className={styles.label}>Instruct Template ({instructTemplates.length})</span>
                    <select
                        id="instruct_presets"
                        className={styles.select}
                        value={instructCfg.preset ?? ''}
                        onChange={(e) => setFormattingTemplate('instruct', e.target.value)}
                    >
                        {!instructCfg.preset && <option value="">Default</option>}
                        {instructTemplates.map((tpl) => {
                            const name = String(tpl.name ?? '');
                            return (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            );
                        })}
                    </select>
                </label>

                {selectedInstruct && (
                    <pre className={styles.previewBox}>
                        {[
                            selectedInstruct.system_sequence ? `System: ${JSON.stringify(selectedInstruct.system_sequence)}` : '',
                            selectedInstruct.input_sequence ? `Input: ${JSON.stringify(selectedInstruct.input_sequence)}` : '',
                            selectedInstruct.output_sequence ? `Output: ${JSON.stringify(selectedInstruct.output_sequence)}` : '',
                        ]
                            .filter(Boolean)
                            .join('\n') || '(empty sequences)'}
                    </pre>
                )}
            </section>

            <section className={styles.section}>
                <h3 className={styles.sectionHeading}>Context &amp; System Prompt</h3>

                <label className={styles.field}>
                    <span className={styles.label}>Context Template ({contextTemplates.length})</span>
                    <select
                        id="context_presets"
                        className={styles.select}
                        value={contextCfg.preset ?? ''}
                        onChange={(e) => setFormattingTemplate('context', e.target.value)}
                    >
                        {!contextCfg.preset && <option value="">Default</option>}
                        {contextTemplates.map((tpl) => {
                            const name = String(tpl.name ?? '');
                            return (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            );
                        })}
                    </select>
                </label>

                <label className={styles.field}>
                    <span className={styles.label}>System Prompt ({syspromptTemplates.length})</span>
                    <select
                        id="sysprompt_select"
                        className={styles.select}
                        value={syspromptCfg.enabled ? (syspromptCfg.name ?? '') : ''}
                        onChange={(e) => setFormattingTemplate('sysprompt', e.target.value)}
                    >
                        <option value="">None</option>
                        {syspromptTemplates.map((tpl) => {
                            const name = String(tpl.name ?? '');
                            return (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            );
                        })}
                    </select>
                </label>

                {syspromptCfg.enabled && selectedSysprompt?.content && (
                    <pre className={styles.previewBox}>{selectedSysprompt.content}</pre>
                )}

                <label className={styles.field}>
                    <span className={styles.label}>Reasoning Formatting ({reasoningTemplates.length})</span>
                    <select
                        id="reasoning_select"
                        className={styles.select}
                        value={reasoningCfg.name ?? ''}
                        onChange={(e) => setFormattingTemplate('reasoning', e.target.value)}
                    >
                        {!reasoningCfg.name && <option value="">Default</option>}
                        {reasoningTemplates.map((tpl) => {
                            const name = String(tpl.name ?? '');
                            return (
                                <option key={name} value={name}>
                                    {name}
                                </option>
                            );
                        })}
                    </select>
                </label>
            </section>
        </div>
    );
}
