const { DatabaseSync } = require("node:sqlite");

const db = new DatabaseSync("data/traffic.sqlite", { readOnly: true });

console.log("\n===== DATABASE TABLES =====");

const tables = db.prepare(`
  SELECT name, sql
  FROM sqlite_master
  WHERE type = 'table'
  ORDER BY name
`).all();

for (const table of tables) {
  console.log("\nTABLE:", table.name);
  console.log(table.sql);
}

console.log("\n===== DATABASE RECORD COUNTS =====");

for (const table of tables) {
  const count = db.prepare(`SELECT COUNT(*) AS total FROM "${table.name}"`).get();
  console.log(`${table.name}: ${count.total}`);
}

db.close();
