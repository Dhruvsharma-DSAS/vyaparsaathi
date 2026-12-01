import assert from "node:assert/strict";
import test from "node:test";
import { signBackendUser } from "../lib/auth/backend-signature.ts";

test("user stamp matches the Python API's check (app/hf/auth.py)", () => {
  // Same inputs as auth.sign("user_alpha1", "test-secret-not-real", now=1000) in Python.
  assert.equal(signBackendUser("user_alpha1", "test-secret-not-real", 1000 * 1000), "user_alpha1.1000.0b3ea754248ca91beeb5ea55fd6af7d38943fbe9f090f1c651a45b6655959bac");
});

test("a different secret or user gives a different stamp", () => {
  const base = signBackendUser("user_alpha1", "secret-one", 5_000_000);
  assert.notEqual(signBackendUser("user_alpha1", "secret-two", 5_000_000), base);
  assert.notEqual(signBackendUser("user_bravo2", "secret-one", 5_000_000), base);
});
