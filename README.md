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

Controllers and Express routes are organized together under `src/modules/`
and mounted from `src/app.js`. Routes define API paths and middleware;
controllers handle HTTP requests and SQL. Services are kept for non-HTTP work
such as weather lookups and satellite verification, while reusable calculations
live in `src/utils/`.

### API routes

All routes below are prefixed with `/api`.

| Area | Routes | Access |
| :--- | :--- | :--- |
| Auth | `POST /auth/register`, `/login`, `/refresh`, `/logout`, `/password-reset/request`, `/password-reset/complete`, `/verify-pin` | Public, except PIN verification requires login |
| Users | `GET/PATCH /users/me`, `PATCH /users/me/password`, `/users/me/pin`, `POST /users/me/volunteer-applications`, `GET /users/me/volunteer-application`, `POST /users/me/feedback`, `DELETE /users/me` | Logged-in user; volunteer application is for `USER` |
| Alerts | `GET /alerts`, `GET /alerts/:alertId`, `GET /alerts/:alertId/evidence`, `POST /alerts/reports` | Reads are public; reporting requires `VOLUNTEER` |
| SOS | `POST /sos`, `GET /sos/mine`, `PATCH /sos/:requestId/cancel` | Logged-in user; create also requires PIN step-up |
| Rescue | `GET /sos`, `GET /sos/:requestId`, `PATCH /sos/:requestId/accept`, `/sos/:requestId/resolve` | `RESCUE` |
| Admin | `/admin/volunteer-applications`, `/admin/alerts/:alertId`, `/admin/users/:userId/role`, `/admin/feedback` | `ADMIN` |
| Satellite data | `GET /satellite/observations` | `ADMIN` |
| Weather | `GET /weather/forecast`, `/weather/flood-recurrence` | Public |
| Reference data | `GET /health`, `/hazard-types`, `/provinces` | Public |

Controllers read validated input from `req.validated` and authenticated
identity from `req.user`. Do not trust user IDs or roles from request bodies.

When adding upload routes, use the matching Multer middleware **and**
`validateUploadedFileSignatures`. When adding auth routes, take the user ID
and role from `req.user` after `authenticate`; do not trust IDs or roles from
the request body. Password-reset delivery is not wired to an email/SMS
provider: the password-reset handler needs a delivery function from that provider.
Until `app.locals.deliverPasswordResetCode` is configured by a real provider,
the password-reset request route responds with `503`.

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
without preventing the API server from starting. Open-Meteo is called by the
weather GET endpoints through the weather service, which caches results. Keep
database writes for satellite observations inside the sync jobs, not a public
POST endpoint.

The `GET /satellite/observations` controller queries the database directly and
supports filtering by source and hazard type, with `limit` and `offset` for
pagination. The repository is used by background sync and satellite
verification. Volunteer reporting is handled by the alerts controller with
authentication, file-signature checks, and input validation.

These are in-process cron jobs, so run one backend instance for now. If the
backend is scaled to multiple instances, move the jobs to a single worker or add
a distributed lock to avoid duplicate external API requests.

Satellite cross-check calculations are part of the alert reporting flow:
wildfire matches NASA FIRMS or GISTDA VIIRS points within 1,000 m and the last
24 hours; flood matches GISTDA Polygon/MultiPolygon features within 500 m and
the last 3 days by default (`FLOOD_WINDOW_DAYS` can be set up to 7). Matching
uses PostGIS `GEOGRAPHY` distances in meters and returns polygon area in square
meters. The confidence and FRP severity calculators are in `src/utils`.
Coordinate validation currently uses the documented Thailand bounding box, not
an official country-border polygon.
