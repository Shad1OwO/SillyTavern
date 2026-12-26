import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { serverDirectory } from '../server-directory.js';
import { color } from '../util.js';

/**
 * Installs the web dependencies (including build tooling) and builds the Next.js frontend.
 * @param {string} webDir Path to the Next.js app directory
 */
function buildNextUi(webDir) {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const options = { cwd: webDir, stdio: 'inherit', shell: process.platform === 'win32' };

    console.log(color.yellow('Next.js UI build not found. Building it now, this can take a few minutes...'));
    if (!fs.existsSync(path.join(webDir, 'node_modules'))) {
        // The build tooling is a dev dependency; `--include=dev` installs it whatever NODE_ENV says.
        spawnSync(npm, ['install', '--no-audit', '--no-fund', '--include=dev'], options);
    }

    // `next build` fails on NODE_ENV=development, so it must not inherit one. Windows environment
    // names are case-insensitive, so every spelling is removed.
    const buildEnv = { ...process.env };
    for (const key of Object.keys(buildEnv)) {
        if (key.toUpperCase() === 'NODE_ENV') {
            delete buildEnv[key];
        }
    }
    spawnSync(npm, ['run', 'build'], { ...options, env: buildEnv });
}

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
        buildNextUi(webDir);
        if (!fs.existsSync(buildMarker)) {
            throw new Error('Next.js production build not found and the automatic build failed. Run "npm run build:web" and check the output above.');
        }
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
