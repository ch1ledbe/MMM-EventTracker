// Run with: node --test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
	if (request === "node_helper") return path.join(__dirname, "..", "dev", "stubs", "node_helper.js");
	if (request === "logger") return path.join(__dirname, "..", "dev", "stubs", "logger.js");
	return resolve.call(this, request, ...args);
};
const definition = require("../node_helper.js");
const Core = require("../core.js");

function createHelper () {
	const helper = Object.create(definition);
	helper.setPath(fs.mkdtempSync(path.join(os.tmpdir(), "eventtracker-")));
	helper.setExpressApp({ get () {}, use () {} });
	helper.start();
	helper.ready = true;
	return helper;
}

const iso = (offset) => Core.todayIso(new Date(Date.now() + offset * 86400000));

test("merge keeps ids and overrides, drops dates removed from the source", () => {
	const helper = createHelper();
	const source = { id: "s1" };
	helper.merge(source, [
		{ title: "Kehricht", date: iso(2), url: "https://x/1" },
		{ title: "Papier", date: iso(4), url: "https://x/2" },
		{ title: "Grün", date: iso(6), url: "https://x/3" }
	]);
	assert.strictEqual(helper.state.events.length, 3);
	const kehricht = helper.state.events[0];
	kehricht.hidden = true;
	kehricht.time = "07:00"; // from the detail page

	// next fetch: Papier was cancelled, a later date appears, Grün is beyond the list
	helper.merge(source, [
		{ title: "Kehricht", date: iso(2), url: "https://x/1" },
		{ title: "Kehricht", date: iso(5), url: "https://x/4" }
	]);
	const titles = helper.state.events.map((e) => `${e.title}@${e.date}`).sort();
	assert.deepStrictEqual(titles, [`Grün@${iso(6)}`, `Kehricht@${iso(2)}`, `Kehricht@${iso(5)}`].sort());
	const again = helper.state.events.find((e) => e.url === "https://x/1");
	assert.strictEqual(again.id, kehricht.id);
	assert.strictEqual(again.hidden, true);
	assert.strictEqual(again.time, "07:00");
});

test("prune removes past fetched events but keeps manual ones", () => {
	const helper = createHelper();
	helper.state.events = [
		{ id: "a", source: "web", title: "old", date: iso(-5) },
		{ id: "b", source: "manual", title: "mine", date: iso(-5) },
		{ id: "c", source: "web", title: "new", date: iso(1) }
	];
	helper.prune();
	assert.deepStrictEqual(helper.state.events.map((e) => e.id), ["b", "c"]);
});

test("validation", () => {
	const helper = createHelper();
	assert.ok(helper.validateSource({ url: "https://example.com/kalender" }).value);
	assert.strictEqual(helper.validateSource({ url: "file:///etc/passwd" }).error, "invalid_url");
	assert.strictEqual(helper.validateManualEvent({ title: "x", date: "2026-02-30" }).error, "invalid_date");
	assert.strictEqual(helper.validateManualEvent({ title: "x", date: "2026-12-01", time: "25:00" }).error, "invalid_time");
	assert.strictEqual(helper.validateType({ name: "x", icon: "<script>" }).error, "invalid_icon");
	assert.strictEqual(helper.validateSettings({ alertTime: "18:00", alertDaysBefore: 2 }).value.alertDaysBefore, 2);
	assert.strictEqual(helper.validateSettings({ alertUntil: "never" }).error, "invalid_alertUntil");
});

test("does not override init(), which MagicMirror calls without arguments", () => {
	assert.strictEqual(Object.prototype.hasOwnProperty.call(definition, "init"), false);
});

test("setup seeds default source and types once", () => {
	const helper = createHelper();
	helper.refresh = () => {};
	helper.setup({ language: "de" });
	assert.strictEqual(helper.state.sources.length, 1);
	assert.match(helper.state.sources[0].url, /lohn-ammannsegg/);
	assert.ok(helper.state.types.length >= 5);
	assert.strictEqual(Core.typeOf({ title: "Kehrichtabfuhr Donnerstag" }, helper.state.types).name, "Kehricht");
	assert.strictEqual(Core.typeOf({ title: "Grünabfuhr" }, helper.state.types).name, "Grünabfuhr");
	assert.strictEqual(Core.typeOf({ title: "Papiersammlung" }, helper.state.types).name, "Papier");
});

test("download waits and retries when the server rate-limits (HTTP 429)", async () => {
	const helper = createHelper();
	const realFetch = global.fetch;
	const realTimeout = global.setTimeout;
	const waits = [];
	let calls = 0;
	global.setTimeout = (fn, ms) => {
		waits.push(ms);
		return realTimeout(fn, 0);
	};
	global.fetch = async () => {
		calls++;
		const limited = calls === 1;
		return {
			ok: !limited,
			status: limited ? 429 : 200,
			headers: { get: (name) => (limited && name === "retry-after" ? "7" : "text/html") },
			text: async () => "<html>ok</html>"
		};
	};
	try {
		const { text } = await helper.download("https://example.com/");
		assert.strictEqual(text, "<html>ok</html>");
		assert.strictEqual(calls, 2);
		assert.deepStrictEqual(waits, [7000]);
	} finally {
		global.fetch = realFetch;
		global.setTimeout = realTimeout;
	}
});
