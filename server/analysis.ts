import type { TrafficObservation } from "./database.js";

export interface AnalysisThresholds {
  moderateSpeedKmh: number;
  heavySpeedKmh: number;
  severeSpeedKmh: number;
  unusualIncreasePercent: number;
}

export interface TrafficAnalysisResult {
  averageVolume: number;
  averageSpeedKmh: number;
  congestion: "Clear" | "Moderate" | "Heavy" | "Severe";
  peakHour: string | null;
  unusualIncrease: boolean;
  thresholds: AnalysisThresholds;
  method: "rule_based_observation_aggregation";
}

export function getAnalysisThresholds(): AnalysisThresholds {
  return {
    moderateSpeedKmh: Number(process.env.TRAFFIC_MODERATE_SPEED_KMH ?? 35),
    heavySpeedKmh: Number(process.env.TRAFFIC_HEAVY_SPEED_KMH ?? 25),
    severeSpeedKmh: Number(process.env.TRAFFIC_SEVERE_SPEED_KMH ?? 15),
    unusualIncreasePercent: Number(process.env.TRAFFIC_UNUSUAL_INCREASE_PERCENT ?? 20),
  };
}

export function classifyCongestion(
  averageSpeedKmh: number,
  thresholds = getAnalysisThresholds(),
): "Clear" | "Moderate" | "Heavy" | "Severe" {
  if (averageSpeedKmh < thresholds.severeSpeedKmh) return "Severe";
  if (averageSpeedKmh < thresholds.heavySpeedKmh) return "Heavy";
  if (averageSpeedKmh < thresholds.moderateSpeedKmh) return "Moderate";
  return "Clear";
}

export interface ManualTrafficTrend {
  points: { time: string; volume: number }[];
  source: "manual" | "none";
}

export function buildManualTrafficTrend(
  observations: TrafficObservation[],
): ManualTrafficTrend {
  const buckets = new Map<string, { total: number; count: number }>();

  for (const observation of observations) {
    if (observation.sourceType !== "manual") continue;
    const date = new Date(observation.observedAt);
    if (Number.isNaN(date.getTime())) continue;

    const hour = date.toISOString().slice(0, 13);
    const bucket = buckets.get(hour) ?? { total: 0, count: 0 };
    bucket.total += observation.vehicleCount;
    bucket.count += 1;
    buckets.set(hour, bucket);
  }

  const points = [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(-12)
    .map(([hour, bucket]) => ({
      time: new Date(`${hour}:00:00.000Z`).toLocaleTimeString("en-US", {
        hour: "numeric",
        hour12: true,
        timeZone: "Africa/Addis_Ababa",
      }).replace(" ", ""),
      volume: Math.round(bucket.total / bucket.count),
    }));

  return {
    points,
    source: points.length > 0 ? "manual" : "none",
  };
}

export function analyzeTrafficObservations(
  observations: TrafficObservation[],
): TrafficAnalysisResult {
  const thresholds = getAnalysisThresholds();
  if (observations.length === 0) {
    return {
      averageVolume: 0,
      averageSpeedKmh: 0,
      congestion: "Clear",
      peakHour: null,
      unusualIncrease: false,
      thresholds,
      method: "rule_based_observation_aggregation",
    };
  }

  const averageVolume = observations.reduce(
    (total, observation) => total + observation.vehicleCount,
    0,
  ) / observations.length;
  const averageSpeedKmh = observations.reduce(
    (total, observation) => total + observation.averageSpeedKmh,
    0,
  ) / observations.length;

  const hourVolumes = new Map<string, { total: number; count: number }>();
  for (const observation of observations) {
    const date = new Date(observation.observedAt);
    if (Number.isNaN(date.getTime())) continue;
    const hour = date.toISOString().slice(11, 13);
    const bucket = hourVolumes.get(hour) ?? { total: 0, count: 0 };
    bucket.total += observation.vehicleCount;
    bucket.count += 1;
    hourVolumes.set(hour, bucket);
  }

  let peakHour: string | null = null;
  let peakAverage = -1;
  for (const [hour, bucket] of hourVolumes) {
    const average = bucket.total / bucket.count;
    if (average > peakAverage) {
      peakAverage = average;
      peakHour = `${hour}:00 UTC`;
    }
  }

  const chronological = [...observations].sort(
    (left, right) => left.observedAt.localeCompare(right.observedAt),
  );
  const latest = chronological.at(-1)!;
  const previous = chronological.slice(0, -1);
  const baseline = previous.length
    ? previous.reduce((total, observation) => total + observation.vehicleCount, 0)
      / previous.length
    : 0;
  const unusualIncrease =
    baseline > 0
    && latest.vehicleCount > baseline * (1 + thresholds.unusualIncreasePercent / 100);

  return {
    averageVolume: Math.round(averageVolume * 100) / 100,
    averageSpeedKmh: Math.round(averageSpeedKmh * 100) / 100,
    congestion: classifyCongestion(averageSpeedKmh, thresholds),
    peakHour,
    unusualIncrease,
    thresholds,
    method: "rule_based_observation_aggregation",
  };
}
