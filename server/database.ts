
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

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

export interface IncidentUpdate {
  id: number;
  incidentId: number;
  previousStatus: IncidentStatus | null;
  status: IncidentStatus;
  note: string;
  actor: string;
  createdAt: string;
}

export interface AuditLogRecord {
  id: number;
  actor: string;
  role: "admin" | "operator" | "reporter" | "system";
  action: string;
  entityType: string;
  entityId: string | null;
  details: string;
  ipAddress: string | null;
  createdAt: string;
}

const seedIntersections: Omit<Intersection, "mode">[] = [
  {
    id: "j-01",
    name: "Bole Road",
    district: "Bole",
    latitude: 8.992525,
    longitude: 38.778964,
    dailyVehicles: 28400,
  },
  {
    id: "j-02",
    name: "Mexico Square",
    district: "Kirkos",
    latitude: 9.010223,
    longitude: 38.744509,
    dailyVehicles: 21900,
  },
  {
    id: "j-03",
    name: "Meskel Square",
    district: "Kirkos",
    latitude: 9.010630,
    longitude: 38.761270,
    dailyVehicles: 17200,
  },
  {
    id: "j-04",
    name: "CMC Road",
    district: "Yeka",
    latitude: 9.019770,
    longitude: 38.847580,
    dailyVehicles: 24100,
  },
  {
    id: "j-05",
    name: "Piassa Road",
    district: "Arada",
    latitude: 9.033698,
    longitude: 38.754754,
    dailyVehicles: 14600,
  },
  {
    id: "j-06",
    name: "Africa Avenue",
    district: "Bole",
    latitude: 9.007040,
    longitude: 38.766400,
    dailyVehicles: 19800,
  },
  {
    id: "j-07",
    name: "Churchill Avenue",
    district: "Arada",
    latitude: 9.031537,
    longitude: 38.751292,
    dailyVehicles: 16600,
  },
  {
    id: "j-08",
    name: "Kazanchis",
    district: "Kirkos",
    latitude: 9.015928,
    longitude: 38.771222,
    dailyVehicles: 23100,
  },
];

const legacyIntersectionNames = [
  { id: "j-01", oldName: "Central & 5th", name: "Bole Road", district: "Bole", dailyVehicles: 28400 },
  { id: "j-02", oldName: "Market & Pine", name: "Mexico Square", district: "Kirkos", dailyVehicles: 21900 },
  { id: "j-03", oldName: "Riverside & 8th", name: "Meskel Square", district: "Kirkos", dailyVehicles: 17200 },
  { id: "j-04", oldName: "Union & Grand", name: "CMC Road", district: "Yeka", dailyVehicles: 24100 },
  { id: "j-05", oldName: "Parkway & 12th", name: "Piassa Road", district: "Arada", dailyVehicles: 14600 },
  { id: "j-06", oldName: "Harbor & Bay", name: "Africa Avenue", district: "Bole", dailyVehicles: 19800 },
  { id: "j-07", oldName: "Oak & University", name: "Churchill Avenue", district: "Arada", dailyVehicles: 16600 },
  { id: "j-08", oldName: "Broadway & Elm", name: "Kazanchis", district: "Kirkos", dailyVehicles: 23100 },
];

const databasePath = resolve(
  process.env.TRAFFIC_DB_PATH ?? "data/traffic.sqlite",
);

mkdirSync(dirname(databasePath), { recursive: true });

export const database = new DatabaseSync(databasePath);

