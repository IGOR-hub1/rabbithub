'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../public/player-animes.html'), 'utf8');
const start = html.indexOf('            var watchdogTimer = null;');
const end = html.indexOf('            function attachCommonEvents(){', start);
assert.ok(start >= 0 && end > start);
const watchdogCode = html.slice(start, end);

function setup(hls) {
    let now = 1000;
    let nextId = 1;
    let failures = 0;
    const timers = new Map();
    const video = { currentTime: 42, paused: false, seeking: false, isConnected: true };
    const context = vm.createContext({
        video,
        window: { _currentHls: hls || null },
        Date: { now: () => now },
        resumeDecisionPending: false,
        refreshingSources: false,
        handleSourceFailure: () => { failures++; },
        setTimeout(callback, delay) {
            const id = nextId++;
            timers.set(id, { callback, at: now + delay });
            return id;
        },
        clearTimeout(id) { timers.delete(id); }
    });
    vm.runInContext(watchdogCode, context);
    function advance(ms) {
        const target = now + ms;
        while (true) {
            const due = [...timers.entries()].filter(([, timer]) => timer.at <= target)
                .sort((a, b) => a[1].at - b[1].at)[0];
            if (!due) break;
            now = due[1].at;
            timers.delete(due[0]);
            due[1].callback();
        }
        now = target;
    }
    return { context, video, timers, advance, failures: () => failures };
}

test('esperas repetidas não reiniciam a contagem nem recarregam o vídeo', () => {
    const state = setup();
    state.context.armWatchdog();
    state.advance(5000);
    state.context.armWatchdog();
    assert.equal(state.timers.size, 1);
    state.advance(24000);
    assert.equal(state.failures(), 0);
    state.advance(1000);
    assert.equal(state.failures(), 1);
    assert.equal(state.timers.size, 0);
});

test('avanço do episódio cancela a recuperação', () => {
    const state = setup();
    state.context.armWatchdog();
    state.video.currentTime = 43;
    state.advance(30000);
    assert.equal(state.failures(), 0);
    assert.equal(state.timers.size, 0);
});

test('HLS retoma a busca uma vez sem reiniciar o decodificador', () => {
    let starts = 0;
    let mediaResets = 0;
    const hls = {
        startLoad() { starts++; },
        recoverMediaError() { mediaResets++; }
    };
    const state = setup(hls);
    state.context.armWatchdog();
    state.advance(20000);
    assert.equal(starts, 1);
    assert.equal(mediaResets, 0);
    assert.equal(state.failures(), 0);
});
