const dns = require('dns').promises;
const net = require('net');

class ValidationError extends Error {}

function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l.startsWith('::ffff:')) return isPrivateIp(l.slice(7));
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

// Validates and normalizes monitor input. `partial` allows omitted fields (PUT merges later).
function validateMonitor(input, cfg) {
  if (!input || typeof input !== 'object') throw new ValidationError('Body must be a JSON object.');
  const out = {};
  const name = String(input.name ?? '').trim();
  if (!name || name.length > 80) throw new ValidationError('Name is required (max 80 characters).');
  out.name = name;

  let u;
  try { u = new URL(String(input.url ?? '').trim()); } catch { throw new ValidationError('URL is not valid. Example: https://example.com/health'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new ValidationError('Only http:// and https:// URLs are allowed.');
  if (u.username || u.password) throw new ValidationError('URLs with embedded credentials are not allowed.');
  out.url = u.toString();

  const int = (v, def, min, max, label) => {
    const n = v === undefined || v === '' ? def : Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${label} must be a whole number between ${min} and ${max}.`);
    return n;
  };
  out.intervalSec = int(input.intervalSec, 60, cfg.minIntervalSec, 86400, 'Interval (seconds)');
  out.timeoutMs = int(input.timeoutMs, 10000, 100, 60000, 'Timeout (ms)');
  out.expectedStatus = int(input.expectedStatus, 200, 100, 599, 'Expected status');
  return out;
}

// SSRF guard (optional): resolve the host and refuse private/loopback ranges.
async function assertPublicHost(url, cfg) {
  if (cfg.allowPrivateHosts) return;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addrs.some((a) => isPrivateIp(a.address))) throw new ValidationError('Target resolves to a private/loopback address (ALLOW_PRIVATE_HOSTS=false).');
}

module.exports = { validateMonitor, assertPublicHost, ValidationError, isPrivateIp };