database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS intersections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    district TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    daily_vehicles INTEGER NOT NULL,
    mode TEXT NOT NULL DEFAULT 'adaptive'
      CHECK (mode IN ('adaptive', 'fixed'))
  );

  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    intersection_id TEXT REFERENCES intersections(id),
    location TEXT NOT NULL,
    type TEXT NOT NULL,
    severity TEXT NOT NULL
      CHECK (severity IN ('low', 'medium', 'high', 'critical')),
    status TEXT NOT NULL DEFAULT 'open'
      CHECK (status IN ('open', 'investigating', 'resolved')),
    description TEXT NOT NULL DEFAULT '',
    reported_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS traffic_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    intersection_id TEXT NOT NULL REFERENCES intersections(id),
    vehicles_per_hour INTEGER NOT NULL,
    speed REAL NOT NULL,
    congestion TEXT NOT NULL
      CHECK (congestion IN ('Clear', 'Moderate', 'Heavy', 'Severe')),
    signal_phase TEXT NOT NULL
      CHECK (signal_phase IN ('Green', 'Yellow', 'Red')),
    wait_seconds INTEGER NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS incidents_status_severity_reported_at
    ON incidents (status, severity, reported_at DESC);

  CREATE INDEX IF NOT EXISTS traffic_history_intersection_recorded_at
    ON traffic_history (intersection_id, recorded_at DESC, id DESC);
`);

const intersectionColumns = database.prepare(
  "PRAGMA table_info(intersections)",
).all() as Array<{ name: string }>;
const intersectionColumnNames = new Set(
  intersectionColumns.map((column) => column.name),
);

if (!intersectionColumnNames.has("road_id")) {
  database.exec(
    "ALTER TABLE intersections ADD COLUMN road_id TEXT REFERENCES roads(id)",
  );
}
if (!intersectionColumnNames.has("location_status")) {
  database.exec(
    "ALTER TABLE intersections ADD COLUMN location_status TEXT NOT NULL DEFAULT 'schematic'",
  );
}
if (!intersectionColumnNames.has("location_source")) {
  database.exec(
    "ALTER TABLE intersections ADD COLUMN location_source TEXT NOT NULL DEFAULT 'development_demo'",
  );
}

const migrationPath = resolve("server/migrations/001_phase1_foundation.sql");
if (existsSync(migrationPath)) {
  const migration = readFileSync(migrationPath, "utf8");
  database.exec(migration);
} else {
  throw new Error(`Required database migration not found: ${migrationPath}`);
}

const governanceMigrationPath = resolve("server/migrations/002_operations_governance.sql");
if (existsSync(governanceMigrationPath)) {
  database.exec(readFileSync(governanceMigrationPath, "utf8"));
} else {
  throw new Error(`Required database migration not found: ${governanceMigrationPath}`);
}

const trafficHistoryColumns = database.prepare(
  "PRAGMA table_info(traffic_history)",
).all() as Array<{ name: string }>;
if (!trafficHistoryColumns.some((column) => column.name === "source_id")) {
  database.exec(
    "ALTER TABLE traffic_history ADD COLUMN source_id TEXT NOT NULL DEFAULT 'simulated'",
  );
}

const seedIntersection = database.prepare(`
  INSERT OR IGNORE INTO intersections
    (id, name, district, latitude, longitude, daily_vehicles)
  VALUES (?, ?, ?, ?, ?, ?)
`);

for (const intersection of seedIntersections) {
  seedIntersection.run(
    intersection.id,
    intersection.name,
    intersection.district,
    intersection.latitude,
    intersection.longitude,
    intersection.dailyVehicles,
  );
}

// Update coordinates for existing database records.
// This preserves existing incidents, signal modes, and traffic history.
const updateIntersectionCoordinates = database.prepare(`
  UPDATE intersections
  SET latitude = ?, longitude = ?
  WHERE id = ?
