import express from "express";
import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  database,
  addTrafficAlert,
  addTrafficObservation,
  addTrafficAnalysis,
  addIncident,
  checkDatabaseConnection,
  countActiveIncidents,
  getTrafficAlert,
  getTrafficObservation,
  getIncident,
  getIntersection,
  listTrafficAlerts,
  listIncidents,
  listIntersections,
  listRoads,
  listDataSources,
  listTrafficObservations,
  listTrafficAnalysis,
  listTrafficHistory,
  recordTrafficReadings,
  updateIncidentStatus,
  updateTrafficAlertStatus,
  updateSignalMode,
  addAuditLog,
  listAuditLog,
  listIncidentUpdates,
  type IncidentSeverity,
  type IncidentStatus,
} from "./database.js";
import { buildTrafficForecast, buildTrafficRecommendations, getTrafficReading } from "./traffic.js";
import { analyzeTrafficObservations, buildManualTrafficTrend } from "./analysis.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);

app.use(express.json({ limit: "32kb" }));
app.disable("x-powered-by");
app.use((_request, response, next) => {
  response.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
});

const mutationBuckets = new Map<string, { count: number; resetAt: number }>();
const mutationRateLimit: express.RequestHandler = (request, response, next) => {
  if (!["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) {
    next();
    return;
  }

  const key = request.ip ?? "unknown";
  const now = Date.now();
  const current = mutationBuckets.get(key);
  if (!current || current.resetAt <= now) {
    mutationBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (current.count >= 60) {
    response.set("Retry-After", "60");
    response.status(429).json({ error: "Too many requests. Please wait before retrying." });
    return;
  }
  current.count += 1;
  next();
};
app.use("/api", mutationRateLimit);

const requireOperator: express.RequestHandler = (request, response, next) => {
  const operatorKey = process.env.AYKEL_OPERATOR_KEY;
  const adminKey = process.env.AYKEL_ADMIN_KEY;
  const expectedKeys = [operatorKey, adminKey].filter(
    (key): key is string => Boolean(key && Buffer.byteLength(key, "utf8") >= 32),
  );
  const suppliedKey = request.header("x-aykel-operator-key");

  if (expectedKeys.length === 0) {
    response.status(503).json({
      error: "Operator authorization is not configured with a sufficiently long key.",
    });
    return;
  }

  if (!suppliedKey) {
    response.status(401).json({ error: "A valid operator key is required." });
    return;
  }

  const suppliedBuffer = Buffer.from(suppliedKey, "utf8");
  const authorized = expectedKeys.some((expectedKey) => {
    const expectedBuffer = Buffer.from(expectedKey, "utf8");
    return expectedBuffer.length === suppliedBuffer.length
      && timingSafeEqual(expectedBuffer, suppliedBuffer);
  });
  if (!authorized) {
    response.status(401).json({ error: "A valid operator key is required." });
    return;
  }

  next();
};

app.get("/api/health", (_request, response) => {
  try {
    checkDatabaseConnection();
  } catch (error) {
    console.error("Database health check failed:", error);
    response.status(503).json({
      status: "error",
      database: "unavailable",
      dataMode: "mixed",
      timestamp: new Date().toISOString(),
    });
    return;
  }

  response.json({
    status: "ok",
    database: "connected",
    dataMode: "mixed",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/roads", (_request, response) => {
  response.json(listRoads());
});

app.get("/api/data-sources", (_request, response) => {
  response.json(listDataSources());
});
app.get("/api/sources", (_request, response) => {
  response.json(listDataSources());
});

function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) return false;
  return !Number.isNaN(new Date(value).getTime());
}

app.get("/api/traffic/observations", (request, response) => {
  const intersectionId =
    typeof request.query.intersectionId === "string"
      ? request.query.intersectionId
      : undefined;
  const sourceId =
    typeof request.query.sourceId === "string"
      ? request.query.sourceId
      : undefined;
  const limit = request.query.limit === undefined ? 100 : Number(request.query.limit);

  if (intersectionId && !getIntersection(intersectionId)) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    response.status(400).json({ error: "Limit must be a whole number between 1 and 1000." });
    return;
  }

  response.json({
    dataMode: "mixed",
    observations: listTrafficObservations(intersectionId, sourceId, limit),
  });
});

app.post("/api/traffic/observations", requireOperator, (request, response) => {
  const body = request.body as Record<string, unknown>;

  const intersectionId =
    typeof body.intersectionId === "string" ? body.intersectionId : "";
  if (!getIntersection(intersectionId)) {
    response.status(400).json({ error: "Choose a valid monitored intersection." });
    return;
  }
  if (!isUtcTimestamp(body.observedAt)) {
    response.status(400).json({ error: "Observation time must be a valid UTC ISO timestamp." });
    return;
  }

  const categoryNames = [
    "cars",
    "buses",
    "motorcycles",
    "bicycles",
    "trucks",
    "otherVehicles",
  ] as const;
  const categories = Object.fromEntries(categoryNames.map((name) => [
    name,
    typeof body[name] === "number" ? body[name] : 0,
  ])) as Record<(typeof categoryNames)[number], number>;

  if (categoryNames.some((name) =>
    !Number.isSafeInteger(categories[name]) || categories[name] < 0
  )) {
    response.status(400).json({ error: "Vehicle categories must be non-negative whole numbers." });
    return;
  }

  const vehicleCount = categoryNames.reduce(
    (total, name) => total + categories[name],
    0,
  );
  if (typeof body.averageSpeedKmh !== "number"
    || !Number.isFinite(body.averageSpeedKmh)
    || body.averageSpeedKmh < 0
    || body.averageSpeedKmh > 300) {
    response.status(400).json({ error: "Average speed must be between 0 and 300 km/h." });
    return;
  }

  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";
  const observedAt = new Date(body.observedAt).toISOString();

  try {
    const observation = addTrafficObservation({
      intersectionId,
      sourceId: "manual",
      observedAt,
      vehicleCount,
      cars: categories.cars,
      buses: categories.buses,
      motorcycles: categories.motorcycles,
      bicycles: categories.bicycles,
      trucks: categories.trucks,
      otherVehicles: categories.otherVehicles,
      averageSpeedKmh: body.averageSpeedKmh,
      notes,
    });
    response.status(201).json({
      dataMode: "manual",
      observation,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("UNIQUE constraint")) {
      response.status(409).json({
        error: "A manual observation already exists for this intersection and time.",
      });
      return;
    }
    throw error;
  }
});

app.post("/api/traffic/observations/simulate", requireOperator, (request, response) => {
  const simulatedEnabled =
    process.env.NODE_ENV === "test"
    || process.env.ALLOW_SIMULATED_DATA !== "false";

  if (!simulatedEnabled) {
    response.status(403).json({
      error: "Simulated observations are disabled by server configuration.",
    });
    return;
  }

  const intersectionId =
    typeof request.body?.intersectionId === "string"
      ? request.body.intersectionId
      : listIntersections()[0]?.id;
  const intersection = intersectionId ? getIntersection(intersectionId) : undefined;
  if (!intersection) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }

  const reading = getTrafficReading(intersection);
  const categoryNames = ["cars", "buses", "motorcycles", "bicycles", "trucks", "otherVehicles"] as const;
  const remaining = Math.max(reading.vehiclesPerHour, 1);
  const cars = Math.round(remaining * 0.62);
  const buses = Math.round(remaining * 0.12);
  const motorcycles = Math.round(remaining * 0.11);
  const bicycles = Math.round(remaining * 0.05);
  const trucks = Math.round(remaining * 0.07);
  const otherVehicles = remaining - cars - buses - motorcycles - bicycles - trucks;
  const categories: Record<(typeof categoryNames)[number], number> = {
    cars,
    buses,
    motorcycles,
    bicycles,
    trucks,
    otherVehicles,
  };
  const vehicleCount = categoryNames.reduce((total, name) => total + categories[name], 0);
  const observation = addTrafficObservation({
    intersectionId: intersection.id,
    sourceId: "simulated",
    observedAt: new Date().toISOString(),
    vehicleCount,
    cars,
    buses,
    motorcycles,
    bicycles,
    trucks,
    otherVehicles,
    averageSpeedKmh: reading.speed,
    notes: "Generated by the development and testing simulator.",
  });

  response.status(201).json({
    dataMode: "simulated",
    observation,
  });
});

app.get("/api/traffic/observations/:id", (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    response.status(400).json({ error: "A valid observation ID is required." });
    return;
  }
  const observation = getTrafficObservation(id);
  if (!observation) {
    response.status(404).json({ error: "Traffic observation not found." });
    return;
  }
  response.json({
    dataMode: observation.sourceType,
    observation,
  });
});

