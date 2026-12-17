import { describe, expect, test } from "vitest";
import { base32, codeAt, fromBase32, matchingStep, newRecoveryCodes, newSecret, recoveryCodeHash, setupUri, stepAt } from "@/auth/totp";

// The published test vectors. Their key is the text "12345678901234567890".
const RFC_KEY = Buffer.from("12345678901234567890");
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("codes", () => {
  test.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ])("RFC 6238, appendix B: at %i seconds", (seconds, code) => {
    expect(codeAt(RFC_KEY, stepAt(seconds * 1000), 8)).toBe(code);
  });

  test("RFC 4226, appendix D: the first ten", () => {
    expect(Array.from({ length: 10 }, (_, step) => codeAt(RFC_KEY, step))).toEqual([
      "755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489",
    ]);
  });

  test("base32 as in RFC 4648, there and back", () => {
    expect([base32(Buffer.from("f")), base32(Buffer.from("foobar"))]).toEqual(["MY", "MZXW6YTBOI"]);
    expect(base32(RFC_KEY)).toBe(RFC_SECRET);
    expect(fromBase32(RFC_SECRET)).toEqual(RFC_KEY);
    const secret = newSecret();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32(fromBase32(secret))).toBe(secret);
    expect(newSecret()).not.toBe(secret);
  });

  test("a code is good for its 30 seconds and the ones before and after", () => {
    const now = 1_234_567_890_000;
    const step = stepAt(now);
    for (const around of [-1, 0, 1]) expect(matchingStep(RFC_SECRET, codeAt(RFC_KEY, step + around), now)).toBe(step + around);
    for (const around of [-2, 2]) expect(matchingStep(RFC_SECRET, codeAt(RFC_KEY, step + around), now)).toBeNull();
    const code = codeAt(RFC_KEY, step);
    expect(matchingStep(RFC_SECRET, ` ${code.slice(0, 3)} ${code.slice(3)} `, now)).toBe(step);
    for (const wrong of ["", "12345", `${code}0`, "abcdef", "１２３４５６"]) expect(matchingStep(RFC_SECRET, wrong, now)).toBeNull();
  });

  test("the QR code holds the key, the account and the issuer", () => {
    const uri = new URL(setupUri(RFC_SECRET, "pat+1@dealer.example"));
    expect([uri.protocol, uri.host, decodeURIComponent(uri.pathname)]).toEqual(["otpauth:", "totp", "/Dealer portal:pat+1@dealer.example"]);
    expect(Object.fromEntries(uri.searchParams)).toEqual({ secret: RFC_SECRET, issuer: "Dealer portal" });
  });
});

test("recovery codes: ten different ones, and the hash ignores case, dashes and spaces but not the user", () => {
  const codes = newRecoveryCodes();
  expect(new Set(codes).size).toBe(10);
  for (const code of codes) expect(code).toMatch(/^(?:[a-z2-7]{4}-){3}[a-z2-7]{4}$/);
  const hash = recoveryCodeHash("u1", codes[0]);
  expect(recoveryCodeHash("u1", ` ${codes[0].toUpperCase().replaceAll("-", " ")}`)).toBe(hash);
  expect(recoveryCodeHash("u2", codes[0])).not.toBe(hash);
  expect(hash).not.toContain(codes[0]);
});
