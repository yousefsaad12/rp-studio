export interface StageFailureExtra {
  cancelled?: boolean;
  exitCode?: number;
}

export interface StageErrorShape<S extends string> extends Error {
  readonly stage: S;
  readonly cancelled?: boolean;
  readonly exitCode?: number;
}

export interface StageGuard<S extends string> {
  fail(stage: S, message: string, extra?: StageFailureExtra): never;
  assertOk(
    result:
      | { ok: true }
      | { ok: false; message: string; kind?: string; exitCode?: number },
    stage: S,
  ): asserts result is { ok: true };
  isStageError(error: unknown): error is StageErrorShape<S>;
}

/**
 * Creates a strictly typed, command-scoped stage guard so command orchestrators
 * read as flat top-to-bottom pipelines with zero `as` casts while keeping
 * Result-pattern boundaries intact (and never swallowing unexpected bugs).
 */
export function createStageGuard<S extends string>(): StageGuard<S> {
  class ScopedStageError extends Error implements StageErrorShape<S> {
    readonly stage: S;
    readonly cancelled?: boolean;
    readonly exitCode?: number;

    constructor(stage: S, message: string, extra?: StageFailureExtra) {
      super(message);
      this.name = "StageError";
      this.stage = stage;
      if (extra?.cancelled) this.cancelled = true;
      if (extra?.exitCode !== undefined) this.exitCode = extra.exitCode;
    }
  }

  return {
    fail(stage, message, extra): never {
      throw new ScopedStageError(stage, message, extra);
    },
    assertOk(result, stage): asserts result is { ok: true } {
      if (!result.ok) {
        throw new ScopedStageError(stage, result.message, {
          ...(result.kind === "cancelled" ? { cancelled: true } : {}),
          ...(result.exitCode !== undefined
            ? { exitCode: result.exitCode }
            : {}),
        });
      }
    },
    isStageError(error: unknown): error is StageErrorShape<S> {
      return error instanceof ScopedStageError;
    },
  };
}
