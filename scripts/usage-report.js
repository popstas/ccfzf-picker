#!/usr/bin/env node
/**
 * Отчёт по журналу использования фич (`~/.config/ccfzf-picker/usage.jsonl`):
 *
 *   node scripts/usage-report.js [--days 30] [--ui ui.json] [--config config.yaml] <usage.jsonl>...
 *
 * Файлы с разных машин складываются. Каталог фич — frontend-src/features.js.
 */
const fs = require('node:fs');
const Features = require('../frontend-src/features');
const Panels = require('../frontend-src/picker-panels');

const pad = n => String(n).padStart(2, '0');
const localDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

function parseLog(texts) {
  const entries = [];
  let broken = 0;
  for (const line of texts.flatMap(t => t.split('\n'))) {
    if (!line.trim()) continue;
    let e = null;
    try { e = JSON.parse(line); } catch { /* недописанная строка — считается ниже */ }
    if (typeof e?.id === 'string' && /^\d{4}-\d\d-\d\d/.test(e.t)) entries.push(e);
    else broken++;
  }
  return { entries, broken };
}

/**
 * Булевы значения названных ключей `config.yaml`. Не разбор YAML: в конфиге
 * адреса и доступы, и ничего, кроме `true`/`false` у ключей из списка, отсюда
 * выйти не должно. Зависимостей у репозитория нет.
 */
function configFlags(text) {
  const out = {};
  const path = [];
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^( *)([A-Za-z][A-Za-z0-9_]*):[ \t]*([^#]*?)[ \t]*(?:#.*)?$/);
    if (!m) continue;
    while (path.length && path.at(-1).depth >= m[1].length) path.pop();
    path.push({ depth: m[1].length, key: m[2] });
    const name = path.map(p => p.key).join('.');
    if (Features.CONFIG_FLAGS.includes(name) && /^(true|false)$/i.test(m[3])) out[name] = m[3].toLowerCase();
  }
  return out;
}

function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)));
  return rows.map(r => r.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd());
}

/** Панели списка: только ключи каталога — чужие строки из ui.json в вывод не идут. */
function panelTable(ui) {
  const known = Panels.knownPanelsFor();
  // Свои панели `panelRows` ставит первыми, дальше — незнакомые ключи из файла.
  const states = layout => Panels.panelRows(ui, layout).slice(0, known.length)
    .map(p => (p.hidden ? 'hidden' : p.collapsed ? 'collapsed' : 'open'));
  const [narrow, wide] = ['narrow', 'wide'].map(states);
  return table([['  panel', 'narrow', 'wide'], ...known.map((p, i) => [`  ${p.label}`, narrow[i], wide[i]])]);
}

function passive(ui, config) {
  const onOff = v => (v ? 'on' : 'off');
  const out = ['', 'Passive features (on or off; their use is not counted):'];
  if (!ui) out.push('ui.json: not given (--ui)');
  else {
    const rows = Object.entries(Features.TOGGLES).map(([key, label]) => {
      const t = ui.toggles?.[key];
      return [`  ${label}`, t === undefined ? 'default' : onOff(typeof t === 'boolean' ? t : t.list === true)];
    });
    rows.push(['  tree view', onOff(ui.tree === true)], ['  wide view', onOff(ui.fullscreen === true)],
      ['  pin always', onOff(ui.pin === 'always')]);
    out.push('ui.json:', ...table(rows), ...panelTable(ui));
  }
  if (config === undefined) out.push('config.yaml: not given (--config)');
  else {
    const flags = configFlags(config);
    out.push('config.yaml:', ...table(Features.CONFIG_FLAGS.map(k => [`  ${k}`, flags[k] ?? 'not set'])));
  }
  return out;
}

function report({ texts, days = 30, now = new Date(), ui, config }) {
  const { entries, broken } = parseLog(texts);
  const today = localDay(now);
  const first = entries.reduce((a, e) => (a && a < e.t.slice(0, 10) ? a : e.t.slice(0, 10)), '');
  const span = first ? daysBetween(first, today) + 1 : 0;
  const out = [first ? `Data since ${first} (${span} day${span === 1 ? '' : 's'}).` : 'No data yet.'];
  if (span < days) out.push(`Less than ${days} days of data: too early to call anything unused.`);
  out.push('Phone usage is not counted.');
  if (broken) out.push(`Skipped broken lines: ${broken}`);

  const seen = new Map();
  for (const e of entries) {
    const s = seen.get(e.id) || { last: '', days: new Set(), total: 0 };
    const day = e.t.slice(0, 10);
    const age = daysBetween(day, today);
    if (age >= 0 && age < days) s.days.add(day);
    if (day > s.last) s.last = day;
    s.total++;
    seen.set(e.id, s);
  }
  const stats = Features.FEATURES.map((f) => {
    const s = seen.get(f.id);
    return { ...f, last: s?.last || 'never', used: s?.days.size || 0, total: s?.total || 0 };
  }).sort((a, b) => a.used - b.used || a.total - b.total);
  out.push('', ...table([
    ['Feature', 'Name', 'Last used', `Days of ${days}`, 'Total'],
    ...stats.map(s => [s.id, s.rare ? `${s.name} (rare)` : s.name, s.last, String(s.used), String(s.total)]),
  ]));
  const known = new Set(Features.FEATURES.map(f => f.id));
  const unknown = [...seen.keys()].filter(id => !known.has(id));
  if (unknown.length) out.push('', `Not in the catalog (another version?): ${unknown.join(', ')}`);
  out.push(...passive(ui, config));
  return `${out.join('\n')}\n`;
}

function main(argv) {
  const files = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--days') opts.days = Number(argv[++i]);
    else if (argv[i] === '--ui') opts.ui = JSON.parse(fs.readFileSync(argv[++i], 'utf8'));
    else if (argv[i] === '--config') opts.config = fs.readFileSync(argv[++i], 'utf8');
    else files.push(argv[i]);
  }
  if (!files.length || (opts.days !== undefined && !(opts.days >= 1))) {
    console.error('usage: usage-report.js [--days 30] [--ui ui.json] [--config config.yaml] <usage.jsonl>...');
    process.exit(2);
  }
  process.stdout.write(report({ ...opts, texts: files.map(f => fs.readFileSync(f, 'utf8')) }));
}

module.exports = { report, configFlags, parseLog };
if (require.main === module) main(process.argv.slice(2));
