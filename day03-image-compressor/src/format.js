'use strict';

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR && !process.argv.includes('--no-color');

function paint(code) {
  return (s) => (useColor() ? `\x1b[${code}m${s}\x1b[0m` : String(s));
}
const c = {
  bold: paint('1'), dim: paint('2'), red: paint('31'), green: paint('32'),
  yellow: paint('33'), cyan: paint('36'), magenta: paint('35'),
};

function humanSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return i === 0 ? `${n} ${units[i]}` : `${n.toFixed(1)} ${units[i]}`;
}

function percentSaved(before, after) {
  if (before <= 0) return 0;
  return ((before - after) / before) * 100;
}

function truncate(s, max) {
  return s.length <= max ? s : '…' + s.slice(s.length - max + 1);
}

function bar(pct, width = 10) {
  const filled = Math.max(0, Math.min(width, Math.round((Math.max(pct, 0) / 100) * width)));
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

module.exports = { c, humanSize, percentSaved, truncate, bar };
