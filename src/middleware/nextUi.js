import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { serverDirectory } from '../server-directory.js';
import { color } from '../util.js';

/**
 * Lazily prepares the Next.js frontend app located in `web/` so Express can serve
 * `/`, `/login`, and `/_next/*` on the same port as all SillyTavern backend APIs.
 *
 * @param {object} [options] Options for mounting Next.js
 * @param {boolean} [options.dev=false] Run Next.js in dev mode instead of serving `web/.next`
 * @returns {Promise<{ handle: import('express').RequestHandler, close: () => Promise<void> }>}
 */
export async function createNextUiAdapter({ dev = false } = {}) {
    const webDir = path.join(serverDirectory, 'web');
    const buildMarker = path.join(webDir, '.next', 'BUILD_ID');

    if (!fs.existsSync(webDir)) {
        throw new Error(`Next.js frontend directory not found at ${webDir}`);
    }

    if (!dev && !fs.existsSync(buildMarker)) {
        throw new Error('Next.js production build not found. Run "npm run build:web" first, or start Next.js in dev mode with "npm run dev:web".');
    }

    const webRequire = createRequire(path.join(webDir, 'package.json'));
    const nextModule = webRequire('next');
    const nextFactory = typeof nextModule === 'function' ? nextModule : nextModule.default;

    console.log(color.cyan(`Preparing Next.js UI (${dev ? 'dev' : 'production'}) from ${webDir}...`));
    const nextApp = nextFactory({ dev, dir: webDir });
    await nextApp.prepare();
    const requestHandler = nextApp.getRequestHandler();

    /** @type {import('express').RequestHandler} */
    const handle = (req, res, next) => {
        requestHandler(req, res).catch(next);
    };

    return {
        handle,
        close: async () => {
            if (typeof nextApp.close === 'function') {
                await nextApp.close();
            }
        },
    };
}
