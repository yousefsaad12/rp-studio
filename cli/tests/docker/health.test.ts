import { describe, expect, it, vi } from "vitest";
import {
  validateHealthcheckUrl,
  waitForHealth,
} from "../../src/docker/health.js";

describe("validateHealthcheckUrl", () => {
  it("accepts loopback http and https URLs", () => {
    expect(validateHealthcheckUrl("http://localhost:3001/api/health")).toEqual({
      ok: true,
      url: "http://localhost:3001/api/health",
    });
    expect(validateHealthcheckUrl("http://127.0.0.1:8080/health").ok).toBe(
      true,
    );
    expect(validateHealthcheckUrl("https://[::1]:3001/health").ok).toBe(true);
  });

  it("blocks SSRF targets, non-HTTP schemes, 0.0.0.0, and invalid URLs", () => {
    const badUrls = [
      "",
      "not-a-url",
      "file:///etc/passwd",
      "http://169.254.169.254/latest/meta-data/",
      "http://example.com/health",
      "http://0.0.0.0:3001/api/health",
    ];
    for (const url of badUrls) {
      expect(validateHealthcheckUrl(url).ok).toBe(false);
    }
  });
});

describe("waitForHealth", () => {
  it("retries past network errors and 503 until 200 OK", async () => {
    let now = 1_000;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error("connect ECONNREFUSED"))
      .mockResolvedValueOnce(new Response("booting", { status: 503 }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));

    const result = await waitForHealth(
      {
        url: "http://localhost:3001/api/health",
        intervalMs: 250,
        timeoutMs: 5_000,
      },
      {
        fetchFn,
        nowFn: () => now,
        sleepFn: async (ms) => {
          now += ms;
        },
      },
    );

    expect(result).toEqual({
      ok: true,
      statusCode: 200,
      attempts: 3,
      elapsedMs: 500,
    });
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("stops immediately with container-exited when isAlive returns false", async () => {
    let now = 0;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("ECONNREFUSED"));
    const isAlive = vi.fn().mockResolvedValue(false);

    const result = await waitForHealth(
      {
        url: "http://localhost:3001/api/health",
        intervalMs: 500,
        timeoutMs: 30_000,
        isAlive,
      },
      {
        fetchFn,
        nowFn: () => now,
        sleepFn: async (ms) => {
          now += ms;
        },
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("container-exited");
      expect(result.attempts).toBe(1);
    }
  });

  it("cancels immediately when AbortSignal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchFn = vi.fn<typeof fetch>();

    const result = await waitForHealth(
      {
        url: "http://localhost:3001/api/health",
        intervalMs: 500,
        timeoutMs: 10_000,
        signal: controller.signal,
      },
      { fetchFn },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("cancelled");
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("returns timeout with lastError when deadline expires", async () => {
    let now = 0;
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("still starting", { status: 503 }));

    const result = await waitForHealth(
      {
        url: "http://localhost:3001/api/health",
        intervalMs: 500,
        timeoutMs: 1_000,
      },
      {
        fetchFn,
        nowFn: () => now,
        sleepFn: async (ms) => {
          now += ms;
        },
      },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.kind).toBe("timeout");
      expect(result.lastError).toBe("HTTP 503");
      expect(result.message).toContain("HTTP 503");
    }
  });
});
