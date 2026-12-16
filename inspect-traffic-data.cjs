const { DatabaseSync } = require("node:sqlite");

const db = new DatabaseSync("data/traffic.sqlite", { readOnly: true });

function show(title, sql) {
  console.log("\n===== " + title + " =====");
  console.table(db.prepare(sql).all());
}

show("DATA SOURCES", `
  SELECT * FROM data_sources
`);

show("INTERSECTIONS", `
  SELECT id, name, district, latitude, longitude,
         daily_vehicles, road_id, location_status,
         location_source
  FROM intersections
`);

show("TRAFFIC HISTORY BY INTERSECTION", `
  SELECT intersection_id,
         COUNT(*) AS records,
         MIN(recorded_at) AS first_record,
         MAX(recorded_at) AS last_record,
         ROUND(AVG(vehicles_per_hour), 2) AS avg_vehicles,
         ROUND(AVG(speed), 2) AS avg_speed
  FROM traffic_history
  GROUP BY intersection_id
  ORDER BY intersection_id
`);

show("TRAFFIC HISTORY SAMPLE", `
  SELECT * FROM traffic_history
  ORDER BY recorded_at DESC
  LIMIT 10
`);

show("INCIDENT TABLE COMPARISON", `
  SELECT 'incidents' AS source, COUNT(*) AS total FROM incidents
  UNION ALL
  SELECT 'traffic_incidents', COUNT(*) FROM traffic_incidents
`);

show("INCIDENT RECORDS", `
  SELECT id, intersection_id, location, type,
         severity, status, reported_at
  FROM incidents
  ORDER BY id
`);

show("TRAFFIC INCIDENT RECORDS", `
  SELECT id, intersection_id, location, type,
         severity, status, reported_at
  FROM traffic_incidents
  ORDER BY id
`);

show("DATABASE INDEXES", `
  SELECT name, tbl_name, sql
  FROM sqlite_master
  WHERE type = 'index'
  ORDER BY tbl_name, name
`);

show("FOREIGN KEY ERRORS", `
  PRAGMA foreign_key_check
`);

db.close();

console.log("\n===== INSPECTION COMPLETED =====");
