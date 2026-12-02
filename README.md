# Autoo : Thai Geospatial & Disaster Alert Platform (Backend API)

A RESTful backend API built with **Node.js, Express.js, and PostgreSQL/PostGIS** for real-time natural disaster monitoring, crowdsourced hazard verification, and emergency rescue coordination across Thailand.

---

## Overview

Satellite hotspot feeds often suffer from orbital latency, while unverified crowdsourced reports risk false alarms. This system bridges both sources using a **Hybrid Verification Pipeline**:
* **Satellite Ingestion:** Fetches near-real-time thermal hotspot data from **NASA FIRMS API** (with modular adapter support for **GISTDA API**), filtering coordinates within Thailand's boundaries.
* **Volunteer Crowdsourcing & Spatial Deduplication:** Restricts disaster reporting to verified volunteers (`VOLUNTEER` role). Incoming coordinates are checked against existing events within a **500-meter radius** (`ST_DWithin`) to merge duplicate reports and calculate statistical confidence scores.
* **Emergency Rescue Dispatch (SOS):** Enables citizens to broadcast emergency coordinates with anti-spam constraints (1 active request per user) so rescue teams (`RESCUE` role) can track and respond in real time.

---

## Tech Stack

* **Runtime & Framework:** Node.js, Express.js
* **Database & Spatial Engine:** Supabase PostgreSQL + PostGIS (`GEOGRAPHY(Point, 4326)`, `GIST` Indexes)
* **External APIs:** NASA FIRMS API, Open-Meteo API, GISTDA API *(Modular Extension)*
* **Validation & Security:** Zod, JSON Web Token (JWT RBAC), bcrypt, Helmet, CORS, Express Rate Limit
* **Caching & Scheduling:** `node-cache`, `node-cron`, `csv-parse`, `@turf/turf`
* **Documentation & DevOps:** Swagger UI (OpenAPI 3.0), Supabase, Railway

---

## Core Features & Role-Based Access Control (RBAC)

| Role | Capabilities |
| :--- | :--- |
| **`USER`** | All public features + submit emergency SOS requests (`ReportGP`), apply for volunteer status (5-document verification), and manage profile credentials. |
| **`VOLUNTEER`** | Submit disaster reports (`ReportNA`) with severity ratings (1–10) and mandatory photo evidence (minimum 3 images) for spatial and statistical verification. |
| **`RESCUE`** | View active disaster locations and emergency SOS coordinates on the map, and update rescue mission statuses (`PENDING` -> `INVESTIGATING` -> `RESOLVED`). |
| **`ADMIN`** | Review and approve/reject pending disaster alerts, verify volunteer/admin role applications, manage user roles, and review system feedback. |

---

## Getting Started

### Prerequisites
* Node.js
* A Supabase project with PostgreSQL + PostGIS configured
* The Supabase database password (API keys are not database passwords)
* NASA FIRMS MAP_KEY

### Environment

Set these values in your local `.env` file. Do not commit `.env`, the database
password, or the Supabase secret key.

```env
DBHOST=your-supabase-pooler-host
DBPORT=5432
DB=postgres
DBUSER=your-supabase-database-user
DBPWD=your-supabase-database-password

SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your-server-only-secret-key
SUPABASE_BUCKET=your-private-storage-bucket
ACCESS_TOKEN_SECRET=replace-with-at-least-32-random-bytes
STEP_UP_TOKEN_SECRET=replace-with-a-different-32-byte-secret

NASA_FIRMS_MAP_KEY=your-firms-map-key
GISTDA_BASE_URL=your-gistda-api-base-url
GISTDA_API_KEY=your-gistda-api-key
```

`SUPABASE_EVIDENCE_BUCKET` and `SUPABASE_DOCUMENT_BUCKET` can override
`SUPABASE_BUCKET`. Create the selected Storage buckets as **private**. The
database TLS connection uses `certs/prod-ca-2021.crt`; keep that certificate
available in deployments. `CORS_ORIGIN` is an optional comma-separated list
of allowed browser origins.

## Backend core and student API work

The backend core now has database access, Supabase Storage, authentication and
authorization middleware, validation/upload/rate-limit middleware, and
services for auth, profiles, volunteer reports, SOS, admin review, weather,
and satellite verification. `src/app.js` intentionally contains only the
health check and 404 response: API routes and controllers are still for
students to create.

When adding upload routes, use the matching Multer middleware **and**
`validateUploadedFileSignatures`. When adding auth routes, take the user ID
and role from `req.user` after `authenticate`; do not trust IDs or roles from
the request body. Password-reset delivery is not wired to an email/SMS
provider: the auth service needs a `deliverCode` function from that provider.

The current tests cover geospatial, confidence, and severity calculations;
they do not replace testing against a Supabase staging database and configured
NASA/GISTDA credentials.

## Satellite data sync

After the database connection succeeds, `npm run dev` or `npm start` starts the
background sync jobs. They run once at startup, then NASA FIRMS every 30 minutes,
GISTDA every hour, and old satellite records are cleaned up daily.

The jobs store observations in `satellite_observations`. Repeated observations
are ignored using the table's unique `(source, external_id)` constraint. The
default GISTDA page size is 100, VIIRS import window is 48 hours, and retention
is 30 days; override these with `GISTDA_PAGE_LIMIT`,
`GISTDA_VIIRS_IMPORT_HOURS`, and `SATELLITE_RETENTION_DAYS` if needed.

NASA FIRMS and GISTDA require their API keys in `.env`. A sync failure is logged
without preventing the API server from starting. Open-Meteo is not a cron job;
call its client from a weather GET endpoint when you create that API. Keep
database writes for satellite observations inside the sync jobs, not a public
POST endpoint.

For the next API step, import `listSatelliteObservations` from
`src/repositories/satelliteObservation.repository.js` in a GET route. It supports
filtering by source and hazard type, with `limit` and `offset` for pagination.
Volunteer POST endpoints should write to the alert/report tables after adding
the project's authentication and input validation.

These are in-process cron jobs, so run one backend instance for now. If the
backend is scaled to multiple instances, move the jobs to a single worker or add
a distributed lock to avoid duplicate external API requests.

Satellite cross-check calculations are available to call from an alert service:
wildfire matches NASA FIRMS or GISTDA VIIRS points within 1,000 m and the last
24 hours; flood matches GISTDA Polygon/MultiPolygon features within 500 m and
the last 3 days by default (`FLOOD_WINDOW_DAYS` can be set up to 7). Matching
uses PostGIS `GEOGRAPHY` distances in meters and returns polygon area in square
meters. The confidence and FRP severity calculators are in `src/utils`.
Coordinate validation currently uses the documented Thailand bounding box, not
an official country-border polygon.
