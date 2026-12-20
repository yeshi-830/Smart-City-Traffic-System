# Aykel Connect - Smart City Traffic Operations

Aykel Connect is a responsive, full-stack traffic operations foundation for Aykel town, Ethiopia. It supports manual observations, clearly labeled simulated observations, historical analysis, incidents, alerts, and future external sensor sources. The current road names and intersection positions inherited from the demonstration application are schematic and not verified Aykel geography.

## Features

- Responsive traffic command-center dashboard with city map, performance chart, and corridor summary.
- Eight legacy demonstration intersections with simulated readings; no verified Aykel coordinates are included.
- Schematic map positions are illustrative and are not verified geographic coordinates.
- Persistent SQLite storage for signal-control settings and incidents.
- Transactional traffic-reading history, sampled once per minute and retained for 30 days.
- Traffic trends use recent saved readings and clearly identify modeled gaps in the 12-hour view.
- Incident reporting, severity-based response queue, and open → investigating → resolved workflow.
- Operator-controlled adaptive/fixed signal modes, persisted between restarts.
- Server-sent live dashboard updates every five seconds, with automatic browser reconnection.
- Explainable, priority-ranked recommendations based on simulated congestion and unresolved incident severity.
- Search, accessible controls, and inline API error feedback.
- Focused tests for traffic reading bounds, trend output, and recommendation prioritization.

## Requirements

- Node.js 22.5 or newer (`node:sqlite` is used for the built-in SQLite driver).
- npm.

## Run locally

```sh
npm install
npm run dev
```

Copy `.env.example` to `.env` when configuration is needed. Express does not load `.env`
automatically in this Phase 1 foundation; configure variables in the process environment
or add a package that loads it before server startup. Set a strong
`AYKEL_OPERATOR_KEY` before allowing operator actions. Generate at least 32 random bytes
(for example, `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`)
and keep the result out of source control. The dashboard accepts this key in its manual
observation form; it is held in memory only and is not saved in browser storage.

Open the URL printed by Vite (normally `http://localhost:5173`). The Express API runs at `http://localhost:4000`, and Vite proxies `/api` requests to it. The SQLite database is created at `data/traffic.sqlite` on the first run.

On startup, known legacy intersection seed rows are renamed in place without changing their IDs. A timestamped SQLite backup is created beside the database before any such migration; existing incidents and traffic history are retained.

On PowerShell, if the `npm` script is blocked by the execution policy, use `npm.cmd install` and `npm.cmd run dev`.

## Production build

```sh
npm run build
npm start
```

The Express server serves the compiled client and API on port `4000`. Set `PORT` to change the HTTP port or `TRAFFIC_DB_PATH` to choose a different SQLite file.

## Security boundary

SQLite is an embedded database and does not provide database-user/password authentication.
Protect the database file and its containing directory with the operating-system account
used by the service. Operational API writes (manual/simulated observations, analysis,
signal-mode changes, and incident/alert status changes) require the configured operator
key, compared in constant time; missing or shorter-than-32-byte server keys disable those
operations. Community incident reports remain intentionally public.

This shared-key gate is a security improvement for this single-service foundation, not
enterprise identity management. Before public or multi-organization deployment, add
TLS termination, per-user identity through the organization’s identity provider, role-based
authorization, audit logging, rate limiting, and managed database backups/access controls.

## API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check and data-mode indicator |
| `GET` | `/api/dashboard` | Summary, intersection readings, incident queue, recommendations, and traffic trend |
| `GET` | `/api/events` | Server-sent dashboard updates, published every five seconds |
| `GET` | `/api/intersections` | Monitored intersections and their latest simulated readings |
| `GET` | `/api/traffic/history` | Saved traffic readings; optional `intersectionId` and `limit` query parameters |
| `POST` | `/api/intersections/:id/optimize` | Toggle an intersection between adaptive and fixed signal modes |
| `GET` | `/api/incidents` | List saved incidents |
| `POST` | `/api/incidents` | Report an incident (`location`, `type`, `severity`, optional `intersectionId` and `description`) |
| `PATCH` | `/api/incidents/:id/status` | Change an incident to `open`, `investigating`, or `resolved` |
| `GET` | `/api/roads` | List roads and their location verification status |
| `GET` | `/api/data-sources` | List manual, simulated, and external data sources |
| `GET` | `/api/traffic/observations` | List observations, optionally filtered by intersection or source |
| `POST` | `/api/traffic/observations` | Submit an authorized manual observation |
| `POST` | `/api/traffic/observations/simulate` | Generate a clearly labeled simulated observation |
| `GET` | `/api/traffic/analysis` | List saved rule-based traffic analyses |
| `POST` | `/api/traffic/analysis` | Analyze observations for a UTC period |
| `GET` | `/api/alerts` | List derived traffic alerts |
| `PATCH` | `/api/alerts/:id/status` | Acknowledge or resolve an alert |

## Bringing the system online with real data

Replace `server/traffic.ts`'s simulation with normalized observations from an authorized traffic-sensor feed, validate freshness and units at the ingestion boundary, and expose sensor connectivity/quality alongside each reading. Production signal control also needs authenticated, role-based operator access, an auditable approval/safety policy, vendor-specific controller integration, and fail-safe behavior when connectivity or sensor quality is lost. The included signal-mode action is a persisted demo control, not a command to physical signals.
