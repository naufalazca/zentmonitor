# Layout & Spacing Modern Minimalist Plan

## Goal
Transform UI structure to modern minimalist with consistent 4/8dp spacing rhythm and blue tech accent.

## Current Issues
- **Spacing chaos**: p-4/p-5/p-8/p-10, gap-1/2/3/4, space-y-1/5/7, mb-6/my-4 — no system
- **No spacing tokens**: --radius exists but no --space-* scale
- **Inconsistent containers**: max-w-[1600px] repeated, no shared layout component
- **Accent**: green (oklch 0.72 0.19 145) → blue (oklch 0.65 0.19 250)

## Design System
- **Style**: Glassmorphism (keep current)
- **Accent**: Blue `oklch(0.65 0.19 250)` primary, `oklch(0.55 0.17 250)` light mode
- **Spacing**: 4/8dp grid (8, 16, 24, 32, 48, 64px)
- **Typography**: Keep current (Figtree/Noto Sans/Geist Mono)

## Implementation Tasks

### 1. Add spacing tokens to globals.css
- Add `--space-1` through `--space-12` (4px increments: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256)
- Map in `@theme inline` as `--spacing-*`
- Change accent: replace all green oklch values with blue
  - Dark: `--primary: oklch(0.65 0.19 250)`, `--ring`, `--chart-1`, `--sidebar-primary`
  - Light: `--primary: oklch(0.55 0.17 250)`, etc.
  - Update `--success` to stay green (status indicator), `--info` to blue variant

### 2. Create shared PageLayout component
- File: `components/base/page-layout.tsx`
- Props: `children`, `title`, `description`, `actions?`
- Structure:
  ```tsx
  <div className="min-h-svh">
    <Header />
    <div className="flex">
      <Sidebar />
      <main className="min-w-0 flex-1 px-6 py-8 sm:px-8 lg:px-10">
        <div className="mx-auto w-full max-w-[1600px] space-y-8">
          {children}
        </div>
      </main>
    </div>
  </div>
  ```

### 3. Refactor page layouts (use PageLayout)
- `app/dashboard/page.tsx`
- `app/devices/page.tsx`
- `app/monitoring/page.tsx`
- `app/credentials/page.tsx`
- `app/users/page.tsx`
- `app/corporates/page.tsx`
- `app/graph/page.tsx`
- `app/login/page.tsx` (no sidebar)

### 4. Standardize spacing in components
- **widget-board.tsx**: space-y-5 → space-y-6, gap-3 → gap-4, p-4 → p-6
- **widgets.tsx** (DeviceStats): gap-4 → gap-6, p-5 → p-6
- **sidebar.tsx**: p-4 → p-6, space-y-1 → space-y-1.5, mb-6 → mb-8
- **header.tsx**: h-16 → h-18 (72px), px-4 sm:px-8 → px-6 sm:px-8
- **All table cells**: px-4 py-3 → px-5 py-4 (consistent)

### 5. Update accent references
- Search/replace green accent classes:
  - `text-primary`, `bg-primary`, `border-primary`, `ring-primary` → automatically use new blue
  - `shadow-[inset_2px_0_0_0_var(--primary)]` → keep (uses token)
  - Status colors (success/destructive/warning) → unchanged

### 6. Validate responsive
- Test 375px, 768px, 1024px, 1440px
- Verify sidebar collapse, header wrap, table overflow
- Check dark/light contrast (blue on dark needs 4.5:1)

## Files Modified
- `app/globals.css` — spacing tokens + blue accent
- `components/base/page-layout.tsx` — NEW shared layout
- `components/base/widget-board.tsx` — spacing
- `components/base/sidebar.tsx` — spacing
- `components/base/header.tsx` — height/spacing
- `components/dashboard/widgets.tsx` — card spacing
- `app/*/page.tsx` (7 files) — use PageLayout

## Out of Scope
- Component hierarchy refactor
- Information architecture changes
- New features
- Backend changes

## Validation
- Visual: consistent 8px rhythm, blue accent visible, glass effect intact
- Responsive: no overflow, proper wrapping
- A11y: contrast 4.5:1, focus visible, reduced motion
- Build: `npm run build` passes