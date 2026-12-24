import assert from "node:assert/strict"
import test from "node:test"

import {
  applyAck,
  applyPush,
  emptyPushAlerts,
  sanitizePushPayload,
} from "../lib/push-alerts.ts"

test("multiple pushes accumulate and ack is per tag", () => {
  let state = applyPush(emptyPushAlerts, { title: "A", tag: "device-1" })
  state = applyPush(state, { title: "B", tag: "device-2" })
  assert.deepEqual(
    state.alerts.map((alert) => alert.title),
    ["A", "B"]
  )

  state = applyAck(state, ["device-1"])
  assert.deepEqual(
    state.alerts.map((alert) => alert.tag),
    ["device-2"]
  )

  // Same tag after ack is a new incident and shows again.
  state = applyPush(state, { title: "A2", tag: "device-1" })
  assert.deepEqual(
    state.alerts.map((alert) => alert.title),
    ["B", "A2"]
  )
  const next = applyPush(state, { title: "C", tag: "device-3" })
  assert.equal(next.alerts.length, 3)
})

test("empty or blank ack is a no-op", () => {
  let state = applyPush(emptyPushAlerts, { title: "A", tag: "d1" })
  state = applyPush(state, { title: "B" })
  assert.equal(applyAck(state, []), state)
  assert.equal(applyAck(state, [""]), state)
  assert.equal(applyAck(state, ["missing"]), state)
  assert.deepEqual(
    state.alerts.map((alert) => alert.title),
    ["A", "B"]
  )
})

test("repeat push with same tag replaces existing alert", () => {
  let state = applyPush(emptyPushAlerts, { title: "A", tag: "d1" })
  state = applyPush(state, { title: "A updated", tag: "d1" })
  assert.equal(state.alerts.length, 1)
  assert.equal(state.alerts[0].title, "A updated")
})

test("untagged alerts get distinct keys and dismiss one at a time", () => {
  let state = applyPush(emptyPushAlerts, { title: "A" })
  state = applyPush(state, { title: "A", tag: "d1" })
  assert.notEqual(state.alerts[0].key, state.alerts[1].key)
  const firstKey = state.alerts[0].key
  state = applyAck(state, [firstKey])
  assert.deepEqual(
    state.alerts.map((alert) => alert.tag),
    ["d1"]
  )
})

test("untrusted payload fields are sanitized", () => {
  const payload = sanitizePushPayload({
    title: { bad: true },
    body: 42,
    url: "javascript:alert(1)",
    tag: ["x"],
  })
  assert.deepEqual(payload, {
    title: undefined,
    body: undefined,
    url: undefined,
    tag: undefined,
  })
  assert.equal(sanitizePushPayload({ url: "//evil.example" }).url, undefined)
  assert.equal(sanitizePushPayload({ url: "https://evil.example" }).url, undefined)
  assert.equal(sanitizePushPayload({ url: "/problems" }).url, "/problems")
})
