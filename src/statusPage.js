// System-Status, the status page: the bot's heartbeat, and the reports /status makes there.

const TIMEOUT_MS = 10_000;

/**
 * Asks the status page for something. Returns { body } or { problem }, which can be shown to the member.
 */
export async function askStatusPage(path, { config, log, fetch: fetchFn = fetch }, { data, method = data ? 'POST' : 'GET', timeout = TIMEOUT_MS } = {}) {
  if (!config.ozstatus?.token) {
    return { problem: "The status page isn't set up on the bot yet. Tell a developer." };
  }

  let response;
  let body;
  try {
    response = await fetchFn(`${config.ozstatus.url}/api/v1/bot${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.ozstatus.token}`,
        Accept: 'application/json',
        ...(data && { 'Content-Type': 'application/json' }),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
    body = await response.json().catch(() => null);
  } catch (err) {
    log.warn(`could not reach the status page: ${err.message}`);
    return { problem: "Couldn't reach the status page just now. Try again shortly." };
  }

  if (response.status === 422) {
    const problems = Object.values(body?.errors ?? {}).flat();
    return { problem: problems.join('\n') || 'The status page refused that.' };
  }
  if (!response.ok || body === null) {
    const hint = [401, 404].includes(response.status) ? '; check OZSTATUS_BOT_TOKEN on both' : '';
    log.warn(`the status page answered ${response.status}${hint}`);
    return { problem: "The status page isn't working just now. Try again shortly." };
  }

  return { body };
}

/** Returns a function to call each minute while connected. It logs when the status page stops answering, not each time. */
export function heartbeatSender(context) {
  let failing = false;
  const quiet = { ...context, log: { warn: (message) => { if (!failing) context.log.warn(`heartbeat: ${message}`); } } };

  return async () => {
    if (!context.config.ozstatus?.token) {
      return;
    }
    const { problem } = await askStatusPage('/heartbeat', quiet, { method: 'POST' });
    if (failing && !problem) {
      context.log.info('heartbeat: the status page is answering again');
    }
    failing = Boolean(problem);
  };
}
