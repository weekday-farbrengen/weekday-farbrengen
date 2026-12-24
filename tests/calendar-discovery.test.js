import test from "node:test";
import assert from "node:assert/strict";
import { calendarEventTimes, isUpcomingLocalSession } from "../src/worker.js";

test("a circle session earlier today is not treated as upcoming in its own timezone", () => {
  const now = new Date("2026-12-25T00:30:00.000Z"); // 7:30 PM on Dec 24 in New York
  assert.equal(isUpcomingLocalSession("2026-12-24", "19:00", "America/New_York", now), false);
  assert.equal(isUpcomingLocalSession("2026-12-24", "20:00", "America/New_York", now), true);
});

test("local upcoming-session comparison works across UTC/local date boundaries", () => {
  const now = new Date("2026-12-24T02:00:00.000Z"); // 4:00 PM on Dec 23 in Honolulu
  assert.equal(isUpcomingLocalSession("2026-12-23", "15:00", "Pacific/Honolulu", now), false);
  assert.equal(isUpcomingLocalSession("2026-12-23", "17:00", "Pacific/Honolulu", now), true);
});

test("overnight calendar events roll the end date into the next day and year", () => {
  const { start, end } = calendarEventTimes(
    "2026-12-31", "23:00", "01:00", "America/New_York"
  );
  assert.equal(start.toISOString(), "2027-01-01T04:00:00.000Z");
  assert.equal(end.toISOString(), "2027-01-01T06:00:00.000Z");
  assert.ok(end > start);
});

test("calendar events without an end time retain the 90-minute default", () => {
  const { start, end } = calendarEventTimes(
    "2026-12-24", "19:00", "", "America/New_York"
  );
  assert.equal(end.getTime() - start.getTime(), 90 * 60 * 1000);
});