app.get("/api/observations", (request, response) => {
  const intersectionId =
    typeof request.query.intersectionId === "string"
      ? request.query.intersectionId
      : undefined;
  response.json({
    dataMode: "mixed",
    observations: listTrafficObservations(intersectionId, undefined, 100),
  });
});

app.get("/api/traffic/analysis", (request, response) => {
  const intersectionId =
    typeof request.query.intersectionId === "string"
      ? request.query.intersectionId
      : undefined;
  const limit = request.query.limit === undefined ? 100 : Number(request.query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    response.status(400).json({ error: "Limit must be a whole number between 1 and 1000." });
    return;
  }
  response.json({
    dataMode: "derived",
    analyses: listTrafficAnalysis(intersectionId, limit),
  });
});

app.post("/api/traffic/analysis", requireOperator, (request, response) => {
  const body = request.body as Record<string, unknown>;
  const intersectionId =
    typeof body.intersectionId === "string" ? body.intersectionId : null;
  if (intersectionId && !getIntersection(intersectionId)) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }
  if (!isUtcTimestamp(body.periodStart) || !isUtcTimestamp(body.periodEnd)) {
    response.status(400).json({ error: "Period start and end must be UTC ISO timestamps." });
    return;
  }

  const periodStart = new Date(body.periodStart).toISOString();
  const periodEnd = new Date(body.periodEnd).toISOString();
  if (periodEnd < periodStart) {
    response.status(400).json({ error: "Period end must not precede period start." });
    return;
  }

  const sourceId =
    typeof body.sourceId === "string" ? body.sourceId : "simulated";
  if (!listDataSources().some((source) => source.id === sourceId)) {
    response.status(400).json({ error: "Choose a valid data source." });
    return;
  }
  let observations = listTrafficObservations(intersectionId ?? undefined, sourceId, 1000);
  observations = observations.filter((observation) =>
    observation.observedAt >= periodStart
    && observation.observedAt <= periodEnd
  );

  const result = analyzeTrafficObservations(observations);
  const analysis = addTrafficAnalysis({
    intersectionId,
    sourceId,
    method: result.method,
    periodStart,
    periodEnd,
    averageVolume: result.averageVolume,
    averageSpeedKmh: result.averageSpeedKmh,
    congestion: result.congestion,
    peakHour: result.peakHour,
    unusualIncrease: result.unusualIncrease,
    thresholds: JSON.stringify(result.thresholds),
  });

  if (result.unusualIncrease) {
    addTrafficAlert({
      intersectionId,
      alertType: "unusual_increase",
      severity: "high",
      title: "Unusual traffic increase detected",
      message: "The latest observation exceeds the configured historical baseline.",
    });
  }

  response.status(201).json({
    dataMode: sourceId === "simulated" ? "simulated" : "derived",
    analysis,
  });
});