`);

for (const intersection of seedIntersections) {
  updateIntersectionCoordinates.run(
    intersection.latitude,
    intersection.longitude,
    intersection.id,
  );
}

const storedIntersections = database.prepare(
  "SELECT id, name FROM intersections",
).all() as Array<{ id: string; name: string }>;

const intersectionsToRename = legacyIntersectionNames.filter((legacy) =>
  storedIntersections.some(
    (stored) => stored.id === legacy.id && stored.name === legacy.oldName,
  ),
);

if (intersectionsToRename.length > 0) {
  const backupPath = `${databasePath}.pre-addis-${new Date()
    .toISOString()
    .replace(/[:.]/g, "-")}.sqlite`;

  database.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);

  const updateIntersection = database.prepare(`
    UPDATE intersections
    SET name = ?, district = ?, daily_vehicles = ?
    WHERE id = ? AND name = ?
  `);

  const updateIncidentLocation = database.prepare(`
    UPDATE incidents
    SET location = ?
    WHERE intersection_id = ? AND location = ?
  `);

  database.exec("BEGIN IMMEDIATE");

  try {
    for (const intersection of intersectionsToRename) {
      updateIntersection.run(
        intersection.name,
        intersection.district,
        intersection.dailyVehicles,
        intersection.id,
        intersection.oldName,
      );

      updateIncidentLocation.run(
        intersection.name,
        intersection.id,
        intersection.oldName,
      );
    }

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

const incidentCount = database.prepare(
  "SELECT COUNT(*) AS count FROM incidents",
).get() as { count: number };

if (incidentCount.count === 0) {
  const addIncident = database.prepare(`
    INSERT INTO incidents
      (intersection_id, location, type, severity, status, description, reported_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))
  `);

  addIncident.run(
    "j-04",
    "CMC Road",
    "Vehicle collision",
    "high",
    "investigating",
    "Two vehicles blocking the eastbound lane.",
    "-12 minutes",
  );

  addIncident.run(
    "j-06",
    "Africa Avenue",
    "Roadwork",
    "medium",
    "open",
    "Utility work reducing northbound traffic to one lane.",
    "-34 minutes",
  );

  addIncident.run(
    "j-02",
    "Mexico Square",
    "Signal malfunction",
    "critical",
    "open",
    "Pedestrian signal reported unresponsive.",
    "-58 minutes",
  );
}

export function listIntersections(): Intersection[] {
  return database.prepare(`
    SELECT
      id,
      name,
      district,
      latitude,
      longitude,
      daily_vehicles AS dailyVehicles,
      mode
    FROM intersections
    ORDER BY district, name
  `).all() as unknown as Intersection[];
}

export function getIntersection(id: string): Intersection | undefined {
  return database.prepare(`
    SELECT
      id,
      name,
      district,
      latitude,
      longitude,
      daily_vehicles AS dailyVehicles,
      mode
    FROM intersections
    WHERE id = ?
  `).get(id) as Intersection | undefined;
}

export function listIncidents(): Incident[] {
  return database.prepare(`
    SELECT
      id,
      intersection_id AS intersectionId,
      location,
      type,
      severity,
      status,
      description,
      reported_at AS reportedAt
    FROM incidents
    ORDER BY
      CASE status
        WHEN 'open' THEN 0
        WHEN 'investigating' THEN 1
        ELSE 2
      END,
      CASE severity
        WHEN 'critical' THEN 0
        WHEN 'high' THEN 1
        WHEN 'medium' THEN 2
        ELSE 3
      END,
      reported_at DESC
    LIMIT 30
  `).all() as unknown as Incident[];
}

export function countActiveIncidents(): number {
  const result = database.prepare(
    "SELECT COUNT(*) AS count FROM incidents WHERE status != 'resolved'",
  ).get() as { count: number };

  return result.count;
}

export function addIncident(
  input: Omit<Incident, "id" | "reportedAt">,
): Incident {
  const result = database.prepare(`
    INSERT INTO incidents
      (intersection_id, location, type, severity, status, description)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    input.intersectionId,
    input.location,
    input.type,
    input.severity,
    input.status,
    input.description,
  );

  return database.prepare(`
    SELECT
      id,
      intersection_id AS intersectionId,
      location,
      type,
      severity,
      status,
      description,
      reported_at AS reportedAt
    FROM incidents
    WHERE id = ?
  `).get(Number(result.lastInsertRowid)) as unknown as Incident;
}

