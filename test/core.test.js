// Run with: node --test
const test = require("node:test");
const assert = require("node:assert");
const Core = require("../core.js");

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const TYPES = [
	{ id: "k", name: "Kehricht", match: "kehricht", icon: "trash-can" },
	{ id: "g", name: "Grün", match: "grün, bio", icon: "leaf", alert: false },
	{ id: "p", name: "Papier", match: "papier", enabled: false }
];
const EVENTS = [
	{ id: "1", title: "Kehrichtabfuhr Donnerstag", date: "2026-12-03", time: "07:00", endTime: "10:00" },
	{ id: "2", title: "Grünabfuhr", date: "2026-12-02" },
	{ id: "3", title: "Papiersammlung", date: "2026-12-01" },
	{ id: "4", title: "Kehrichtabfuhr Donnerstag", date: "2026-12-10", time: "07:00" }
];

test("types match by keyword, explicit type wins", () => {
	assert.strictEqual(Core.typeOf({ title: "Grünabfuhr" }, TYPES).id, "g");
	assert.strictEqual(Core.typeOf({ title: "BIO-Tonne" }, TYPES).id, "g");
	assert.strictEqual(Core.typeOf({ title: "Grünabfuhr", typeId: "k" }, TYPES).id, "k");
	assert.strictEqual(Core.typeOf({ title: "Sonstiges" }, TYPES), null);
});

test("upcoming skips hidden events, disabled types and past events", () => {
	const list = Core.upcoming(EVENTS.concat({ id: "5", title: "Kehricht", date: "2026-12-04", hidden: true }), TYPES, at(2026, 11, 30, 12), {});
	assert.deepStrictEqual(list.map((i) => i.ev.id), ["2", "1", "4"]);
	const later = Core.upcoming(EVENTS, TYPES, at(2026, 12, 3, 10, 1), {});
	assert.deepStrictEqual(later.map((i) => i.ev.id), ["4"]);
	assert.strictEqual(Core.upcoming(EVENTS, TYPES, at(2026, 12, 3, 9), {})[0].running, true);
});

test("upcoming honours maxEvents and maxDaysAhead", () => {
	assert.strictEqual(Core.upcoming(EVENTS, TYPES, at(2026, 11, 30), { maxEvents: 1 }).length, 1);
	assert.deepStrictEqual(Core.upcoming(EVENTS, TYPES, at(2026, 11, 30), { maxDaysAhead: 3 }).map((i) => i.ev.id), ["2", "1"]);
});

test("alert: evening before, until the pickup starts, skips types without alert", () => {
	const opts = { alertDaysBefore: 1, alertTime: "18:00" };
	// Grünabfuhr (02.12.) has no alert -> next alert is Kehricht on 03.12.
	let a = Core.nextAlert(EVENTS, TYPES, at(2026, 12, 2, 17, 59), opts, []);
	assert.strictEqual(a.date, "2026-12-03");
	assert.strictEqual(a.active, false);
	assert.deepStrictEqual(a.from, at(2026, 12, 2, 18));
	a = Core.nextAlert(EVENTS, TYPES, at(2026, 12, 2, 18), opts, []);
	assert.strictEqual(a.active, true);
	assert.deepStrictEqual(a.until, at(2026, 12, 3, 7));
	// after the pickup started the next alert is for the following week
	a = Core.nextAlert(EVENTS, TYPES, at(2026, 12, 3, 7, 1), opts, []);
	assert.strictEqual(a.date, "2026-12-10");
	assert.strictEqual(a.active, false);
});

test("alert: until end, dismissing and switching off", () => {
	const opts = { alertDaysBefore: 1, alertTime: "18:00", alertUntil: "end" };
	const a = Core.nextAlert(EVENTS, TYPES, at(2026, 12, 3, 8), opts, []);
	assert.strictEqual(a.active, true);
	assert.deepStrictEqual(a.until, at(2026, 12, 3, 10));
	const dismissed = Core.nextAlert(EVENTS, TYPES, at(2026, 12, 3, 8), opts, [a.key]);
	assert.strictEqual(dismissed.active, false);
	assert.strictEqual(dismissed.dismissed, true);
	assert.strictEqual(Core.nextAlert(EVENTS, TYPES, at(2026, 12, 3, 8), Object.assign({}, opts, { alertEnabled: false }), []), null);
});

test("alert: same-day events are combined, event override beats type", () => {
	const events = [
		{ id: "a", title: "Grünabfuhr", date: "2026-12-10", alert: true },
		{ id: "b", title: "Kehricht", date: "2026-12-10", time: "07:00" },
		{ id: "c", title: "Kehricht", date: "2026-12-17", time: "07:00", alert: false }
	];
	const a = Core.nextAlert(events, TYPES, at(2026, 12, 9, 20), {}, []);
	assert.deepStrictEqual(a.items.map((i) => i.ev.id).sort(), ["a", "b"]);
	assert.strictEqual(a.key, "2026-12-10|a,b");
	// all-day Grünabfuhr keeps the alert running for the whole day
	assert.deepStrictEqual(a.until, at(2026, 12, 11));
	assert.strictEqual(Core.nextAlert(events, TYPES, at(2026, 12, 16, 20), {}, []), null);
});

test("alert on the same day after the pickup time starts at midnight", () => {
	const a = Core.nextAlert([EVENTS[0]], TYPES, at(2026, 12, 3, 6), { alertDaysBefore: 0, alertTime: "18:00" }, []);
	assert.strictEqual(a.active, true);
	assert.deepStrictEqual(a.from, at(2026, 12, 3));
});

test("display title: event label, then type label, then title", () => {
	assert.strictEqual(Core.displayTitle({ title: "Kehrichtabfuhr Donnerstag" }, { label: "Kehricht" }), "Kehricht");
	assert.strictEqual(Core.displayTitle({ title: "X", label: "Y" }, { label: "Z" }), "Y");
	assert.strictEqual(Core.displayTitle({ title: "X" }, null), "X");
});