app.get("/api/alerts", (request, response) => {
  const status =
    typeof request.query.status === "string"
      ? request.query.status
      : undefined;
  if (status && !["open", "acknowledged", "resolved"].includes(status)) {
    response.status(400).json({ error: "Choose a valid alert status." });
    return;
  }
  response.json({
    dataMode: "derived",
    alerts: listTrafficAlerts(status as "open" | "acknowledged" | "resolved" | undefined),
  });
});

app.patch("/api/alerts/:id/status", requireOperator, (request, response) => {
  const id = Number(request.params.id);
  const status = request.body?.status;
  if (!Number.isSafeInteger(id) || id < 1) {
    response.status(400).json({ error: "A valid alert ID is required." });
    return;
  }
  if (!["open", "acknowledged", "resolved"].includes(status)) {
    response.status(400).json({ error: "Choose open, acknowledged, or resolved." });
    return;
  }
  if (!updateTrafficAlertStatus(id, status)) {
    response.status(404).json({ error: "Alert not found." });
    return;
  }
  response.json(getTrafficAlert(id));
});

function buildDashboard() {
  const intersections = listIntersections();
  const readings = intersections.map((intersection) => ({
    ...intersection,
    ...getTrafficReading(intersection),
  }));

  const incidents = listIncidents();
  const averageSpeed = Math.round(readings.reduce((total, item) => total + item.speed, 0) / readings.length);
  const severeCount = readings.filter((item) => item.congestion === "Severe").length;

  const observations = listTrafficObservations(undefined, undefined, 1000);
  const manualTrafficTrend = buildManualTrafficTrend(observations);
  const trend = manualTrafficTrend.points;
  const analyses = listTrafficAnalysis(undefined, 50);
  const alerts = listTrafficAlerts("open");

  return {
    summary: {
      monitoredIntersections: readings.length,
      averageSpeed,
      activeIncidents: countActiveIncidents(),
      adaptiveSignals: intersections.filter((item) => item.mode === "adaptive").length,
      congestionIndex: Math.round((1 - averageSpeed / 50) * 100),
      severeCongestion: severeCount,
      recordedObservations: observations.length,
      openAlerts: alerts.length,
    },
    intersections: readings,
    incidents: incidents.slice(0, 8),
    observations: observations.slice(0, 20),
    analysis: analyses.slice(0, 20),
    alerts: alerts.slice(0, 20),
    recommendations: buildTrafficRecommendations(readings, incidents.slice(0, 8)),
    trend,
    trendSource: manualTrafficTrend.source,
    forecast: manualTrafficTrend.source === "manual" ? buildTrafficForecast(trend) : null,
    updatedAt: new Date().toISOString(),
    dataMode: "mixed",
  };
}

