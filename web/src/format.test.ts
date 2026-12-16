import { afterEach, expect, test } from "vitest";
import { pace, paceAlt, paceBoth, setUnit, signedS } from "./format";

afterEach(() => setUnit("km"));

test("paces follow the display unit", () => {
  expect(pace(200)).toBe("3:20/km");
  expect(paceBoth(200)).toBe("3:20/km (5:22/mi)");
  expect(signedS(2)).toBe("+2.0 s/km");
  setUnit("mi");
  expect(pace(200)).toBe("5:22/mi");
  expect(paceAlt(200)).toBe("3:20/km");
  expect(signedS(2)).toBe("+3.2 s/mi");
});
