import { toErrorMessage } from "../lib/utils.js";

const MAX_SINGLE_PROBE_TIMEOUT_MS = 5_000;
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

export type ValidateHealthUrlResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

export interface WaitForHealthOptions {
  url: string;
  intervalMs: number;
  timeoutMs: number;
  signal?: AbortSignal;
  isAlive?: () => Promise<boolean>;
}

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface WaitForHealthDependencies {
  fetchFn?: typeof fetch;
  sleepFn?: SleepFn;
  nowFn?: () => number;
}

export type WaitForHealthFailureKind =
  | "invalid-url"
  | "cancelled"
  | "container-exited"
  | "timeout";

export type WaitForHealthResult =
  | {
      ok: true;
      statusCode: number;
      attempts: number;
      elapsedMs: number;
    }
  | {
      ok: false;
      kind: WaitForHealthFailureKind;
      attempts: number;
      elapsedMs: number;
      lastError?: string;
      message: string;
    };

export function validateHealthcheckUrl(rawUrl: string): ValidateHealthUrlResult {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      message: `Invalid healthcheck URL ${JSON.stringify(rawUrl)}.`,
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      message: `Refusing non-HTTP healthcheck URL ${JSON.stringify(rawUrl)} (only http/https allowed).`,
    };
  }

  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      message: `Refusing non-loopback healthcheck host '${parsed.hostname}'. Healthcheck URLs must target localhost, 127.0.0.1, or [::1].`,
    };
  }

  return { ok: true, url: parsed.toString() };
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function waitForHealth(
  options: WaitForHealthOptions,
  deps: WaitForHealthDependencies = {},
): Promise<WaitForHealthResult> {
  const validated = validateHealthcheckUrl(options.url);
  if (!validated.ok) {
    return {
      ok: false,
      kind: "invalid-url",
      attempts: 0,
      elapsedMs: 0,
      message: validated.message,
    };
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const sleepFn = deps.sleepFn ?? defaultSleep;
  const nowFn = deps.nowFn ?? Date.now;

  const startMs = nowFn();
  const deadlineMs = startMs + Math.max(0, options.timeoutMs);
  const intervalMs = Math.max(50, options.intervalMs);

  let attempts = 0;
  let lastError: string | undefined;

  while (true) {
    if (options.signal?.aborted) {
      return {
        ok: false,
        kind: "cancelled",
        attempts,
        elapsedMs: Math.max(0, nowFn() - startMs),
        message: "Healthcheck polling was cancelled.",
      };
    }

    attempts += 1;
    const remainingBeforeProbe = Math.max(100, deadlineMs - nowFn());
    const probeTimeoutMs = Math.min(
      MAX_SINGLE_PROBE_TIMEOUT_MS,
      remainingBeforeProbe,
    );

    const probeSignal = options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(probeTimeoutMs)])
      : AbortSignal.timeout(probeTimeoutMs);

    try {
      const response = await fetchFn(validated.url, {
        method: "GET",
        signal: probeSignal,
      });
      await response.body?.cancel().catch(() => {});

      if (response.ok) {
        return {
          ok: true,
          statusCode: response.status,
          attempts,
          elapsedMs: Math.max(0, nowFn() - startMs),
        };
      }
      lastError = `HTTP ${response.status}`;
    } catch (error: unknown) {
      if (options.signal?.aborted) {
        return {
          ok: false,
          kind: "cancelled",
          attempts,
          elapsedMs: Math.max(0, nowFn() - startMs),
          message: "Healthcheck polling was cancelled.",
        };
      }
      lastError = toErrorMessage(error);
    }

    if (options.isAlive !== undefined) {
      const alive = await options.isAlive();
      if (!alive) {
        return {
          ok: false,
          kind: "container-exited",
          attempts,
          elapsedMs: Math.max(0, nowFn() - startMs),
          ...(lastError !== undefined ? { lastError } : {}),
          message: `Scenario container stopped before '${validated.url}' became healthy.`,
        };
      }
    }

    const remainingMs = deadlineMs - nowFn();
    if (remainingMs <= 0) {
      break;
    }

    await sleepFn(Math.min(intervalMs, remainingMs), options.signal);
  }

  const elapsedMs = Math.max(0, nowFn() - startMs);
  return {
    ok: false,
    kind: "timeout",
    attempts,
    elapsedMs,
    ...(lastError !== undefined ? { lastError } : {}),
    message: lastError
      ? `Timed out waiting for '${validated.url}' after ${options.timeoutMs} ms (${attempts} attempts; last error: ${lastError}).`
      : `Timed out waiting for '${validated.url}' after ${options.timeoutMs} ms (${attempts} attempts).`,
  };
}
