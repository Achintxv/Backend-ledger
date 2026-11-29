import { describe, expect, it } from "vitest";
import { formatMinor, isValidMinorAmount } from "../src/utils/money";

describe("money utils", () => {
  it("formats paise exactly", () => {
    expect(formatMinor(0)).toBe("INR 0.00");
    expect(formatMinor(5)).toBe("INR 0.05");
    expect(formatMinor(1050)).toBe("INR 10.50");
    expect(formatMinor(-250)).toBe("-INR 2.50");
  });

  it("only accepts positive safe integers", () => {
    expect(isValidMinorAmount(100)).toBe(true);
    expect(isValidMinorAmount(0)).toBe(false);
    expect(isValidMinorAmount(-1)).toBe(false);
    expect(isValidMinorAmount(10.5)).toBe(false);
    expect(isValidMinorAmount(Number.NaN)).toBe(false);
    expect(isValidMinorAmount("100")).toBe(false);
  });
});
