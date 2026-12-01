# Redesign Total: Romantic Dark Tech

## Goal
Rombak total tampilan Zentmonitor menjadi **Dark Tech Modern Minimalis** dengan:
- Dark mode default (bukan light)
- Background gelap dengan grid pattern halus
- Glassmorphism cards dengan backdrop blur
- Neon green accent (#22C55E) untuk status & CTA
- Monospace headings (teknis, data-driven)
- Layout tetap fungsional, hanya visual yang berubah total

## Design System

### Color Tokens (oklch)
```css
:root {
  /* Dark default - Romantic Dark Tech */
  --background: oklch(0.12 0.02 260);      /* #0F172A deep navy */
  --foreground: oklch(0.97 0.01 260);      /* #F8FAFC */
  --card: oklch(0.16 0.02 260);            /* #1B2336 glass base */
  --card-foreground: oklch(0.97 0.01 260);
  --popover: oklch(0.16 0.02 260);
  --popover-foreground: oklch(0.97 0.01 260);
  --primary: oklch(0.72 0.19 145);         /* #22C55E neon green */
  --primary-foreground: oklch(0.12 0.02 260);
  --secondary: oklch(0.22 0.02 260);
  --secondary-foreground: oklch(0.97 0.01 260);
  --muted: oklch(0.20 0.02 260);
  --muted-foreground: oklch(0.65 0.02 260); /* #94A3B8 */
  --accent: oklch(0.22 0.02 260);
  --accent-foreground: oklch(0.97 0.01 260);
  --destructive: oklch(0.65 0.22 25);
  --destructive-foreground: oklch(0.97 0.01 260);
  --success: oklch(0.72 0.19 145);
  --success-foreground: oklch(0.12 0.02 260);
  --warning: oklch(0.78 0.16 75);
  --warning-foreground: oklch(0.12 0.02 260);
  --info: oklch(0.72 0.16 250);
  --info-foreground: oklch(0.12 0.02 260);
  --border: oklch(0.28 0.02 260 / 40%);
  --input: oklch(0.22 0.02 260 / 50%);
  --ring: oklch(0.72 0.19 145 / 50%);
  --chart-1: oklch(0.72 0.19 145);
  --chart-2: oklch(0.78 0.16 75);
  --chart-3: oklch(0.72 0.16 250);
  --chart-4: oklch(0.65 0.22 25);
  --chart-5: oklch(0.75 0.17 300);
  --radius: 0.75rem;
  /* Sidebar */
  --sidebar: oklch(0.14 0.02 260);
  --sidebar-foreground: oklch(0.97 0.01 260);
  --sidebar-primary: oklch(0.72 0.19 145);
  --sidebar-primary-foreground: oklch(0.12 0.02 260);
  --sidebar-accent: oklch(0.20 0.02 260);
  --sidebar-accent-foreground: oklch(0.97 0.01 260);
  --sidebar-border: oklch(0.28 0.02 260 / 30%);
  --sidebar-ring: oklch(0.72 0.19 145 / 50%);
}

/* Light mode override - tetap dark aesthetic tapi sedikit lebih terang */
.light {
  --background: oklch(0.95 0.01 260);
  --foreground: oklch(0.15 0.02 260);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.15 0.02 260);
  /* ... light overrides */
}
```

### Typography
- **Headings**: Geist Mono (sudah ada) — monospace untuk feel teknis
- **Body**: Figtree (sudah ada) — clean sans
- **Import**: Sudah ada di layout.tsx, tidak perlu berubah

### Effects
- **Grid background**: subtle dot/line pattern via CSS background-image
- **Glass cards**: `backdrop-blur-md bg-card/80 border border-white/10`
- **Glow accent**: neon green shadow pada primary buttons
- **Transitions**: 150-300ms ease-out

### Anti-patterns (HINDARI)
- ❌ Blue-purple gradient
- ❌ Light mode default
- ❌ Rounded pill buttons everywhere
- ❌ Emoji icons
- ❌ Fake data/statistics

---

## Implementation Tasks

### Task 1: Update globals.css — Core Theme
**File**: `frontend/app/globals.css`

Changes:
1. Replace `:root` tokens dengan dark-first palette
2. Add `.light` class overrides (inversi)
3. Add grid background utility class
4. Add glass card utility
5. Update `@theme inline` mapping

### Task 2: Update layout.tsx — Font & Class
**File**: `frontend/app/layout.tsx`

Changes:
1. Add `dark` class to `<html>` by default
2. Keep existing font imports (Geist Mono, Figtree, Noto Sans)
3. Update font variables if needed

### Task 3: Update theme-provider.tsx — Default Dark
**File**: `frontend/components/theme-provider.tsx`

Changes:
1. Change `getInitialTheme()` default from `"light"` to `"dark"`
2. Keep localStorage + matchMedia logic

### Task 4: Redesign Sidebar
**File**: `frontend/components/base/sidebar.tsx`

Changes:
1. Glass effect: `bg-sidebar/80 backdrop-blur-xl border-r border-white/10`
2. Active state: neon green left border + glow
3. Hover: subtle white/5 background
4. Section headers: mono font, wider tracking
5. "Segera" badges: outline style, not filled

### Task 5: Redesign Header
**File**: `frontend/components/base/header.tsx`

Changes:
1. Glass: `bg-background/60 backdrop-blur-xl border-b border-white/10`
2. Logo: neon green background with glow
3. Page title: mono font
4. Theme toggle: keep, update icon colors
5. Logout: hover red tint

### Task 6: Redesign Dashboard Widgets
**File**: `frontend/components/dashboard/widgets.tsx`

Changes:
1. Stats cards: glass with hover glow
2. Numbers: large mono font
3. Status indicators: neon green/red dots with glow
4. Table: dark header, hover row highlight
5. Health rows: glass sub-cards

### Task 7: Redesign Widget Board
**File**: `frontend/components/base/widget-board.tsx`

Changes:
1. Container: remove `bg-muted/30`
2. Edit controls: glass toolbar
3. Widget wrappers: glass cards
4. Empty state: centered with grid bg

### Task 8: Redesign Login Page
**File**: `frontend/app/login/page.tsx`

Changes:
1. Full-screen grid background
2. Center glass card with glow
3. Logo with neon accent
4. Input focus: green ring
5. Button: green with glow

### Task 9: Redesign Device Table Page
**File**: `frontend/app/devices/page.tsx`

Changes:
1. Remove `bg-muted/30` wrapper
2. Table: glass container
3. Header row: mono, muted
4. Action buttons: ghost with hover glow
5. Status badges: neon variants

### Task 10: Redesign UI Components (badge, button, input, dialog)
**Files**: 
- `frontend/components/ui/badge.tsx`
- `frontend/components/ui/button.tsx`
- `frontend/components/ui/input.tsx`
- `frontend/components/ui/dialog.tsx`

Changes:
1. Badge: glass with colored glow
2. Button: green primary with glow shadow
3. Input: dark bg with green focus ring
4. Dialog: glass overlay with blur

### Task 11: Update Graph Components
**Files**: `frontend/components/graph/chart.tsx`, `card.tsx`

Changes:
1. Chart colors: use new chart tokens
2. Cards: glass effect
3. Grid lines: subtle white/5
4. Tooltip: dark glass

### Task 12: Update Remaining Pages (credentials, users, corporates, monitoring, graph)
**Files**: All page.tsx files

Changes:
1. Remove `bg-muted/30` wrappers
2. Apply glass table pattern
3. Consistent header pattern

---

## Validation

### Build Check
```bash
cd frontend && npm run build
```

### Visual Checklist
- [ ] Dark mode default aktif
- [ ] Grid background terlihat halus
- [ ] Glass cards punya backdrop blur
- [ ] Neon green accent konsisten
- [ ] Mono font di headings
- [ ] Light mode toggle masih berfungsi
- [ ] Responsive di 375px, 768px, 1024px
- [ ] Keyboard focus visible
- [ ] No horizontal overflow
- [ ] Contrast ratio 4.5:1 minimum

### Browser Test
1. Login page → dark glass card
2. Dashboard → stats cards glow
3. Devices → table glass
4. Toggle theme → light mode works
5. Mobile 375px → no overflow

---

## Risks & Mitigations

| Risk | Mitigation |
|------|------------|
| Light mode contrast issues | Test both modes explicitly |
| Glass blur performance | Use `backdrop-blur-md` not `3xl`, limit to cards |
| Chart colors unreadable | Use high-contrast chart tokens |
| Grid pattern too busy | Keep opacity <5% |

---

## Out of Scope
- Backend changes
- New features/pages
- API changes
- Database changes