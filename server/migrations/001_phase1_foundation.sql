CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS roads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_source TEXT NOT NULL DEFAULT 'unverified',
  location_status TEXT NOT NULL DEFAULT 'pending_verification',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (location_status IN ('verified', 'schematic', 'pending_verification'))
);

CREATE TABLE IF NOT EXISTS data_sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NOT NULL UNIQUE,
  source_type TEXT NOT NULL
    CHECK (source_type IN ('manual', 'simulated', 'external')),
  description TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

INSERT OR IGNORE INTO data_sources (id, name, source_type, description)
VALUES
  ('manual', 'Manual field observation', 'manual', 'Recorded by an authorized operator from direct traffic observation.');

INSERT OR IGNORE INTO data_sources (id, name, source_type, description)
VALUES
  ('simulated', 'Development simulator', 'simulated', 'Synthetic observations for development and testing only.');

INSERT OR IGNORE INTO data_sources (id, name, source_type, description)
VALUES
  ('external', 'Future external source', 'external', 'Reserved for authorized sensors and external data APIs.');

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS traffic_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  intersection_id TEXT NOT NULL REFERENCES intersections(id),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  observed_at TEXT NOT NULL,
  vehicle_count INTEGER NOT NULL CHECK (vehicle_count >= 0),
  cars INTEGER NOT NULL DEFAULT 0 CHECK (cars >= 0),
  buses INTEGER NOT NULL DEFAULT 0 CHECK (buses >= 0),
  motorcycles INTEGER NOT NULL DEFAULT 0 CHECK (motorcycles >= 0),
  bicycles INTEGER NOT NULL DEFAULT 0 CHECK (bicycles >= 0),
  trucks INTEGER NOT NULL DEFAULT 0 CHECK (trucks >= 0),
  other_vehicles INTEGER NOT NULL DEFAULT 0 CHECK (other_vehicles >= 0),
  average_speed_kmh REAL NOT NULL CHECK (average_speed_kmh >= 0),
  notes TEXT NOT NULL DEFAULT '',
  recorded_by TEXT REFERENCES users(id),
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (
    vehicle_count =
      cars + buses + motorcycles + bicycles + trucks + other_vehicles
  ),
  UNIQUE (intersection_id, source_id, observed_at)
);

CREATE TABLE IF NOT EXISTS traffic_analysis (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  intersection_id TEXT REFERENCES intersections(id),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  method TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  average_volume REAL NOT NULL,
  average_speed_kmh REAL NOT NULL,
  congestion TEXT NOT NULL
    CHECK (congestion IN ('Clear', 'Moderate', 'Heavy', 'Severe')),
  peak_hour TEXT,
  unusual_increase INTEGER NOT NULL DEFAULT 0 CHECK (unusual_increase IN (0, 1)),
  thresholds TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  CHECK (period_end >= period_start)
);

CREATE TABLE IF NOT EXISTS traffic_incidents (
  id INTEGER PRIMARY KEY,
  intersection_id TEXT REFERENCES intersections(id),
  location TEXT NOT NULL,
  type TEXT NOT NULL,
  severity TEXT NOT NULL
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL
    CHECK (status IN ('open', 'investigating', 'resolved')),
  description TEXT NOT NULL DEFAULT '',
  reported_at TEXT NOT NULL
);

INSERT OR IGNORE INTO traffic_incidents
  (id, intersection_id, location, type, severity, status, description, reported_at)
SELECT id, intersection_id, location, type, severity, status, description, reported_at
FROM incidents;

CREATE TABLE IF NOT EXISTS traffic_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  intersection_id TEXT REFERENCES intersections(id),
  observation_id INTEGER REFERENCES traffic_observations(id),
  alert_type TEXT NOT NULL
    CHECK (alert_type IN ('congestion', 'unusual_increase', 'source', 'incident')),
  severity TEXT NOT NULL
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS observations_intersection_observed
  ON traffic_observations (intersection_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS observations_source_observed
  ON traffic_observations (source_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS analysis_intersection_period
  ON traffic_analysis (intersection_id, period_start, period_end);
CREATE INDEX IF NOT EXISTS alerts_status_created
  ON traffic_alerts (status, created_at DESC);
CREATE INDEX IF NOT EXISTS alerts_intersection_created
  ON traffic_alerts (intersection_id, created_at DESC);

CREATE TRIGGER IF NOT EXISTS sync_traffic_incident_insert
AFTER INSERT ON incidents
BEGIN
  INSERT OR REPLACE INTO traffic_incidents
    (id, intersection_id, location, type, severity, status, description, reported_at)
  VALUES
    (NEW.id, NEW.intersection_id, NEW.location, NEW.type, NEW.severity,
     NEW.status, NEW.description, NEW.reported_at);
END;

CREATE TRIGGER IF NOT EXISTS sync_traffic_incident_update
AFTER UPDATE ON incidents
BEGIN
  INSERT OR REPLACE INTO traffic_incidents
    (id, intersection_id, location, type, severity, status, description, reported_at)
  VALUES
    (NEW.id, NEW.intersection_id, NEW.location, NEW.type, NEW.severity,
     NEW.status, NEW.description, NEW.reported_at);
END;

INSERT OR IGNORE INTO schema_migrations (version)
VALUES ('001_phase1_foundation');
