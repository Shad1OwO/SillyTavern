/**
 * Typed backend wrappers for SillyTavern secrets, presets, connection status/models,
 * and universal SSE/JSON LLM response extraction across Chat & Text Completion providers.
 */

import { apiFetch, apiJson, apiStream, ApiError } from '@/lib/api';

export const CHAT_COMPLETION_SOURCES = [
    { id: 'openai', label: 'OpenAI', secretKey: 'api_key_openai', modelField: 'openai_model' },
    { id: 'claude', label: 'Claude (Anthropic)', secretKey: 'api_key_claude', modelField: 'claude_model' },
    { id: 'openrouter', label: 'OpenRouter', secretKey: 'api_key_openrouter', modelField: 'openrouter_model' },
    { id: 'makersuite', label: 'Google AI Studio', secretKey: 'api_key_makersuite', modelField: 'google_model' },
    { id: 'vertexai', label: 'Google Vertex AI', secretKey: 'api_key_vertexai', modelField: 'vertexai_model' },
    { id: 'deepseek', label: 'DeepSeek', secretKey: 'api_key_deepseek', modelField: 'deepseek_model' },
    { id: 'mistralai', label: 'MistralAI', secretKey: 'api_key_mistralai', modelField: 'mistralai_model' },
    { id: 'xai', label: 'xAI (Grok)', secretKey: 'api_key_xai', modelField: 'xai_model' },
    { id: 'groq', label: 'Groq', secretKey: 'api_key_groq', modelField: 'groq_model' },
    { id: 'cohere', label: 'Cohere', secretKey: 'api_key_cohere', modelField: 'cohere_model' },
    { id: 'perplexity', label: 'Perplexity', secretKey: 'api_key_perplexity', modelField: 'perplexity_model' },
    { id: 'moonshot', label: 'Moonshot AI', secretKey: 'api_key_moonshot', modelField: 'moonshot_model' },
    { id: 'fireworks', label: 'Fireworks AI', secretKey: 'api_key_fireworks', modelField: 'fireworks_model' },
    { id: 'nanogpt', label: 'NanoGPT', secretKey: 'api_key_nanogpt', modelField: 'nanogpt_model' },
    { id: 'chutes', label: 'Chutes', secretKey: 'api_key_chutes', modelField: 'chutes_model' },
    { id: 'siliconflow', label: 'SiliconFlow', secretKey: 'api_key_siliconflow', modelField: 'siliconflow_model' },
    { id: 'minimax', label: 'MiniMax', secretKey: 'api_key_minimax', modelField: 'minimax_model' },
    { id: 'zai', label: 'Z.AI', secretKey: 'api_key_zai', modelField: 'zai_model' },
    { id: 'azure_openai', label: 'Azure OpenAI', secretKey: 'api_key_azure_openai', modelField: 'azure_openai_model' },
    { id: 'custom', label: 'Custom (OpenAI-compatible)', secretKey: 'api_key_custom', modelField: 'custom_model_id' },
] as const;

export const TEXTGEN_TYPES = [
    { id: 'ooba', label: 'Text Generation WebUI (ooba)', defaultUrl: 'http://127.0.0.1:5000', secretKey: 'api_key_ooba' },
    { id: 'koboldcpp', label: 'KoboldCpp', defaultUrl: 'http://127.0.0.1:5001', secretKey: 'api_key_koboldcpp' },
    { id: 'llamacpp', label: 'llama.cpp', defaultUrl: 'http://127.0.0.1:8080', secretKey: 'api_key_llamacpp' },
    { id: 'ollama', label: 'Ollama', defaultUrl: 'http://127.0.0.1:11434', secretKey: '' },
    { id: 'vllm', label: 'vLLM', defaultUrl: 'http://127.0.0.1:8000', secretKey: 'api_key_vllm' },
    { id: 'tabby', label: 'TabbyAPI', defaultUrl: 'http://127.0.0.1:5000', secretKey: 'api_key_tabby' },
    { id: 'aphrodite', label: 'Aphrodite', defaultUrl: 'http://127.0.0.1:2242', secretKey: 'api_key_aphrodite' },
    { id: 'openrouter', label: 'OpenRouter', defaultUrl: 'https://openrouter.ai/api', secretKey: 'api_key_openrouter' },
    { id: 'togetherai', label: 'TogetherAI', defaultUrl: 'https://api.together.xyz', secretKey: 'api_key_togetherai' },
    { id: 'featherless', label: 'Featherless', defaultUrl: 'https://api.featherless.ai', secretKey: 'api_key_featherless' },
    { id: 'generic', label: 'Generic (OpenAI-compatible)', defaultUrl: 'http://127.0.0.1:5000', secretKey: 'api_key_generic' },
] as const;

