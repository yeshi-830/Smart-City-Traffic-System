CREATE TABLE IF NOT EXISTS incident_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  previous_status TEXT CHECK (previous_status IN ('open', 'investigating', 'resolved')),
  status TEXT NOT NULL CHECK (status IN ('open', 'investigating', 'resolved')),
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'system',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'operator', 'reporter', 'system')),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS optimization_recommendations (
  id TEXT PRIMARY KEY,
  intersection_id TEXT REFERENCES intersections(id),
  incident_id INTEGER REFERENCES incidents(id),
  priority TEXT NOT NULL CHECK (priority IN ('critical', 'high', 'medium', 'low')),
  title TEXT NOT NULL,
  evidence TEXT NOT NULL,
  limitations TEXT NOT NULL,
  proposed_action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'accepted', 'dismissed', 'implemented', 'evaluated')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS recommendation_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recommendation_id TEXT NOT NULL REFERENCES optimization_recommendations(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('accepted', 'dismissed', 'implemented')),
  rationale TEXT NOT NULL,
  actor TEXT NOT NULL,
  outcome TEXT,
  evaluated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE IF NOT EXISTS system_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'system'
);

CREATE INDEX IF NOT EXISTS incident_updates_incident_created
  ON incident_updates (incident_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_created
  ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_entity
  ON audit_log (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS recommendations_status_priority
  ON optimization_recommendations (status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS recommendation_decisions_recommendation
  ON recommendation_decisions (recommendation_id, created_at DESC);

INSERT OR IGNORE INTO system_settings (key, value)
VALUES
  ('traffic_history_retention_days', '30'),
  ('traffic_observation_retention_days', '365'),
  ('audit_log_retention_days', '365'),
  ('simulated_data_enabled', 'true');

INSERT OR IGNORE INTO schema_migrations (version)
VALUES ('002_operations_governance');
