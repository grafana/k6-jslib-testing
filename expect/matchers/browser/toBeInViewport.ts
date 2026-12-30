import type { Locator } from "k6/browser";
import { DEFAULT_RETRY_OPTIONS, type RetryConfig } from "../../../config.ts";
import { type AnyError, AssertionFailed } from "../../errors.ts";
import { extend } from "../../extend.ts";
import { green, red } from "../../formatting/index.ts";
import { isLocator, withRetry } from "./utils.ts";

// @types/k6 does not declare Locator.isInViewport yet (checked 0.57.1,
// pinned in deno.json, and 2.4.1, latest on 2026-12-29), even though the
// k6 runtime exposes it. Augment locally until the types catch up; remove
// this block once @types/k6 ships the declaration.
declare module "k6/browser" {
  interface Locator {
    isInViewport(options?: {
      ratio?: number;
      timeout?: number;
    }): Promise<boolean>;
  }
}

export interface ToBeInViewportOptions extends RetryConfig {
  /**
   * Minimum ratio of the element that must intersect the viewport,
   * from 0 to 1. Defaults to 0, meaning any visible pixel counts.
   */
  ratio?: number;
}

declare module "../../extend.ts" {
  export interface Matchers<Received> {
    /**
     * Ensures that the Locator points to an element intersecting the
     * viewport, optionally by at least the given ratio (0 to 1).
     */
    toBeInViewport: Received extends Locator
      ? (options?: Partial<ToBeInViewportOptions>) => Promise<void>
      : never;
  }
}

function viewportMessage(expected: string, received: string): AnyError {
  return {
    format: "custom",
    content: {
      Expected: green(expected),
      Received: red(received),
    },
  };
}

extend("toBeInViewport", {
  match(received, options?: Partial<ToBeInViewportOptions>) {
    if (!isLocator(received)) {
      throw new AssertionFailed({
        format: "type-mismatch",
        expected: [{ name: "Locator" }],
        received: received,
      });
    }

    if (typeof received.isInViewport !== "function") {
      throw new Error(
        "toBeInViewport requires a k6 version whose Locator supports " +
          "isInViewport(); the current runtime does not provide it.",
      );
    }

    const { ratio, ...retry } = options ?? {};

    if (
      ratio !== undefined &&
      (typeof ratio !== "number" || !Number.isFinite(ratio) ||
        ratio < 0 || ratio > 1)
    ) {
      throw new RangeError(
        `toBeInViewport ratio must be a number between 0 and 1, got ${ratio}`,
      );
    }

    const retryOptions: Required<RetryConfig> = {
      ...DEFAULT_RETRY_OPTIONS,
      ...this.config,
      ...retry,
    };

    const expected = ratio === undefined
      ? "in viewport"
      : `in viewport (ratio ${ratio})`;

    return withRetry(this, retryOptions, async () => {
      // Bound the inner wait by the retry budget: isInViewport defaults to
      // a 30s timeout waiting for the element to attach, which would blow
      // past this matcher's own timeout (5s by default).
      const inViewport = await received.isInViewport({
        ...(ratio === undefined ? {} : { ratio }),
        timeout: retryOptions.timeout,
      });

      if (!inViewport) {
        throw new AssertionFailed(
          viewportMessage(expected, "outside viewport"),
        );
      }

      return {
        negate: viewportMessage("outside viewport", expected),
      };
    });
  },
});
