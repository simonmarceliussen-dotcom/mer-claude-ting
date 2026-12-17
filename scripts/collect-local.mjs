#!/usr/bin/env node
/**
 * Adds the token usage of Claude Code sessions that run on this computer.
 *
 *   node scripts/collect-local.mjs            add new snapshots to usage/snapshots.jsonl
 *   node scripts/collect-local.mjs --push     also pull, rebuild the card, commit and push
 *   node scripts/collect-local.mjs --dry-run  only print what it found
 *
 * Claude Code keeps a log of every session in ~/.claude/projects (or
 * $CLAUDE_CONFIG_DIR/projects, or ~/.config/claude/projects). This reads the
 * token counts in those logs and nothing else: no prompts and no replies.
 * It writes one snapshot per session per day, with the session's running
 * totals per model at that day's last message, so running it again never
 * counts anything twice. Cloud sessions are skipped, because the cloud update
 * counts those.
 *
 * Costs use Anthropic's list prices for the API (PRICES below). A model that
 * is not in the list still counts its tokens, but not a cost.
 *
 * With --push it can run unattended, for example every Saturday. If the cloud
 * update pushes while it runs, it starts over from the newest version, so the
 * two never have to merge.
 *
 * Options: --dir <path> reads logs from another folder, --include-remote also
 * counts cloud transcripts (only for testing).
 *
 * No dependencies. Node 18 or newer.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOTS = path.join(ROOT, 'usage', 'snapshots.jsonl');
const CONFIG = path.join(ROOT, 'usage', 'config.json');
const GENERATED = ['usage', 'cards', 'README.md'];

// Dollars per million tokens: input, output, 5-minute cache write, 1-hour
// cache write, cache read. Anthropic's list prices, November 2026. They match
// the costs Claude Code itself reports for Opus 5.5 and Haiku 5.5 exactly.
const PRICES = {
  'claude-fable-5-2': [8, 40, 10, 16, 0.2],
  'claude-opus-5-5': [4, 20, 5, 8, 0.2],
  'claude-sonnet-5-5': [2, 10, 2.5, 4, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.125, 0.2, 0.01],
};
const WEB_SEARCH_USD = 0.01;

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function options() {
  const args = process.argv.slice(2);
  const value = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? null : args[i + 1];
  };
  return {
    push: args.includes('--push'),
    dryRun: args.includes('--dry-run'),
    includeRemote: args.includes('--include-remote'),
    dir: value('--dir'),
  };
}

function logDirs(override) {
  if (override) return fs.existsSync(override) ? [path.resolve(override)] : fail(`no such folder: ${override}`);
  const dirs = [];
  for (const d of (process.env.CLAUDE_CONFIG_DIR || '').split(',')) if (d.trim()) dirs.push(path.join(d.trim(), 'projects'));
  dirs.push(path.join(os.homedir(), '.config', 'claude', 'projects'));
  dirs.push(path.join(os.homedir(), '.claude', 'projects'));
  return [...new Set(dirs.map((d) => path.resolve(d)))].filter((d) => fs.existsSync(d));
}

function* logFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* logFiles(full);
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) yield full;
  }
}

const bareModel = (id) => id.replace(/\[.*\]$/, '');

function costOf(model, u) {
  const p = PRICES[model];
  const searches = (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
  if (!p) return searches * WEB_SEARCH_USD;
  const write = u.cache_creation_input_tokens || 0;
  const write1h = Math.min(write, (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0);
  const tokens = (u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] + (write - write1h) * p[2]
    + write1h * p[3] + (u.cache_read_input_tokens || 0) * p[4];
  return tokens / 1e6 + searches * WEB_SEARCH_USD;
}

/** Reads every API call in the logs once, keyed by message and request id. */
async function readCalls(dirs, includeRemote) {
  const calls = new Map();
  let remoteSkipped = 0;
  for (const dir of dirs) {
    for (const file of logFiles(dir)) {
      const lines = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.includes('"usage"')) continue;
        let d;
        try {
          d = JSON.parse(line);
        } catch {
          continue;
        }
        const m = d.message;
        if (d.type !== 'assistant' || !m || !m.usage || !m.model || m.model === '<synthetic>' || !d.sessionId || !d.timestamp) continue;
        if (!includeRemote && typeof d.entrypoint === 'string' && d.entrypoint.startsWith('remote')) {
          remoteSkipped += 1;
          continue;
        }
        const key = `${m.id || ''}:${d.requestId || ''}:${m.id || d.requestId ? '' : d.uuid}`;
        const prev = calls.get(key);
        if (prev && (prev.usage.output_tokens || 0) >= (m.usage.output_tokens || 0)) continue;
        calls.set(key, { session: d.sessionId, at: d.timestamp, model: bareModel(m.model), usage: m.usage });
      }
    }
  }
  return { calls: [...calls.values()], remoteSkipped };
}

