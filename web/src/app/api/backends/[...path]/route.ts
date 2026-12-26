import { NextRequest } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const backendUrl = (process.env.ST_BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');

async function forwardStreamingRequest(
    request: NextRequest,
    context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
    const { path } = await context.params;
    const targetPath = `/api/backends/${path.join('/')}`;
    const search = request.nextUrl.search || '';
    const targetUrl = `${backendUrl}${targetPath}${search}`;

    const forwardedHeaders = new Headers();
    for (const key of ['content-type', 'cookie', 'x-csrf-token', 'authorization', 'accept']) {
        const value = request.headers.get(key);
        if (value) {
            forwardedHeaders.set(key, value);
        }
    }

    const method = request.method.toUpperCase();
    const hasBody = !['GET', 'HEAD'].includes(method);
    const body = hasBody ? await request.arrayBuffer() : undefined;

    const upstream = await fetch(targetUrl, {
        method,
        headers: forwardedHeaders,
        body: body && body.byteLength > 0 ? body : undefined,
        signal: request.signal,
        cache: 'no-store',
    });

    const responseHeaders = new Headers();
    const contentType = upstream.headers.get('content-type');
    if (contentType) {
        responseHeaders.set('content-type', contentType);
    }
    const setCookie = upstream.headers.get('set-cookie');
    if (setCookie) {
        responseHeaders.set('set-cookie', setCookie);
    }
    responseHeaders.set('cache-control', 'no-cache, no-transform');
    responseHeaders.set('x-accel-buffering', 'no');

    return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: responseHeaders,
    });
}

export async function GET(
    request: NextRequest,
    context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
    return forwardStreamingRequest(request, context);
}

export async function POST(
    request: NextRequest,
    context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
    return forwardStreamingRequest(request, context);
}