export function updateIncidentStatus(
  id: number,
  status: IncidentStatus,
  note = "",
  actor = "operator",
): boolean {
  const current = getIncident(id);
  if (!current || current.status === status) {
    return false;
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    const result = database.prepare(
      "UPDATE incidents SET status = ? WHERE id = ?",
    ).run(status, id);
    if (result.changes > 0) {
      database.prepare(`
        INSERT INTO incident_updates
          (incident_id, previous_status, status, note, actor)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, current.status, status, note.slice(0, 500), actor);
      addAuditLog({
        actor,
        role: "operator",
        action: "incident.status_changed",
        entityType: "incident",
        entityId: String(id),
        details: JSON.stringify({ previousStatus: current.status, status, note: note.slice(0, 500) }),
      });
    }
    database.exec("COMMIT");
    return result.changes > 0;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function updateSignalMode(
  id: string,
  mode: SignalMode,
): Intersection | undefined {
  database.prepare(
    "UPDATE intersections SET mode = ? WHERE id = ?",
  ).run(mode, id);

  return getIntersection(id);
}

export function getIncident(id: number): Incident | undefined {
  return database.prepare(`
    SELECT
      id,
      intersection_id AS intersectionId,
      location,
      type,
      severity,
      status,
      description,
      reported_at AS reportedAt
    FROM incidents
    WHERE id = ?
  `).get(id) as Incident | undefined;
}

export function listIncidentUpdates(incidentId: number): IncidentUpdate[] {
  return database.prepare(`
    SELECT
      id,
      incident_id AS incidentId,
      previous_status AS previousStatus,
      status,
      note,
      actor,
      created_at AS createdAt
    FROM incident_updates
    WHERE incident_id = ?
    ORDER BY created_at DESC, id DESC
  `).all(incidentId) as unknown as IncidentUpdate[];
}

export function addAuditLog(input: {
  actor: string;
  role: AuditLogRecord["role"];
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: string;
  ipAddress?: string | null;
}): void {
  database.prepare(`
    INSERT INTO audit_log
      (actor, role, action, entity_type, entity_id, details, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.actor.slice(0, 120),
    input.role,
    input.action.slice(0, 120),
    input.entityType.slice(0, 120),
    input.entityId ?? null,
    input.details ?? "{}",
    input.ipAddress ?? null,
  );
}

export function listAuditLog(limit = 200): AuditLogRecord[] {
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
  return database.prepare(`
    SELECT
      id,
      actor,
      role,
      action,
      entity_type AS entityType,
      entity_id AS entityId,
      details,
      ip_address AS ipAddress,
      created_at AS createdAt
    FROM audit_log
    ORDER BY created_at DESC, id DESC
    LIMIT ?
  `).all(safeLimit) as unknown as AuditLogRecord[];
}

export interface TrafficHistoryRecord {
  id: number;
  intersectionId: string;
  vehiclesPerHour: number;
  speed: number;
  congestion: "Clear" | "Moderate" | "Heavy" | "Severe";
  signalPhase: "Green" | "Yellow" | "Red";
  waitSeconds: number;
  recordedAt: string;
  sourceId?: string;
}

export interface Road {
  id: string;
  name: string;
  nameSource: string;
  locationStatus: "verified" | "schematic" | "pending_verification";
  createdAt: string;
  updatedAt: string;
}

export interface DataSource {
  id: string;
  name: string;
  sourceType: "manual" | "simulated" | "external";
  description: string;
  isActive: boolean;
  createdAt: string;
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
  recordedBy: string | null;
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
  congestion: "Clear" | "Moderate" | "Heavy" | "Severe";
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
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  message: string;
  status: "open" | "acknowledged" | "resolved";
  createdAt: string;
  updatedAt: string;
}

export function recordTrafficReading(
  input: Omit<TrafficHistoryRecord, "id" | "recordedAt">,
): void {
  database.prepare(`
    INSERT INTO traffic_history (
      intersection_id,
      vehicles_per_hour,
      speed,
      congestion,
      signal_phase,
      wait_seconds,
      source_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.intersectionId,
    input.vehiclesPerHour,
    input.speed,
    input.congestion,
    input.signalPhase,
    input.waitSeconds,
    input.sourceId ?? "simulated",
  );
}

export function listTrafficHistory(
  intersectionId?: string,
  limit = 100,
): TrafficHistoryRecord[] {
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));

  if (intersectionId) {
    return database.prepare(`
      SELECT
        id,
        intersection_id AS intersectionId,
        vehicles_per_hour AS vehiclesPerHour,
        speed,
        congestion,
        signal_phase AS signalPhase,
        wait_seconds AS waitSeconds,
        source_id AS sourceId,
        recorded_at AS recordedAt
      FROM traffic_history
      WHERE intersection_id = ?
      ORDER BY recorded_at DESC, id DESC
      LIMIT ?
    `).all(intersectionId, safeLimit) as unknown as TrafficHistoryRecord[];
  }

  return database.prepare(`
    SELECT
      id,
      intersection_id AS intersectionId,
      vehicles_per_hour AS vehiclesPerHour,
      speed,
      congestion,
      signal_phase AS signalPhase,
      wait_seconds AS waitSeconds,
      source_id AS sourceId,
      recorded_at AS recordedAt
    FROM traffic_history
    ORDER BY recorded_at DESC, id DESC
    LIMIT ?
  `).all(safeLimit) as unknown as TrafficHistoryRecord[];
}

export function recordTrafficReadings(
  readings: Array<Omit<TrafficHistoryRecord, "id" | "recordedAt">>,
): void {
  if (readings.length === 0) {
    return;
  }

  const insert = database.prepare(`
    INSERT INTO traffic_history (
      intersection_id,
      vehicles_per_hour,
      speed,
      congestion,
      signal_phase,
      wait_seconds,
      source_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  database.exec("BEGIN IMMEDIATE");

  try {
    for (const reading of readings) {
      insert.run(
        reading.intersectionId,
        reading.vehiclesPerHour,
        reading.speed,
        reading.congestion,
        reading.signalPhase,
        reading.waitSeconds,
        reading.sourceId ?? "simulated",
      );
    }

    database.prepare(
      "DELETE FROM traffic_history WHERE recorded_at < datetime('now', '-30 days')",
    ).run();

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function listRoads(): Road[] {
  return database.prepare(`
    SELECT
      id,
      name,
      name_source AS nameSource,
      location_status AS locationStatus,
      created_at AS createdAt,
      updated_at AS updatedAt
    FROM roads
    ORDER BY name
  `).all() as unknown as Road[];
}

export function listDataSources(): DataSource[] {
  return database.prepare(`
    SELECT
      id,
      name,
      source_type AS sourceType,
      description,
      is_active AS isActive,
      created_at AS createdAt
    FROM data_sources
    ORDER BY source_type, name
  `).all().map((row) => {
    const source = row as unknown as Omit<DataSource, "isActive"> & { isActive: number };
    return { ...source, isActive: source.isActive === 1 };
  });
}

export interface ObservationInput {
  intersectionId: string;
  sourceId: "manual" | "simulated" | "external" | string;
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
  recordedBy?: string | null;
}

export function addTrafficObservation(input: ObservationInput): TrafficObservation {
  const result = database.prepare(`
    INSERT INTO traffic_observations (
      intersection_id, source_id, observed_at, vehicle_count,
      cars, buses, motorcycles, bicycles, trucks, other_vehicles,
      average_speed_kmh, notes, recorded_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.intersectionId,
    input.sourceId,
    input.observedAt,
    input.vehicleCount,
    input.cars,
    input.buses,
    input.motorcycles,
    input.bicycles,
    input.trucks,
    input.otherVehicles,
    input.averageSpeedKmh,
    input.notes,
    input.recordedBy ?? null,
  );

  return getTrafficObservation(Number(result.lastInsertRowid))!;
}

export function getTrafficObservation(id: number): TrafficObservation | undefined {
  return database.prepare(`
    SELECT
      o.id,
      o.intersection_id AS intersectionId,
      o.source_id AS sourceId,
      s.source_type AS sourceType,
      o.observed_at AS observedAt,
      o.vehicle_count AS vehicleCount,
      o.cars,
      o.buses,
      o.motorcycles,
      o.bicycles,
      o.trucks,
      o.other_vehicles AS otherVehicles,
      o.average_speed_kmh AS averageSpeedKmh,
      o.notes,
      o.recorded_by AS recordedBy,
      o.recorded_at AS recordedAt
    FROM traffic_observations o
    JOIN data_sources s ON s.id = o.source_id
    WHERE o.id = ?
  `).get(id) as TrafficObservation | undefined;
}

export function listTrafficObservations(
  intersectionId?: string,
  sourceId?: string,
  limit = 100,
): TrafficObservation[] {
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
  const where: string[] = [];
  const parameters: Array<string | number> = [];

  if (intersectionId) {
    where.push("o.intersection_id = ?");
    parameters.push(intersectionId);
  }
  if (sourceId) {
    where.push("o.source_id = ?");
    parameters.push(sourceId);
  }

  parameters.push(safeLimit);
  return database.prepare(`
    SELECT
      o.id,
      o.intersection_id AS intersectionId,
      o.source_id AS sourceId,
      s.source_type AS sourceType,
      o.observed_at AS observedAt,
      o.vehicle_count AS vehicleCount,
      o.cars,
      o.buses,
      o.motorcycles,
      o.bicycles,
      o.trucks,
      o.other_vehicles AS otherVehicles,
      o.average_speed_kmh AS averageSpeedKmh,
      o.notes,
      o.recorded_by AS recordedBy,
      o.recorded_at AS recordedAt
    FROM traffic_observations o
    JOIN data_sources s ON s.id = o.source_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY o.observed_at DESC, o.id DESC
    LIMIT ?
  `).all(...parameters) as unknown as TrafficObservation[];
}

export interface AnalysisInput {
  intersectionId: string | null;
  sourceId: string;
  method: string;
  periodStart: string;
  periodEnd: string;
  averageVolume: number;
  averageSpeedKmh: number;
  congestion: "Clear" | "Moderate" | "Heavy" | "Severe";
  peakHour: string | null;
  unusualIncrease: boolean;
  thresholds: string;
}

export function addTrafficAnalysis(input: AnalysisInput): TrafficAnalysisRecord {
  const result = database.prepare(`
    INSERT INTO traffic_analysis (
      intersection_id, source_id, method, period_start, period_end,
      average_volume, average_speed_kmh, congestion, peak_hour,
      unusual_increase, thresholds
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.intersectionId,
    input.sourceId,
    input.method,
    input.periodStart,
    input.periodEnd,
    input.averageVolume,
    input.averageSpeedKmh,
    input.congestion,
    input.peakHour,
    input.unusualIncrease ? 1 : 0,
    input.thresholds,
  );

  return getTrafficAnalysis(Number(result.lastInsertRowid))!;
}

export function getTrafficAnalysis(id: number): TrafficAnalysisRecord | undefined {
  const record = database.prepare(`
    SELECT
      id,
      intersection_id AS intersectionId,
      source_id AS sourceId,
      method,
      period_start AS periodStart,
      period_end AS periodEnd,
      average_volume AS averageVolume,
      average_speed_kmh AS averageSpeedKmh,
      congestion,
      peak_hour AS peakHour,
      unusual_increase AS unusualIncrease,
      thresholds,
      created_at AS createdAt
    FROM traffic_analysis
    WHERE id = ?
  `).get(id) as
    | (Omit<TrafficAnalysisRecord, "unusualIncrease"> & { unusualIncrease: number })
    | undefined;

  return record
    ? { ...record, unusualIncrease: record.unusualIncrease === 1 }
    : undefined;
}

export function listTrafficAnalysis(
  intersectionId?: string,
  limit = 100,
): TrafficAnalysisRecord[] {
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
  const records = intersectionId
    ? database.prepare(`
        SELECT
          id,
          intersection_id AS intersectionId,
          source_id AS sourceId,
          method,
          period_start AS periodStart,
          period_end AS periodEnd,
          average_volume AS averageVolume,
          average_speed_kmh AS averageSpeedKmh,
          congestion,
          peak_hour AS peakHour,
          unusual_increase AS unusualIncrease,
          thresholds,
          created_at AS createdAt
        FROM traffic_analysis
        WHERE intersection_id = ?
        ORDER BY period_end DESC, id DESC
        LIMIT ?
      `).all(intersectionId, safeLimit)
    : database.prepare(`
        SELECT
          id,
          intersection_id AS intersectionId,
          source_id AS sourceId,
          method,
          period_start AS periodStart,
          period_end AS periodEnd,
          average_volume AS averageVolume,
          average_speed_kmh AS averageSpeedKmh,
          congestion,
          peak_hour AS peakHour,
          unusual_increase AS unusualIncrease,
          thresholds,
          created_at AS createdAt
        FROM traffic_analysis
        ORDER BY period_end DESC, id DESC
        LIMIT ?
      `).all(safeLimit);

  return (records as unknown as Array<
    Omit<TrafficAnalysisRecord, "unusualIncrease"> & { unusualIncrease: number }
  >).map((record) => ({
    ...record,
    unusualIncrease: record.unusualIncrease === 1,
  }));
}

export interface AlertInput {
  intersectionId?: string | null;
  observationId?: number | null;
  alertType: TrafficAlert["alertType"];
  severity: TrafficAlert["severity"];
  title: string;
  message: string;
}

export function addTrafficAlert(input: AlertInput): TrafficAlert {
  const result = database.prepare(`
    INSERT INTO traffic_alerts (
      intersection_id, observation_id, alert_type, severity, title, message
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    input.intersectionId ?? null,
    input.observationId ?? null,
    input.alertType,
    input.severity,
    input.title,
    input.message,
  );

  return getTrafficAlert(Number(result.lastInsertRowid))!;
}

export function getTrafficAlert(id: number): TrafficAlert | undefined {
  return database.prepare(`
    SELECT
      id,
      intersection_id AS intersectionId,
      observation_id AS observationId,
      alert_type AS alertType,
      severity,
      title,
      message,
      status,
      created_at AS createdAt,
      updated_at AS updatedAt
    FROM traffic_alerts
    WHERE id = ?
  `).get(id) as TrafficAlert | undefined;
}

export function listTrafficAlerts(status?: TrafficAlert["status"]): TrafficAlert[] {
  return status
    ? database.prepare(`
        SELECT
          id, intersection_id AS intersectionId, observation_id AS observationId,
          alert_type AS alertType, severity, title, message, status,
          created_at AS createdAt, updated_at AS updatedAt
        FROM traffic_alerts
        WHERE status = ?
        ORDER BY created_at DESC
      `).all(status) as unknown as TrafficAlert[]
    : database.prepare(`
        SELECT
          id, intersection_id AS intersectionId, observation_id AS observationId,
          alert_type AS alertType, severity, title, message, status,
          created_at AS createdAt, updated_at AS updatedAt
        FROM traffic_alerts
        ORDER BY created_at DESC
        LIMIT 200
      `).all() as unknown as TrafficAlert[];
}

export function updateTrafficAlertStatus(
  id: number,
  status: TrafficAlert["status"],
): boolean {
  const result = database.prepare(`
    UPDATE traffic_alerts
    SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
    WHERE id = ?
  `).run(status, id);

  return result.changes > 0;
}

export function checkDatabaseConnection(): void {
  database.prepare("SELECT 1").get();
}
