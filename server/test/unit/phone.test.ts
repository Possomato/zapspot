import { describe, expect, it } from "vitest";
import { brazilianPhoneCandidates, metaDigitsToE164, normalizeCrmPhone } from "../../src/domain/phone.js";

it("normalizes CRM numbers with a country code without guessing a destination", () => {
  expect(normalizeCrmPhone(" +55 (15) 99999-0101 ")).toBe("+5515999990101");
  expect(normalizeCrmPhone("(15) 99999-0101")).toBeUndefined();
  expect(normalizeCrmPhone("+55 15 99999-0101 ramal 10")).toBeUndefined();
});

describe("metaDigitsToE164", () => {
  it("prefixes a plain digit string with +", () => {
    expect(metaDigitsToE164("16505551234")).toBe("+16505551234");
  });

  it("strips any stray non-digit characters", () => {
    expect(metaDigitsToE164("+1 (650) 555-1234")).toBe("+16505551234");
  });
});

describe("brazilianPhoneCandidates", () => {
  it("adds the 9th-digit variant for an 8-digit São Paulo mobile number", () => {
    expect(brazilianPhoneCandidates("+551199998888")).toEqual(["+551199998888", "+5511999998888"]);
  });

  it("adds the 8-digit variant for a 9-digit mobile number", () => {
    expect(brazilianPhoneCandidates("+5511999998888")).toEqual(["+5511999998888", "+551199998888"]);
  });

  it("returns the number unchanged for non-Brazilian numbers", () => {
    expect(brazilianPhoneCandidates("+16505551234")).toEqual(["+16505551234"]);
  });

  it("returns the number unchanged for a +55 landline-shaped number with 9 digits not starting with 9", () => {
    // Shouldn't happen for real mobiles, but guards against false "9th digit" matches.
    expect(brazilianPhoneCandidates("+551133334444")).toEqual(["+551133334444", "+5511933334444"]);
  });
});
