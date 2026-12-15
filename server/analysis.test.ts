import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTrafficObservations, buildManualTrafficTrend, classifyCongestion } from "./analysis.js";
import type { TrafficObservation } from "./database.js";

function observation(
  vehicleCount: number,
  averageSpeedKmh: number,
  observedAt: string,
  id: number,
): TrafficObservation {
  return {
    id,
    intersectionId: "j-01",
    sourceId: "simulated",
    sourceType: "simulated",
    observedAt,
    vehicleCount,
    cars: vehicleCount,
    buses: 0,
    motorcycles: 0,
    bicycles: 0,
    trucks: 0,
    otherVehicles: 0,
    averageSpeedKmh,
    notes: "",
    recordedBy: null,
    recordedAt: observedAt,
  };
}

test("congestion classification uses configurable speed thresholds", () => {
  const thresholds = {
    moderateSpeedKmh: 35,
    heavySpeedKmh: 25,
    severeSpeedKmh: 15,
    unusualIncreasePercent: 20,
  };

  assert.equal(classifyCongestion(40, thresholds), "Clear");
  assert.equal(classifyCongestion(30, thresholds), "Moderate");
  assert.equal(classifyCongestion(20, thresholds), "Heavy");
  assert.equal(classifyCongestion(10, thresholds), "Severe");
});

test("traffic analysis calculates averages, peak hour, and unusual increase", () => {
  const result = analyzeTrafficObservations([
    observation(100, 30, "2026-01-01T08:00:00.000Z", 1),
    observation(120, 30, "2026-01-01T08:30:00.000Z", 2),
    observation(180, 20, "2026-01-01T17:00:00.000Z", 3),
  ]);

  assert.equal(result.averageVolume, 133.33);
  assert.equal(result.averageSpeedKmh, 26.67);
  assert.equal(result.congestion, "Moderate");
  assert.equal(result.peakHour, "17:00 UTC");
  assert.equal(result.unusualIncrease, true);
  assert.equal(result.method, "rule_based_observation_aggregation");
});

test("manual trend includes only manual observations and no modeled gaps", () => {
  const manualAtEight = {
    ...observation(
    100,
    30,
    "2026-01-01T08:00:00.000Z",
    1,
    ),
    sourceId: "manual",
    sourceType: "manual" as const,
  };
  const manualAtNine = {
    ...observation(
    160,
    28,
    "2026-01-01T09:00:00.000Z",
    2,
    ),
    sourceId: "manual",
    sourceType: "manual" as const,
  };
  const simulated = {
    ...manualAtEight,
    id: 3,
    sourceId: "simulated",
    sourceType: "simulated" as const,
  };

  const result = buildManualTrafficTrend([
    manualAtEight,
    manualAtNine,
    simulated,
  ]);

  assert.equal(result.source, "manual");
  assert.equal(result.points.length, 2);
  assert.deepEqual(result.points.map((point) => point.volume), [100, 160]);
  assert.deepEqual(buildManualTrafficTrend([simulated]), {
    points: [],
    source: "none",
  });
});
