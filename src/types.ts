export type CongestionLevel = "Clear" | "Moderate" | "Heavy" | "Severe";
export type SignalMode = "adaptive" | "fixed";
export type IncidentStatus = "open" | "investigating" | "resolved";
export type IncidentSeverity = "low" | "medium" | "high" | "critical";

export interface Intersection {
  id: string;
  name: string;
  district: string;
  latitude: number;
  longitude: number;
  dailyVehicles: number;
  mode: SignalMode;
  vehiclesPerHour: number;
  speed: number;
  congestion: CongestionLevel;
  signalPhase: "Green" | "Yellow" | "Red";
  waitSeconds: number;
}

export interface Incident {
  id: number;
  intersectionId: string | null;
  location: string;
  type: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  description: string;
  reportedAt: string;
}

export interface DashboardData {
  summary: {
    monitoredIntersections: number;
    averageSpeed: number;
    activeIncidents: number;
    adaptiveSignals: number;
    congestionIndex: number;
    severeCongestion: number;
    recordedObservations: number;
    openAlerts: number;
  };
  intersections: Intersection[];
  incidents: Incident[];
  observations?: TrafficObservation[];
  analysis?: TrafficAnalysisRecord[];
  alerts?: TrafficAlert[];
  recommendations: TrafficRecommendation[];
  trend: { time: string; volume: number }[];
  trendSource: "history" | "mixed" | "modeled";
  forecast: TrafficForecast | null;
  updatedAt: string;
  dataMode: "simulated" | "mixed" | "derived";
}

export interface TrafficForecast {
  horizonMinutes: 60;
  predictedVolume: number;
  change: number;
  lowerBound: number;
  upperBound: number;
  direction: "rising" | "falling" | "stable";
}

export interface TrafficRecommendation {
  id: string;
  kind: "incident" | "intersection";
  targetId: string;
  priority: "critical" | "high";
  title: string;
  reason: string;
  actionLabel: string;
}

export interface TrafficObservation {
  id: number;
  intersectionId: string;
  sourceId: string;
  sourceType: "manual" | "simulated" | "external";
  observedAt: string;
  vehicleCount: number;
  cars: number;
  buses: number;
  motorcycles: number;
  bicycles: number;
  trucks: number;
  otherVehicles: number;
  averageSpeedKmh: number;
  notes: string;
  recordedAt: string;
}

export interface TrafficAnalysisRecord {
  id: number;
  intersectionId: string | null;
  sourceId: string;
  method: string;
  periodStart: string;
  periodEnd: string;
  averageVolume: number;
  averageSpeedKmh: number;
  congestion: CongestionLevel;
  peakHour: string | null;
  unusualIncrease: boolean;
  thresholds: string;
  createdAt: string;
}

export interface TrafficAlert {
  id: number;
  intersectionId: string | null;
  observationId: number | null;
  alertType: "congestion" | "unusual_increase" | "source" | "incident";
  severity: IncidentSeverity;
  title: string;
  message: string;
  status: "open" | "acknowledged" | "resolved";
  createdAt: string;
  updatedAt: string;
}