app.get("/api/dashboard", (_request, response) => {
  response.json(buildDashboard());
});

app.get("/api/events", (_request, response) => {
  response.set({
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream",
    "X-Accel-Buffering": "no",
  });
  response.flushHeaders();

  const sendDashboard = () => {
    response.write(`data: ${JSON.stringify(buildDashboard())}\n\n`);
  };

  sendDashboard();
  const interval = setInterval(() => {
    try {
      sendDashboard();
    } catch (error) {
      console.error("Unable to publish a live dashboard update:", error);
      clearInterval(interval);
      response.end();
    }
  }, 5_000);

  response.on("close", () => clearInterval(interval));
});

app.get("/api/intersections", (_request, response) => {
  response.json(listIntersections().map((intersection) => ({
    ...intersection,
    ...getTrafficReading(intersection),
  })));
});

app.get("/api/traffic/history", (request, response) => {
  const intersectionId = request.query.intersectionId;
  const requestedLimit = request.query.limit;
  const limit = requestedLimit === undefined ? 100 : Number(requestedLimit);

  if (intersectionId !== undefined && typeof intersectionId !== "string") {
    response.status(400).json({ error: "Choose a valid monitored intersection." });
    return;
  }
  if (intersectionId && !getIntersection(intersectionId)) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    response.status(400).json({ error: "History limit must be a whole number between 1 and 1000." });
    return;
  }

  response.json({
    intersectionId: intersectionId ?? null,
    readings: listTrafficHistory(intersectionId, limit),
  });
});

function summarizeIntersection(intersection: ReturnType<typeof getIntersection>) {
  if (!intersection) {
    return null;
  }

  const reading = getTrafficReading(intersection);
  let priority: "critical" | "high" | "medium" | "low";
  let recommendation: string;

  if (reading.congestion === "Severe") {
    priority = "critical";
    recommendation = "Urgent review required: severe congestion detected.";
  } else if (reading.congestion === "Heavy") {
    priority = "high";
    recommendation = "Monitor closely and review adaptive signal settings.";
  } else if (reading.congestion === "Moderate") {
    priority = "medium";
    recommendation = "Monitor traffic flow for increasing congestion.";
  } else {
    priority = "low";
    recommendation = "Traffic flow is clear. Continue routine monitoring.";
  }

  return {
    ...intersection,
    ...reading,
    signalMode: intersection.mode,
    priority,
    recommendation,
  };
}

