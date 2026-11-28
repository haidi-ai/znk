#!/usr/bin/env node
/*
 * Zero-dependency smoke test for the open-source tree.
 *
 * Runs the MCP server in demo mode (ZNK_DEMO=1), so it needs no kernel binary
 * and no license. It asserts the public contract only:
 *   - tools/list exposes exactly the 10 documented tools
 *   - demo mode reports its 3 samples
 *   - znk_adjudicate replays C01 with a real three-valued summary
 *   - cannot_judge is preserved (never folded into allow)
 *   - an unknown demo sample is refused instead of fabricated
 *
 * Usage: node mcp/test/smoke.cjs
 * Exit 0 = PASS; 1 = FAIL. The full 28-assertion selftest additionally needs
 * ZNK2_CLI + ZNK2_LICENSE_FILE and lives in mcp/test/selftest.cjs.
 */
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

const SERVER = path.join(__dirname, '..', 'server.cjs');
const TOOLS = [
  'znk_create',
  'znk_boolean',
  'znk_describe',
  'znk_import',
  'znk_export',
  'znk_adjudicate',
  'znk_adjudicate_rules',
  'znk_topology',
  'znk_capabilities',
  'znk_sketch_solve',
];

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail === undefined ? '' : `  [${detail}]`}`);
  }
}

function envelope(response) {
  const sc = response && response.result && response.result.structuredContent;
  if (sc && typeof sc === 'object') return sc;
  const content = response && response.result && Array.isArray(response.result.content)
    ? response.result.content
    : [];
  const text = content[0] && content[0].text;
  if (typeof text !== 'string') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function main() {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, ZNK_DEMO: '1', ZNK2_ALLOWED_ROOTS: '' },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const pending = new Map();
  let nextId = 1;
  let exited = false;

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const text = line.trim();
    if (!text) return;
    let message;
    try {
      message = JSON.parse(text);
    } catch {
      console.log(`  FAIL  server emitted non-JSON: ${text.slice(0, 120)}`);
      failed += 1;
      return;
    }
    const waiter = pending.get(message.id);
    if (waiter) {
      pending.delete(message.id);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    }
  });

  const timer = setTimeout(() => {
    console.log('  FAIL  smoke test timed out');
    child.kill();
    finish(1);
  }, 60_000);

  function rpc(method, params) {
    const id = nextId;
    nextId += 1;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${method} timed out`)), 20_000);
      pending.set(id, { resolve, timer: t });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  function finish(code) {
    if (exited) return;
    exited = true;
    clearTimeout(timer);
    try {
      child.stdin.end();
    } catch {
      /* already closed */
    }
    setTimeout(() => {
      console.log(`SMOKE ${failed === 0 ? 'PASS' : 'FAIL'} ${passed}/${passed + failed}`);
      if (!child.killed) child.kill();
      process.exit(code);
    }, 150);
  }

  (async () => {
    const init = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'znk-mcp-smoke', version: '0' },
    });
    check('initialize returns serverInfo', Boolean(init.result && init.result.serverInfo), JSON.stringify(init.error || ''));
    notify('notifications/initialized');

    const list = await rpc('tools/list');
    const tools = (list.result && list.result.tools) || [];
    const names = tools.map((t) => t.name);
    check('tools/list exposes exactly 10 tools', tools.length === 10, `count=${tools.length}`);
    check('tool names match the contract', TOOLS.every((n) => names.includes(n)) && names.length === new Set(names).size, names.join(','));
    check('every tool has an object inputSchema', tools.every((t) => t.inputSchema && t.inputSchema.type === 'object'));

    const caps = envelope(await rpc('tools/call', { name: 'znk_capabilities', arguments: {} }));
    check('znk_capabilities reports demo mode', Boolean(caps && caps.mode === 'demo' && caps.demo && caps.demo.enabled === true), JSON.stringify(caps && caps.mode));
    const samples = caps && caps.demo && Array.isArray(caps.demo.samples) ? caps.demo.samples : [];
    check('demo mode lists 3 samples', samples.length === 3, `samples=${samples.length}`);

    const adj = envelope(await rpc('tools/call', { name: 'znk_adjudicate', arguments: { sample: 'C01' } }));
    const rows = adj && adj.result && Array.isArray(adj.result.results) ? adj.result.results : [];
    const summary = adj && adj.result && adj.result.verdict_summary;
    check('znk_adjudicate replays C01', Boolean(adj && adj.ok === true && adj.mode === 'demo' && adj.demo && adj.demo.replay === true));
    check('replay returns verdict rows', rows.length > 0, `rows=${rows.length}`);
    check('every verdict is allow|reject|cannot_judge', rows.every((r) => ['allow', 'reject', 'cannot_judge'].includes(r.verdict)));
    check(
      'cannot_judge is preserved, not folded into allow',
      Boolean(summary) && summary.cannot_judge > 0 && summary.allow + summary.reject + summary.cannot_judge === rows.length,
      JSON.stringify(summary),
    );

    const bad = envelope(await rpc('tools/call', { name: 'znk_adjudicate', arguments: { sample: 'NOPE' } }));
    check('unknown demo sample is refused (no fabricated result)', Boolean(bad && bad.ok === false), JSON.stringify(bad && bad.error && bad.error.code));

    const unknown = await rpc('tools/call', { name: 'znk_nope', arguments: {} });
    check('unknown tool returns JSON-RPC -32602', Number(unknown.error && unknown.error.code) === -32602, JSON.stringify(unknown.error));

    finish(failed === 0 ? 0 : 1);
  })().catch((error) => {
    console.log(`  FAIL  ${error.message}`);
    failed += 1;
    finish(1);
  });
}

main();
