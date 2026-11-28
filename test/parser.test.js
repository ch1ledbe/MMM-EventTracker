// Run with: node --test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const Parser = require("../lib/parser.js");

const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
const BASE = "https://www.lohn-ammannsegg.ch/verwaltung/entsorgung/entsorgungskalender.html/114";

test("GOViS list: uses the visible date, not the series start in the datetime attribute", () => {
	const events = Parser.parseGovisList(fixture("govis-list.html"), BASE);
	assert.strictEqual(events.length, 4);
	assert.deepStrictEqual(events.map((e) => [e.title, e.date]), [
		["Grünabfuhr", "2026-12-10"],
		["Papiersammlung", "2026-12-14"],
		["Kehrichtabfuhr Donnerstag", "2026-12-24"],
		["Kehrichtabfuhr Donnerstag", "2026-12-31"]
	]);
	assert.match(events[0].url, /^https:\/\/www\.lohn-ammannsegg\.ch\/.*\/eventdate\/5354$/);
	assert.notStrictEqual(events[2].url, events[3].url);
});

test("GOViS detail: time range and description", () => {
	const detail = Parser.parseGovisDetail(fixture("govis-detail.html"), BASE);
	assert.strictEqual(detail.time, "07:00");
	assert.strictEqual(detail.endTime, "10:00");
	assert.match(detail.description, /KEBAG/);
	assert.match(detail.ical, /iCalendar-generate/);
});

test("iCalendar: UTC times are converted to local time", () => {
	const [ev] = Parser.parseIcs(fixture("govis-event.ics"));
	assert.strictEqual(ev.title, "Grünabfuhr");
	const local = new Date(Date.UTC(2026, 11, 10, 5, 30));
	assert.strictEqual(ev.date, "2026-12-10");
	assert.strictEqual(ev.time, `${String(local.getHours()).padStart(2, "0")}:30`);
});

test("iCalendar: all-day events, folded lines and escapes", () => {
	const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a1\r\nDTSTART;VALUE=DATE:20270105\r\nSUMMARY:Karton\\, Papier\r\nDESCRIPTION:Zeile 1\\nZei\r\n le 2\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
	const [ev] = Parser.parseIcs(ics);
	assert.deepStrictEqual([ev.title, ev.date, ev.time, ev.description, ev.uid], ["Karton, Papier", "2027-01-05", "", "Zeile 1\nZeile 2", "a1"]);
	assert.ok(Parser.looksLikeIcs(ics, ""));
	assert.ok(!Parser.looksLikeIcs("<html>", "text/html"));
});

test("date text in several languages and formats", () => {
	assert.strictEqual(Parser.parseDateText("10. Dezember 2026"), "2026-12-10");
	assert.strictEqual(Parser.parseDateText("3. März 2027"), "2027-03-03");
	assert.strictEqual(Parser.parseDateText("1 février 2027"), "2027-02-01");
	assert.strictEqual(Parser.parseDateText("12 giugno 2027"), "2027-06-12");
	assert.strictEqual(Parser.parseDateText("05.01.2027"), "2027-01-05");
	assert.strictEqual(Parser.parseDateText("{ts '2026-12-10 00:00:00'}"), "2026-12-10");
	assert.strictEqual(Parser.parseDateText("31. Februar 2027"), null);
	assert.strictEqual(Parser.parseDateText("irgendwas"), null);
});