app.get("/api/intersections/:id", (request, response) => {
  const intersection = getIntersection(request.params.id);
  if (!intersection) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }

  const summary = summarizeIntersection(intersection);
  if (!summary) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }

  response.json({
    dataMode: "simulated",
    updatedAt: new Date().toISOString(),
    intersection: summary,
  });
});

app.get("/api/monitoring/:id", (request, response) => {
  const intersection = getIntersection(request.params.id);
  if (!intersection) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }

  const summary = summarizeIntersection(intersection);
  if (!summary) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }

  response.json({
    dataMode: "simulated",
    updatedAt: new Date().toISOString(),
    intersection: {
      intersectionId: summary.id,
      name: summary.name,
      district: summary.district,
      congestion: summary.congestion,
      vehiclesPerHour: summary.vehiclesPerHour,
      speed: summary.speed,
      waitSeconds: summary.waitSeconds,
      signalPhase: summary.signalPhase,
      signalMode: summary.signalMode,
      priority: summary.priority,
      recommendation: summary.recommendation,
    },
  });
});

app.get("/api/monitoring", (_request, response) => {
  const intersections = listIntersections();

  const monitoring = intersections.map((intersection) => {
    const reading = getTrafficReading(intersection);

    let priority: "critical" | "high" | "medium" | "low";
    let recommendation: string;

    if (reading.congestion === "Severe") {
      priority = "critical";
      recommendation =
        "Urgent review required: severe congestion detected.";
    } else if (reading.congestion === "Heavy") {
      priority = "high";
      recommendation =
        "Monitor closely and review adaptive signal settings.";
    } else if (reading.congestion === "Moderate") {
      priority = "medium";
      recommendation =
        "Monitor traffic flow for increasing congestion.";
    } else {
      priority = "low";
      recommendation =
        "Traffic flow is clear. Continue routine monitoring.";
    }

    return {
      intersectionId: intersection.id,
      name: intersection.name,
      district: intersection.district,
      congestion: reading.congestion,
      vehiclesPerHour: reading.vehiclesPerHour,
      speed: reading.speed,
      waitSeconds: reading.waitSeconds,
      signalPhase: reading.signalPhase,
      signalMode: intersection.mode,
      priority,
      recommendation,
    };
  });

  const priorityOrder = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };

  monitoring.sort(
    (a, b) => priorityOrder[a.priority] - priorityOrder[b.priority],
  );

  response.json({
    dataMode: "simulated",
    updatedAt: new Date().toISOString(),
    totalIntersections: monitoring.length,
    alerts: monitoring.filter(
      (item) => item.priority === "critical" || item.priority === "high",
    ).length,
    intersections: monitoring,
  });
});


app.post("/api/intersections/:id/optimize", requireOperator, (request, response) => {
  const intersectionId = request.params.id;
  if (typeof intersectionId !== "string") {
    response.status(400).json({ error: "A valid intersection ID is required." });
    return;
  }
  
  const intersection = getIntersection(intersectionId);
  if (!intersection) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }
  const updated = updateSignalMode(intersection.id, intersection.mode === "adaptive" ? "fixed" : "adaptive");
  response.json(updated);
});

app.get("/api/incidents", (_request, response) => {
  response.json(listIncidents());
});

app.get("/api/incidents/:id", (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    response.status(400).json({ error: "A valid incident ID is required." });
    return;
  }

  const incident = getIncident(id);
  if (!incident) {
    response.status(404).json({ error: "Incident not found." });
    return;
  }

  response.json(incident);
});

