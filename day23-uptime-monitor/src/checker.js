const { assertPublicHost } = require('./validate');

// One HTTP check. Redirects are NOT followed (a 3xx is judged against expectedStatus,
// and a redirect can't smuggle the request to an internal host).
async function runCheck(m, cfg) {
  const t0 = performance.now();
  const done = (ok, status, error) => ({ t: Date.now(), ok, status: status ?? null, ms: Math.round(performance.now() - t0), error: error || null });
  try {
    await assertPublicHost(m.url, cfg);
    const res = await fetch(m.url, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(m.timeoutMs),
      headers: { 'user-agent': 'day23-uptime-monitor/1.0' },
    });
    res.body?.cancel().catch(() => {}); // only headers matter
    const ok = res.status === m.expectedStatus;
    return done(ok, res.status, ok ? null : `Expected ${m.expectedStatus}, got ${res.status}`);
  } catch (e) {
    const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
    return done(false, null, timedOut ? `Timed out after ${m.timeoutMs} ms` : (e.cause?.code || e.cause?.errors?.[0]?.code || e.cause?.message || e.message));
  }
}

module.exports = { runCheck };
