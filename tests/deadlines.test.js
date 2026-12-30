import test from "node:test";
import assert from "node:assert/strict";
import { computeDeadline } from "../src/shared/deadlines.js";

test("calcule un délai de cinq ans", () => {
  const result = computeDeadline(
    { label: "Prescription", duration: { n: 5, unit: "year" }, source: "Code civil, article 2224" },
    "2022-01-15",
    new Date("2026-12-30T00:00:00Z"),
  );
  assert.equal(result.ok, true);
  assert.equal(result.end, "15/01/2027");
  assert.equal(result.urgency, "proche");
});

test("signale un délai dépassé", () => {
  const result = computeDeadline(
    { label: "Rétractation", duration: { n: 14, unit: "day" }, source: "Code de la consommation" },
    "2026-12-01",
    new Date("2026-12-30T00:00:00Z"),
  );
  assert.equal(result.urgency, "depasse");
  assert.ok(result.daysLeft < 0);
});

test("refuse une date absente", () => {
  const result = computeDeadline({ duration: { n: 2, unit: "month" } }, "");
  assert.equal(result.ok, false);
});
