const { DatabaseSync } = require("node:sqlite");

const db = new DatabaseSync("data/traffic.sqlite", {
  readOnly: true
});

console.log("\n===== APPLIED MIGRATIONS =====");

console.table(
  db.prepare(`
    SELECT version, applied_at
    FROM schema_migrations
    ORDER BY applied_at
  `).all()
);

db.close();
