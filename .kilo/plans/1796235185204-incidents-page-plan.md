# Plan: Dedicated Incidents Page + Availability Shortcut

## Context

Incident reporting (RFO) currently lives exclusively inside the availability page (`frontend/components/availability/incident-panel.tsx`). The sidebar has an "Insiden" link pointing to `#incidents` (dead anchor, marked "Segera"). Backend is complete: CRUD + PDF generation in Go.

**Goal:** Create a dedicated `/incidents` page as the primary RFO management surface. Keep a lightweight shortcut in availability so operators can create an RFO directly from a down period without leaving the page.

## Design Decisions

1. **New route:** `frontend/app/incidents/page.tsx` — full-page incident list with create/edit/delete
2. **IncidentPanel stays in availability** but simplified: only the "Catat RFO" shortcut (pre-filled from down segment), no full CRUD list
3. **New shared component:** `frontend/components/incidents/incident-form.tsx` — reusable form (used by both pages)
4. **Sidebar:** Change "Insiden" from `#incidents` placeholder to `/incidents` real link, remove "Segera" badge
5. **Flow:** Availability "Catat RFO" → opens inline form pre-filled with down segment times → save → done. No navigation needed.
6. **Incidents page:** Date-range filter (same as availability), device filter, list of incidents with edit/close/download PDF

## Tasks

### 1. Create incident form component
- **File:** `frontend/components/incidents/incident-form.tsx`
- Extract the form logic from `incident-panel.tsx` (draft state, save, validation)
- Props: `targetId`, `incident?` (for edit), `preFill?` (startedAt/endedAt from down segment), `onSaved`, `onCancel`
- Use existing `createIncident` / `updateIncident` from `@/lib/api`

### 2. Create incidents page
- **File:** `frontend/app/incidents/page.tsx`
- Date range picker (reuse pattern from availability page)
- Fetch incidents via `fetchIncidents(range)`
- Group by device, show incident cards with RFO text, time window, status badge
- Actions per incident: Edit, Tandai pulih, Download PDF
- "Tambah Insiden" button → opens form with device selector + time inputs
- AuthGuard + role check (superadmin/manager can write, client read-only)

### 3. Simplify availability IncidentPanel
- **File:** `frontend/components/availability/incident-panel.tsx`
- Remove full list/edit/close logic
- Keep only: "Catat RFO" button that opens the shared `IncidentForm` pre-filled with the down segment's start/end
- If incidents already exist for the target, show a compact read-only summary (count + link to `/incidents`)
- Remove `editable` prop usage for full CRUD; only show "Catat RFO" for editable roles

### 4. Update sidebar
- **File:** `frontend/components/base/sidebar.tsx`
- Change `{ label: "Insiden", href: "#incidents" }` → `{ label: "Insiden", href: "/incidents" }`
- Remove the "Segera" badge rendering for this item (it will now match `href.startsWith("/")`)

### 5. Add API helper for device list on incidents page
- The incidents page needs the device list for the "Tambah Insiden" device selector
- Reuse existing `fetchDevices()` from `@/lib/api` — no new API needed

### 6. Update availability page
- **File:** `frontend/app/availability/page.tsx`
- Remove `fetchIncidents` call and `incidentsByTarget` map (incidents no longer listed here)
- Keep passing `targetId` + down segments to `IncidentPanel` so it can pre-fill
- Remove `mergeIncident` callback (no longer needed)

## Validation

1. `cd frontend && npx tsc --noEmit` — typecheck passes
2. Navigate to `/incidents` — page loads, shows date filter + incident list
3. Create incident from `/incidents` — form saves, appears in list
4. From `/availability`, click "Catat RFO" on a down device — form pre-fills with segment times
5. Edit/close/download PDF from `/incidents` — all work
6. Client role sees read-only on both pages
7. Sidebar "Insiden" navigates to `/incidents`

## Out of Scope

- Backend changes (API already complete)
- Migration changes (schema unchanged)
- PDF template changes