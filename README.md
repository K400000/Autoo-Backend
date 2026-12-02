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
