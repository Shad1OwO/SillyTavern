/**
 * TypeScript port of SillyTavern's EventSourceStream (public/scripts/sse-stream.js).
 * Preserves 1.20.1 stream-close truncation safety (complete JSON without final blank line,
 * [DONE] without trailing newline, and dropping truncated JSON on abrupt disconnect).
 */

export interface ParsedSseEvent {
    type: string;
    data: string;
    lastEventId: string;
}

export class EventSourceStream {
    readonly readable: ReadableStream<ParsedSseEvent>;
    readonly writable: WritableStream<BufferSource>;

    constructor() {
        const decoder = new TextDecoderStream('utf-8');
        let streamBuffer = '';
        let lastEventId = '';

        const processChunk = (
            controller: TransformStreamDefaultController<ParsedSseEvent>,
            isFinal = false,
        ) => {
            const events = streamBuffer.split(/\r\n\r\n|\r\r|\n\n/g);
            if (events.length === 0) return;

            streamBuffer = events.pop() ?? '';
            if (isFinal && streamBuffer) {
                events.push(streamBuffer);
                streamBuffer = '';
            }

            for (const eventChunk of events) {
                let eventType = '';
                const lines = eventChunk.split(/\n|\r|\r\n/g);
                let eventData = '';

                for (const line of lines) {
                    const lineMatch = /([^:]+)(?:: ?(.*))?/.exec(line);
                    if (!lineMatch) continue;
                    const field = lineMatch[1];
                    const value = lineMatch[2] ?? '';

                    switch (field) {
                        case 'event':
                            eventType = value;
                            break;
                        case 'data':
                            eventData += `${value}\n`;
                            break;
                        case 'id':
                            if (!value.includes('\0')) {
                                lastEventId = value;
                            }
                            break;
                    }
                }

                if (eventData === '') continue;

                if (eventData[eventData.length - 1] === '\n') {
                    eventData = eventData.slice(0, -1);
                }

                // A proxy may strip the final blank line, or the stream may cut mid-JSON.
                if (isFinal && eventData !== '[DONE]') {
                    try {
                        JSON.parse(eventData);
                    } catch {
                        continue;
                    }
                }

                controller.enqueue({
                    type: eventType || 'message',
                    data: eventData,
                    lastEventId,
                });
            }
        };

        const sseStream = new TransformStream<string, ParsedSseEvent>({
            transform(chunk, controller) {
                streamBuffer += chunk;
                processChunk(controller, false);
            },
            flush(controller) {
                processChunk(controller, true);
            },
        });

        decoder.readable.pipeThrough(sseStream);
        this.readable = sseStream.readable;
        this.writable = decoder.writable;
    }
}

/**
 * Iterates parsed SSE events from a streaming Fetch Response.
 */
export async function* readSseStream(
    response: Response,
    signal?: AbortSignal,
): AsyncGenerator<ParsedSseEvent, void, void> {
    if (!response.body) {
        return;
    }

    const eventStream = new EventSourceStream();
    const reader = response.body.pipeThrough(eventStream).getReader();

    const onAbort = () => {
        void reader.cancel().catch(() => {});
    };

    if (signal) {
        if (signal.aborted) {
            await reader.cancel().catch(() => {});
            return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) yield value;
        }
    } finally {
        if (signal) {
            signal.removeEventListener('abort', onAbort);
        }
        reader.releaseLock();
    }
}