/** One snapshot per session per day: running totals per model at the day's last call. */
function snapshotsFrom(calls, timeZone) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const bySession = new Map();
  for (const c of calls) {
    if (!bySession.has(c.session)) bySession.set(c.session, []);
    bySession.get(c.session).push(c);
  }
  const out = [];
  const unknown = new Set();
  for (const [session, list] of bySession) {
    list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const totals = {};
    const since = list[0].at;
    list.forEach((c, i) => {
      if (!PRICES[c.model]) unknown.add(c.model);
      const t = totals[c.model] || (totals[c.model] = {
        inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, costUSD: 0,
      });
      t.inputTokens += c.usage.input_tokens || 0;
      t.outputTokens += c.usage.output_tokens || 0;
      t.cacheCreationInputTokens += c.usage.cache_creation_input_tokens || 0;
      t.cacheReadInputTokens += c.usage.cache_read_input_tokens || 0;
      t.costUSD += costOf(c.model, c.usage);
      const next = list[i + 1];
      if (!next || day.format(new Date(next.at)) !== day.format(new Date(c.at))) {
        const models = {};
        for (const [id, v] of Object.entries(totals)) models[id] = { ...v, costUSD: Math.round(v.costUSD * 1e7) / 1e7 };
        out.push({ session: `local:${session}`, since, at: c.at, models });
      }
    });
  }
  return { snapshots: out, unknown: [...unknown] };
}

/** Reads the logs and appends the snapshots that usage/snapshots.jsonl does not have yet. */
async function collect(opt, timeZone, dirs, report) {
  const { calls, remoteSkipped } = await readCalls(dirs, opt.includeRemote);
  const { snapshots, unknown } = snapshotsFrom(calls, timeZone);
  if (report) {
    const sessions = new Set(snapshots.map((s) => s.session));
    const tokens = calls.reduce((a, c) => a + (c.usage.input_tokens || 0) + (c.usage.output_tokens || 0)
      + (c.usage.cache_creation_input_tokens || 0) + (c.usage.cache_read_input_tokens || 0), 0);
    console.log(`found ${calls.length} API calls in ${sessions.size} local sessions, ${new Intl.NumberFormat('en-US').format(tokens)} tokens`);
    if (remoteSkipped) console.log(`skipped ${remoteSkipped} lines from cloud sessions (the cloud update counts those)`);
    if (unknown.length) console.log(`no price known for ${unknown.join(', ')}: tokens counted, cost not`);
  }
  const existing = fs.existsSync(SNAPSHOTS) ? fs.readFileSync(SNAPSHOTS, 'utf8') : '';
  const seen = new Set(existing.split('\n').filter((l) => l.trim()).map((l) => {
    try {
      const o = JSON.parse(l);
      return `${o.session}|${o.usage ? 'usage' : 'models'}|${new Date(o.at).getTime()}`;
    } catch {
      return '';
    }
  }));
  const fresh = snapshots.filter((s) => !seen.has(`${s.session}|models|${new Date(s.at).getTime()}`));
  if (opt.dryRun) {
    for (const s of fresh) console.log(JSON.stringify(s));
    console.log(`${fresh.length} new snapshots (dry run, nothing written)`);
    return;
  }
  if (fresh.length) {
    const sep = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.appendFileSync(SNAPSHOTS, sep + fresh.map((s) => `${JSON.stringify(s)}\n`).join(''));
  }
  console.log(`added ${fresh.length} new snapshots`);
}

function git(args, capture = false) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
}

/** Rebuilds the card and pushes it. If main moved meanwhile, starts over from it. */
async function publish(again) {
  for (let attempt = 1; ; attempt += 1) {
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')], { cwd: ROOT, stdio: 'inherit' });
    git(['add', '--', ...GENERATED]);
    if (!git(['status', '--porcelain', '--', ...GENERATED], true).trim()) {
      console.log('nothing changed, nothing to push');
      return;
    }
    git(['commit', '--quiet', '-m', 'Update token usage from this computer', '--', ...GENERATED]);
    try {
      git(['push', '--quiet'], true);
      console.log('pushed: the card on GitHub now includes this computer');
      return;
    } catch (e) {
      if (attempt >= 3) throw new Error(`push failed three times: ${String(e.stderr || e.message).trim()}`);
      console.log('main moved while this ran, so starting over from the newest version');
      git(['fetch', '--quiet', 'origin']);
      git(['reset', '--quiet', '--keep', '@{u}']);
      await again();
    }
  }
}

async function main() {
  const opt = options();
  const timeZone = (fs.existsSync(CONFIG) && JSON.parse(fs.readFileSync(CONFIG, 'utf8')).timezone) || 'Europe/Oslo';
  const dirs = logDirs(opt.dir);
  if (!dirs.length) fail('found no Claude Code logs on this computer (looked for ~/.claude/projects and ~/.config/claude/projects)');
  if (opt.push && !opt.dryRun) git(['pull', '--rebase', '--autostash', '--quiet']);
  await collect(opt, timeZone, dirs, true);
  if (opt.push && !opt.dryRun) await publish(() => collect(opt, timeZone, dirs, false));
}

main().catch((e) => fail(e.message));
