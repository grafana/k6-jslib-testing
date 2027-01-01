import { assertEquals, assertRejects, assertStrictEquals } from "@std/assert";
import type { Locator } from "k6/browser";
import { expect } from "../../../expect.ts";
import { createMockLocator } from "../../../test_helpers.ts";

const options = { timeout: 0, interval: 1 };
const legacyError = "Node is not an <input>, <textarea> or <select> element";

function modernLocator(
  nodeName: string,
  value: string | undefined,
  textContent: string | null,
): Locator {
  return {
    ...createMockLocator({
      // If the matcher tries to use the old path, it will fail.
      inputValue: () => Promise.reject(new Error("Not a form control")),
    }),
    evaluate: (fn: (element: Element) => boolean) =>
      Promise.resolve(
        fn({ nodeName, value, textContent } as unknown as Element),
      ),
  } as unknown as Locator;
}

async function assertEmpty(locator: Locator, empty: boolean) {
  if (empty) {
    await expect(locator).toBeEmpty(options);
    await assertRejects(() => expect(locator).not.toBeEmpty(options), Error);
  } else {
    await expect(locator).not.toBeEmpty(options);
    await assertRejects(() => expect(locator).toBeEmpty(options), Error);
  }
}

Deno.test("toBeEmpty uses evaluate for form controls and text", async (t) => {
  const cases = [
    ["empty input", modernLocator("INPUT", "", ""), true],
    ["filled input", modernLocator("INPUT", "hello", ""), false],
    ["whitespace input value", modernLocator("INPUT", " ", ""), false],
    ["empty textarea", modernLocator("TEXTAREA", "", "initial"), true],
    ["filled textarea", modernLocator("TEXTAREA", "hello", ""), false],
    ["empty select", modernLocator("SELECT", "", "Choose one"), true],
    ["selected option", modernLocator("SELECT", "one", "One"), false],
    ["empty div", modernLocator("DIV", undefined, ""), true],
    ["nonempty div", modernLocator("DIV", undefined, "hello"), false],
    ["whitespace text", modernLocator("DIV", undefined, " \n "), true],
    ["null text", modernLocator("DIV", undefined, null), true],
    ["label", modernLocator("LABEL", undefined, "Name"), false],
  ] as const;

  for (const [name, locator, empty] of cases) {
    await t.step(name, () => assertEmpty(locator, empty));
  }
});

Deno.test("toBeEmpty falls back when evaluate is unavailable", async (t) => {
  for (const value of ["", "hello", " "]) {
    await t.step(`input value: ${JSON.stringify(value)}`, () =>
      assertEmpty(
        createMockLocator({
          inputValue: () => Promise.resolve(value),
        }) as unknown as Locator,
        value.length === 0,
      ));
  }

  for (const text of ["", "hello", " \n ", null]) {
    await t.step(`text: ${JSON.stringify(text)}`, () =>
      assertEmpty(
        createMockLocator({
          inputValue: () => Promise.reject(new Error(legacyError)),
          textContent: () => Promise.resolve(text),
        }) as unknown as Locator,
        (text ?? "").trim().length === 0,
      ));
  }
});

Deno.test("toBeEmpty does not swallow unrelated locator errors", async () => {
  const error = new Error("Unexpected transport failure");
  const modern = {
    ...createMockLocator({}),
    evaluate: () => Promise.reject(error),
  } as unknown as Locator;
  const legacy = createMockLocator({
    inputValue: () => Promise.reject(error),
  }) as unknown as Locator;

  for (const locator of [modern, legacy]) {
    assertStrictEquals(
      await assertRejects(() => expect(locator).toBeEmpty(options)),
      error,
    );
  }
});

Deno.test("toBeEmpty retries using evaluate", async () => {
  let attempts = 0;
  const locator = {
    ...createMockLocator({}),
    evaluate: (fn: (element: Element) => boolean) =>
      Promise.resolve(fn({
        nodeName: "DIV",
        textContent: ++attempts < 3 ? "pending" : "",
      } as unknown as Element)),
  } as unknown as Locator;

  await expect(locator).toBeEmpty({ timeout: 1000, interval: 5 });
  assertEquals(attempts, 3);
});
