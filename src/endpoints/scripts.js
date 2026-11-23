import fs from 'node:fs';
import path from 'node:path';

import express from 'express';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';

/**
 * Dedicated JavaScript scripts storage. Scripts are NOT lorebooks: they are
 * standalone sandboxed JS programs with keyword triggers, stored one JSON
 * file per script in the user's scripts directory.
 */
export const router = express.Router();

/**
 * Reads all scripts for the requesting user.
 * @param {import('../users.js').UserDirectoryList} directories User directories
 * @returns {any[]} Script objects
 */
function readAllScripts(directories) {
    const dir = directories.scripts;
    if (!fs.existsSync(dir)) {
        return [];
    }
    const scripts = [];
    for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!file.isFile() || path.extname(file.name).toLowerCase() !== '.json') {
            continue;
        }
        try {
            const parsed = JSON.parse(fs.readFileSync(path.join(dir, file.name), 'utf8'));
            if (parsed && typeof parsed === 'object' && typeof parsed.code === 'string') {
                scripts.push(parsed);
            }
        } catch (err) {
            console.warn(`Error reading script ${file.name}:`, err);
        }
    }
    scripts.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
    return scripts;
}

router.post('/list', (request, response) => {
    try {
        const scripts = readAllScripts(request.user.directories);
        return response.send(scripts.map(s => ({ name: s.name, enabled: s.enabled !== false })));
    } catch (err) {
        console.error(err);
        return response.sendStatus(500);
    }
});

router.post('/all', (request, response) => {
    try {
        return response.send(readAllScripts(request.user.directories));
    } catch (err) {
        console.error(err);
        return response.sendStatus(500);
    }
});

router.post('/get', (request, response) => {
    const name = sanitize(String(request.body?.name ?? ''));
    if (!name) {
        return response.sendStatus(400);
    }
    const file = path.join(request.user.directories.scripts, `${name}.json`);
    if (!fs.existsSync(file)) {
        return response.sendStatus(404);
    }
    try {
        return response.send(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (err) {
        console.error(err);
        return response.sendStatus(500);
    }
});

router.post('/save', (request, response) => {
    const data = request.body?.data;
    const name = sanitize(String(request.body?.name ?? data?.name ?? ''));
    if (!name || !data || typeof data !== 'object' || typeof data.code !== 'string') {
        return response.sendStatus(400);
    }
    try {
        const dir = request.user.directories.scripts;
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${name}.json`);
        writeFileAtomicSync(file, JSON.stringify({ ...data, name }, null, 4));
        return response.send({ name });
    } catch (err) {
        console.error(err);
        return response.sendStatus(500);
    }
});

router.post('/delete', (request, response) => {
    const name = sanitize(String(request.body?.name ?? ''));
    if (!name) {
        return response.sendStatus(400);
    }
    const file = path.join(request.user.directories.scripts, `${name}.json`);
    if (!fs.existsSync(file)) {
        return response.sendStatus(404);
    }
    try {
        fs.unlinkSync(file);
        return response.sendStatus(200);
    } catch (err) {
        console.error(err);
        return response.sendStatus(500);
    }
});