export interface SecretMetaEntry {
    id: string;
    label: string;
    value: string;
    active: boolean;
}

export type SecretStateMap = Record<string, SecretMetaEntry[] | boolean>;

export async function readSecretState(): Promise<SecretStateMap> {
    return apiJson<SecretStateMap>('/api/secrets/read', {});
}

export async function writeSecretKey(
    key: string,
    value: string,
    label = 'Default',
    activate = true,
): Promise<{ id: string }> {
    return apiJson<{ id: string }>('/api/secrets/write', { key, value, label, activate });
}

export async function deleteSecretKey(key: string, id?: string): Promise<void> {
    await apiJson<void>('/api/secrets/delete', { key, id });
}

export async function savePresetToServer(
    apiId: string,
    name: string,
    preset: Record<string, unknown>,
): Promise<{ name: string }> {
    return apiJson<{ name: string }>('/api/presets/save', { apiId, name, preset });
}

export async function deletePresetOnServer(apiId: string, name: string): Promise<void> {
    const res = await apiFetch('/api/presets/delete', {
        method: 'POST',
        body: JSON.stringify({ apiId, name }),
    });
    if (!res.ok) {
        throw new ApiError(`Failed to delete preset (${res.status})`, res.status);
    }
}

export async function restoreDefaultPreset(
    apiId: string,
    name: string,
): Promise<{ isDefault: boolean; preset: Record<string, unknown> }> {
    return apiJson<{ isDefault: boolean; preset: Record<string, unknown> }>('/api/presets/restore', {
        apiId,
        name,
    });
}

export interface ModelOption {
    id: string;
    label: string;
}

/**
 * Tests Chat Completion connection and returns available model IDs from Express.
 */
export async function checkChatCompletionStatus(payload: Record<string, unknown>): Promise<ModelOption[]> {
    const data = await apiJson<Record<string, unknown>>('/api/backends/chat-completions/status', payload);
    const list = (data?.data ?? data?.models ?? data) as unknown;
    if (!Array.isArray(list)) {
        return [];
    }
    return list
        .map((item) => {
            if (typeof item === 'string') return { id: item, label: item };
            if (item && typeof item === 'object') {
                const obj = item as { id?: string; name?: string; display_name?: string };
                const id = obj.id || obj.name || '';
                if (!id) return null;
                return { id, label: obj.display_name || obj.name || id };
            }
            return null;
        })
        .filter((x): x is ModelOption => Boolean(x));
}

/**
 * Tests Text Completion connection and returns model IDs.
 */
export async function checkTextCompletionStatus(payload: {
    api_type: string;
    api_server: string;
}): Promise<{ activeModel: string; models: ModelOption[] }> {
    const data = await apiJson<{ result?: string; data?: Array<{ id?: string; name?: string }> }>(
        '/api/backends/text-completions/status',
        payload,
    );
    const activeModel = typeof data?.result === 'string' ? data.result : '';
    const models: ModelOption[] = Array.isArray(data?.data)
        ? data.data
              .map((m) => {
                  const id = m.id || m.name || '';
                  return id ? { id, label: m.name || id } : null;
              })
              .filter((x): x is ModelOption => Boolean(x))
        : activeModel
            ? [{ id: activeModel, label: activeModel }]
            : [];
    return { activeModel, models };
}

export async function openChatCompletionGenerate(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
): Promise<Response> {
    return apiStream('/api/backends/chat-completions/generate', payload, signal);
}

export async function openTextCompletionGenerate(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
): Promise<Response> {
    return apiStream('/api/backends/text-completions/generate', payload, signal);
}

