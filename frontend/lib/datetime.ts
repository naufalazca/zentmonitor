// toLocalInput converts a UTC ISO timestamp to a datetime-local value in the
// browser's zone, so an operator can edit the outage in local wall-clock time.
export function toLocalInput(value: string): string {
  const d = new Date(value)
  const offset = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - offset).toISOString().slice(0, 16)
}

export function nowLocalInput(): string {
  return toLocalInput(new Date().toISOString())
}