app.post("/api/incidents", (request, response) => {
  const body: unknown = request.body;
  if (!body || typeof body !== "object") {
    response.status(400).json({ error: "A JSON incident payload is required." });
    return;
  }

  const input = body as Record<string, unknown>;
  const validSeverities: IncidentSeverity[] = ["low", "medium", "high", "critical"];
  const location = typeof input.location === "string" ? input.location.trim() : "";
  const type = typeof input.type === "string" ? input.type.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const intersectionId = input.intersectionId === null || input.intersectionId === ""
    ? null
    : typeof input.intersectionId === "string" ? input.intersectionId : undefined;

  if (!location || location.length > 120 || !type || type.length > 80) {
    response.status(400).json({ error: "Location (1–120 characters) and incident type (1–80 characters) are required." });
    return;
  }
  if (!validSeverities.includes(input.severity as IncidentSeverity)) {
    response.status(400).json({ error: "Choose a valid incident severity." });
    return;
  }
  if (description.length > 500) {
    response.status(400).json({ error: "Description must be 500 characters or fewer." });
    return;
  }
  if (intersectionId === undefined || (intersectionId && !getIntersection(intersectionId))) {
    response.status(400).json({ error: "Choose a valid monitored intersection or enter an unmonitored location." });
    return;
  }

  const incident = addIncident({
    intersectionId,
    location,
    type,
    severity: input.severity as IncidentSeverity,
    status: "open",
    description,
  });
  addAuditLog({
    actor: "community-report",
    role: "reporter",
    action: "incident.created",
    entityType: "incident",
    entityId: String(incident.id),
    details: JSON.stringify({ location, type, severity: incident.severity }),
    ipAddress: request.ip,
  });
  response.status(201).json(incident);
});

app.patch("/api/incidents/:id/status", requireOperator, (request, response) => {
  const id = Number(request.params.id);
  const status = request.body?.status as IncidentStatus;
  const note = typeof request.body?.note === "string" ? request.body.note.trim() : "";
  const validStatuses: IncidentStatus[] = ["open", "investigating", "resolved"];

  if (!Number.isSafeInteger(id) || id < 1) {
    response.status(400).json({ error: "A valid incident ID is required." });
    return;
  }
  if (!validStatuses.includes(status)) {
    response.status(400).json({ error: "Choose open, investigating, or resolved." });
    return;
  }
  if (!updateIncidentStatus(id, status, note, "operator")) {
    response.status(404).json({ error: "Incident not found." });
    return;
  }

  response.json(getIncident(id));
});

app.get("/api/incidents/:id/updates", (request, response) => {
  const id = Number(request.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    response.status(400).json({ error: "A valid incident ID is required." });
    return;
  }
  if (!getIncident(id)) {
    response.status(404).json({ error: "Incident not found." });
    return;
  }
  response.json({ updates: listIncidentUpdates(id) });
});

app.get("/api/audit", requireOperator, (request, response) => {
  const limit = request.query.limit === undefined ? 200 : Number(request.query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    response.status(400).json({ error: "Limit must be a whole number between 1 and 1000." });
    return;
  }
  response.json({ records: listAuditLog(limit) });
});

app.post("/api/admin/backups", requireOperator, (request, response) => {
  try {
    const backupDirectory = resolve(process.env.TRAFFIC_BACKUP_DIR ?? "data/backups");
    mkdirSync(backupDirectory, { recursive: true });
    const filename = `traffic-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`;
    const backupPath = join(backupDirectory, filename);
    database.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
    addAuditLog({
      actor: "operator",
      role: "operator",
      action: "database.backup_created",
      entityType: "database",
      entityId: filename,
      ipAddress: request.ip,
    });
    response.status(201).json({ filename, backupPath });
  } catch (error) {
    console.error("Database backup failed:", error);
    response.status(500).json({ error: "Unable to create database backup." });
  }
});