export interface ExtractedDelta {
    text: string;
    reasoning: string;
    usage?: Record<string, unknown>;
}

/**
 * Extracts streamed text & reasoning deltas across OpenAI, Claude, Gemini, DeepSeek,
 * Cohere, Ollama, LlamaCpp, and Text Completion SSE JSON packets.
 */
export function extractStreamDelta(json: Record<string, unknown>): ExtractedDelta {
    let text = '';
    let reasoning = '';
    const usage =
        json.usage && typeof json.usage === 'object' ? (json.usage as Record<string, unknown>) : undefined;

    // OpenAI / OpenRouter / DeepSeek / Custom / Text Completion choices[]
    if (Array.isArray(json.choices) && json.choices.length > 0) {
        const choice = json.choices[0] as Record<string, unknown>;
        const delta = choice.delta as Record<string, unknown> | undefined;
        if (delta && typeof delta === 'object') {
            if (typeof delta.content === 'string') text += delta.content;
            if (typeof delta.text === 'string') text += delta.text;
            if (typeof delta.reasoning_content === 'string') reasoning += delta.reasoning_content;
            if (typeof delta.reasoning === 'string') reasoning += delta.reasoning;
        }
        if (typeof choice.text === 'string') text += choice.text;
        if (typeof choice.thinking === 'string') reasoning += choice.thinking;
        const msg = choice.message as Record<string, unknown> | undefined;
        if (msg && typeof msg === 'object') {
            if (typeof msg.content === 'string') text += msg.content;
            if (typeof msg.reasoning_content === 'string') reasoning += msg.reasoning_content;
            if (typeof msg.reasoning === 'string') reasoning += msg.reasoning;
        }
        return { text, reasoning, usage };
    }

    // Claude SSE delta
    if (json.delta && typeof json.delta === 'object') {
        const delta = json.delta as Record<string, unknown>;
        if (typeof delta.text === 'string') text += delta.text;
        if (typeof delta.thinking === 'string') reasoning += delta.thinking;
        const msg = delta.message as { content?: { text?: string } } | undefined;
        if (typeof msg?.content?.text === 'string') text += msg.content.text;
        return { text, reasoning, usage };
    }

    // Gemini / Vertex AI candidates[]
    if (Array.isArray(json.candidates) && json.candidates.length > 0) {
        const cand = json.candidates[0] as { content?: { parts?: Array<{ text?: string; thought?: boolean }> } };
        for (const part of cand.content?.parts ?? []) {
            if (typeof part.text !== 'string') continue;
            if (part.thought) reasoning += part.text;
            else text += part.text;
        }
        return { text, reasoning, usage };
    }

    // LlamaCpp / Ollama / NovelAI
    if (typeof json.content === 'string') text += json.content;
    if (typeof json.response === 'string') text += json.response;
    if (typeof json.token === 'string') text += json.token;

    return { text, reasoning, usage };
}

/**
 * Extracts complete reply text, reasoning, and token usage from a non-streaming JSON response.
 */
export function extractNonStreamingReply(json: Record<string, unknown>): ExtractedDelta {
    // OpenAI / Custom / OpenRouter / DeepSeek / Text Completion
    if (Array.isArray(json.choices) && json.choices.length > 0) {
        return extractStreamDelta(json);
    }

    // Claude messages response: content: [{ type: 'thinking', thinking }, { type: 'text', text }]
    if (Array.isArray(json.content)) {
        let text = '';
        let reasoning = '';
        for (const block of json.content as Array<{ type?: string; text?: string; thinking?: string }>) {
            if (block.type === 'thinking' && typeof block.thinking === 'string') {
                reasoning += block.thinking;
            } else if (block.type === 'text' && typeof block.text === 'string') {
                text += block.text;
            }
        }
        return {
            text,
            reasoning,
            usage: json.usage && typeof json.usage === 'object' ? (json.usage as Record<string, unknown>) : undefined,
        };
    }

    // KoboldAI results[]
    if (Array.isArray(json.results) && json.results.length > 0) {
        const first = json.results[0] as { text?: string };
        return { text: String(first?.text ?? ''), reasoning: '' };
    }

    return extractStreamDelta(json);
}