app.get("/api/status", (_request, response) => {
  try {
    checkDatabaseConnection();
  } catch (error) {
    console.error("Database status check failed:", error);
    response.status(503).json({
      status: "error",
      database: "unavailable",
      dataMode: "mixed",
      timestamp: new Date().toISOString(),
    });
    return;
  }
  response.json({
    status: "ok",
    database: "connected",
    dataMode: "mixed",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/traffic", (request, response) => {
  const intersectionId =
    typeof request.query.intersectionId === "string"
      ? request.query.intersectionId
      : undefined;
  response.json({
    dataMode: "mixed",
    observations: listTrafficObservations(intersectionId, undefined, 100),
  });
});

app.post("/api/optimize/:id", requireOperator, (request, response) => {
  const intersectionId = request.params.id;
  if (typeof intersectionId !== "string") {
    response.status(400).json({ error: "A valid intersection ID is required." });
    return;
  }
  const intersection = getIntersection(intersectionId);
  if (!intersection) {
    response.status(404).json({ error: "Intersection not found." });
    return;
  }
  const updated = updateSignalMode(
    intersection.id,
    intersection.mode === "adaptive" ? "fixed" : "adaptive",
  );
  response.json(updated);
});

app.get("/api/incident", (_request, response) => {
  response.json(listIncidents());
});

app.post("/api/incident", (request, response) => {
  const input = request.body as Record<string, unknown>;
  const location = typeof input.location === "string" ? input.location.trim() : "";
  const type = typeof input.type === "string" ? input.type.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const severity = input.severity as IncidentSeverity;
  const intersectionId =
    input.intersectionId === null || input.intersectionId === ""
      ? null
      : typeof input.intersectionId === "string"
        ? input.intersectionId
        : undefined;
  const validSeverities: IncidentSeverity[] = ["low", "medium", "high", "critical"];

  if (!location || location.length > 120 || !type || type.length > 80) {
    response.status(400).json({
      error: "Location (1-120 characters) and incident type (1-80 characters) are required.",
    });
    return;
  }
  if (!validSeverities.includes(severity)) {
    response.status(400).json({ error: "Choose a valid incident severity." });
    return;
  }
  if (intersectionId === undefined || (intersectionId && !getIntersection(intersectionId))) {
    response.status(400).json({ error: "Choose a valid monitored intersection or null." });
    return;
  }
  if (description.length > 500) {
    response.status(400).json({ error: "Description must be 500 characters or fewer." });
    return;
  }

  const incident = addIncident({
    intersectionId,
    location,
    type,
    severity,
    status: "open",
    description,
  });
  addAuditLog({
    actor: "community-report",
    role: "reporter",
    action: "incident.created",
    entityType: "incident",
    entityId: String(incident.id),
    details: JSON.stringify({ location, type, severity }),
    ipAddress: request.ip,
  });
  response.status(201).json(incident);
});

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "API endpoint not found." });
});

app.use((
  error: unknown,
  _request: express.Request,
  response: express.Response,
  _next: express.NextFunction,
) => {
  if (error instanceof SyntaxError && "body" in error) {
    response.status(400).json({ error: "Request body must contain valid JSON." });
    return;
  }

  console.error("Unhandled API request error:", error);
  response.status(500).json({ error: "An unexpected server error occurred." });
});

const builtFrontend = resolve("dist/client");
if (existsSync(join(builtFrontend, "index.html"))) {
  app.use(express.static(builtFrontend));
  app.get("/{*path}", (_request, response) => response.sendFile(join(builtFrontend, "index.html")));
}

export { app };

if (process.env.NODE_ENV !== "test") {
  try {
    database.exec(`
      DELETE FROM traffic_observations
      WHERE observed_at < datetime('now', '-365 days');
      DELETE FROM audit_log
      WHERE created_at < datetime('now', '-365 days');
    `);
  } catch (error) {
    console.error("Unable to apply initial data retention:", error);
  }

  const recordSnapshot = () => {
    const readings = listIntersections().map((intersection) => ({
      ...getTrafficReading(intersection),
    }));
    recordTrafficReadings(readings);
  };

  try {
    recordSnapshot();
  } catch (error) {
    console.error("Unable to record the initial traffic snapshot:", error);
    throw error;
  }

  const snapshotTimer = setInterval(() => {
    try {
      recordSnapshot();
    } catch (error) {
      console.error("Unable to record a traffic snapshot:", error);
    }
  }, 60_000);
  snapshotTimer.unref();

  app.listen(port, () => {
    console.log(`Aykel Connect API listening on http://localhost:${port}`);
  });
}