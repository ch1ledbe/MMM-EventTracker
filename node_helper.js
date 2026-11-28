/* MagicMirror²
 * Node Helper: MMM-EventTracker
 * Fetches events from web sources, persists everything in data/eventtracker.json
 * and exposes a small REST API for the web configuration (/eventtracker).
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const NodeHelper = require("node_helper");
const Core = require("./core.js");
const Parser = require("./lib/parser.js");

let Log;
try {
	Log = require("logger");
} catch (e) {
	Log = console;
}

const TAG = "[MMM-EventTracker]";
const LANGUAGES = ["de", "en", "fr", "it"];
const MAX_BODY = 64 * 1024;
const MAX_DETAIL_FETCHES = 40;
const FETCH_TIMEOUT = 20000;
const DETAIL_DELAY = 2000;
const USER_AGENT = "Mozilla/5.0 (compatible; MMM-EventTracker; MagicMirror module)";

const SETTINGS = {
	maxEvents: { type: "int", min: 0, max: 100 },
	maxDaysAhead: { type: "int", min: 0, max: 3650 },
	showDate: { type: "bool" },
	showTime: { type: "bool" },
	showIcons: { type: "bool" },
	showDescription: { type: "bool" },
	highlightNext: { type: "bool" },
	alertEnabled: { type: "bool" },
	alertDaysBefore: { type: "int", min: 0, max: 14 },
	alertTime: { type: "time" },
	alertUntil: { type: "enum", values: ["start", "end"] },
	alertPopup: { type: "bool" },
	alertSound: { type: "bool" },
	alertRepeatMinutes: { type: "int", min: 0, max: 1440 },
	updateIntervalHours: { type: "int", min: 1, max: 168 },
	fetchDetails: { type: "bool" }
};

const DEFAULT_SOURCES = [
	{ name: "Lohn-Ammannsegg – Entsorgungskalender", url: "https://www.lohn-ammannsegg.ch/verwaltung/entsorgung/entsorgungskalender.html/114", enabled: true }
];

const DEFAULT_TYPES = [
	{ name: "Kehricht", match: "kehricht, hauskehricht, abfuhr donnerstag", icon: "trash-can", color: "#9e9e9e" },
	{ name: "Grünabfuhr", match: "grün, gruen, grüngut, bio", icon: "leaf", color: "#4caf50" },
	{ name: "Papier", match: "papier", icon: "newspaper", color: "#2196f3" },
	{ name: "Karton", match: "karton", icon: "box", color: "#a1887f" },
	{ name: "Glas", match: "glas", icon: "wine-bottle", color: "#26a69a" },
	{ name: "Metall", match: "metall, alu, blech", icon: "gears", color: "#78909c" },
	{ name: "Sperrgut", match: "sperrgut", icon: "couch", color: "#ff9800" },
	{ name: "Sonderabfall", match: "sonderabfall, sondermüll, chemikalien", icon: "triangle-exclamation", color: "#f44336" },
	{ name: "Häckseldienst", match: "häcksel, haecksel", icon: "tree", color: "#8bc34a" }
];

module.exports = NodeHelper.create({
	start () {
		this.dataFile = path.join(this.path, "data", "eventtracker.json");
		this.hasDataFile = fs.existsSync(this.dataFile);
		this.state = this.load();
		this.ready = false;
		this.fetching = null;
		this.apiToken = "";
		this.language = "en";
		this.configDefaults = {};
		this.registerRoutes();
		Log.log(`${TAG} web configuration available at /eventtracker (${this.state.events.length} events loaded)`);
	},

	stop () {
		clearTimeout(this.timer);
	},

	// ---------- persistence ----------

	load () {
		const empty = { events: [], types: [], sources: [], settings: {}, dismissed: [], status: {} };
		try {
			const data = JSON.parse(fs.readFileSync(this.dataFile, "utf8"));
			for (const key of ["events", "types", "sources", "dismissed"]) {
				empty[key] = Array.isArray(data[key]) ? data[key] : [];
			}
			for (const key of ["settings", "status"]) {
				empty[key] = data[key] && typeof data[key] === "object" ? data[key] : {};
			}
		} catch (e) {
			if (e.code !== "ENOENT") Log.error(`${TAG} could not read ${this.dataFile}: ${e.message}`);
		}
		return empty;
	},

	save () {
		fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
		const tmp = `${this.dataFile}.tmp`;
		fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
		fs.renameSync(tmp, this.dataFile);
		this.hasDataFile = true;
	},

	newId () {
		return crypto.randomBytes(6).toString("hex");
	},

	// ---------- mirror communication ----------

	socketNotificationReceived (notification, payload) {
		if (notification === "EVENTTRACKER_INIT") return this.setup(payload || {});
		if (notification === "EVENTTRACKER_DISMISS" && payload && typeof payload.key === "string") {
			this.dismiss(payload.key);
			this.save();
			this.broadcast();
		}
	},

	// Not named init(): MagicMirror calls init() without arguments when it creates the helper.
	setup (payload) {
		this.apiToken = typeof payload.apiToken === "string" ? payload.apiToken : "";
		this.language = LANGUAGES.includes(payload.language) ? payload.language : "en";
		this.configDefaults = this.validateSettings(payload.defaults || {}).value || {};

		// Seed sources, types and manual events from config.js once, as long as nothing has been saved yet.
		if (!this.hasDataFile) {
			const sources = Array.isArray(payload.sources) && payload.sources.length > 0 ? payload.sources : DEFAULT_SOURCES;
			this.state.sources = this.validList(sources, (s) => this.validateSource(s));
			const types = Array.isArray(payload.types) && payload.types.length > 0 ? payload.types : DEFAULT_TYPES;
			this.state.types = this.validList(types, (t) => this.validateType(t));
			if (Array.isArray(payload.events)) {
				this.state.events = this.validList(payload.events, (ev) => this.validateManualEvent(ev))
					.map((ev) => Object.assign(ev, { source: "manual" }));
			}
			this.save();
		}
		this.ready = true;
		this.broadcast();
		if (!this.timer) this.refresh(false);
	},

	validList (list, validate) {
		return list.map(validate).filter((res) => res.value).map((res) => Object.assign({ id: this.newId() }, res.value));
	},

	settings () {
		return Object.assign({}, Core.DEFAULT_SETTINGS, this.configDefaults, this.state.settings);
	},

	broadcast () {
		this.sendSocketNotification("EVENTTRACKER_DATA", {
			events: this.state.events,
			types: this.state.types,
			settings: this.state.settings,
			dismissed: this.state.dismissed
		});
	},

	dismiss (key) {
		if (!this.state.dismissed.includes(key)) this.state.dismissed.push(key);
		// keys start with the event date; forget keys of past days
		const today = Core.todayIso();
		this.state.dismissed = this.state.dismissed.filter((k) => k.slice(0, 10) >= today).slice(-50);
	},

	// ---------- fetching ----------

	schedule () {
		clearTimeout(this.timer);
		const hours = this.settings().updateIntervalHours || 6;
		this.timer = setTimeout(() => this.refresh(false), hours * 3600000);
	},

	/** Fetches all enabled sources. Concurrent calls share the running fetch. */
	refresh (force) {
		if (this.fetching) return this.fetching;
		this.fetching = (async () => {
			try {
				for (const source of this.state.sources) {
					if (source.enabled === false) continue;
					await this.fetchSource(source, force);
				}
				this.prune();
				this.save();
				this.broadcast();
			} catch (e) {
				Log.error(`${TAG} refresh failed: ${e.stack || e}`);
			} finally {
				this.fetching = null;
				this.schedule();
			}
		})();
		return this.fetching;
	},

	async download (url, retries = 3) {
		const res = await fetch(url, {
			headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/calendar;q=0.9,*/*;q=0.8" },
			signal: AbortSignal.timeout(FETCH_TIMEOUT)
		});
		// Rate limited (the GOViS servers allow ~4 quick requests): wait as told and try again.
		if ((res.status === 429 || res.status === 503) && retries > 0) {
			const seconds = Math.min(Math.max(Number(res.headers.get("retry-after")) || 10, 1), 60);
			await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
			return this.download(url, retries - 1);
		}
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return { text: await res.text(), contentType: res.headers.get("content-type") || "" };
	},

	async fetchSource (source, force) {
		const status = { time: new Date().toISOString(), ok: false, count: 0, error: "" };
		try {
			const { text, contentType } = await this.download(source.url);
			const isIcs = Parser.looksLikeIcs(text, contentType);
			const incoming = isIcs ? Parser.parseIcs(text) : Parser.parseGovisList(text, source.url);
			if (incoming.length === 0 && !isIcs) throw new Error("no_events_found");
			this.merge(source, incoming);
			if (!isIcs && this.settings().fetchDetails) await this.fetchDetails(source, force);
			status.ok = true;
			status.count = incoming.length;
			Log.log(`${TAG} ${source.name || source.url}: ${incoming.length} events`);
		} catch (e) {
			if (e.name === "TimeoutError" || e.name === "AbortError") status.error = "timeout";
			else if (e.message === "fetch failed") status.error = "unreachable";
			else status.error = e.message;
			Log.warn(`${TAG} ${source.name || source.url}: ${status.error}`);
		}
		this.state.status[source.id] = status;
	},

	/**
	 * Merges fetched events into the store. Events keep their id and user overrides (hidden, alert, label, type).
	 * The sources only list the next few dates, so older fetched events stay until they are past – unless the
	 * source now lists later dates but no longer this one (cancelled or moved).
	 */
	merge (source, incoming) {
		const today = Core.todayIso();
		const keyOf = (ev) => `${source.id}|${ev.uid || ev.url || `${ev.title}|${ev.date}`}`;
		const seen = new Set();
		let lastDate = "";
		for (const item of incoming) {
			if (!Core.isValidDate(item.date)) continue;
			const key = keyOf(item);
			if (seen.has(key)) continue;
			seen.add(key);
			if (item.date > lastDate) lastDate = item.date;
			const existing = this.state.events.find((ev) => ev.key === key);
			const fields = {
				title: String(item.title).slice(0, 120),
				date: item.date,
				url: item.url || "",
				sourceId: source.id
			};
			// list pages have no times – keep times and description from the detail page unless the date moved
			for (const f of ["time", "endTime", "description"]) {
				if (item[f]) fields[f] = String(item[f]);
			}
			if (existing) {
				if (existing.date !== item.date) existing.detailsFetched = false;
				Object.assign(existing, fields);
			} else {
				this.state.events.push(Object.assign({ id: this.newId(), key, source: "web", time: "", endTime: "", description: "" }, fields));
			}
		}
		this.state.events = this.state.events.filter((ev) => {
			if (ev.sourceId !== source.id || seen.has(ev.key)) return true;
			return !(ev.date >= today && ev.date <= lastDate);
		});
	},

	async fetchDetails (source, force) {
		let fetched = 0;
		for (const ev of this.state.events) {
			if (ev.sourceId !== source.id || !ev.url || (ev.detailsFetched && !force)) continue;
			if (ev.date < Core.todayIso() || fetched >= MAX_DETAIL_FETCHES) continue;
			// be polite: the municipality servers rate-limit bursts of requests (HTTP 429)
			if (fetched > 0) await new Promise((resolve) => setTimeout(resolve, DETAIL_DELAY));
			fetched++;
			try {
				const { text } = await this.download(ev.url);
				const detail = Parser.parseGovisDetail(text, ev.url);
				if (detail.time) ev.time = detail.time;
				if (detail.endTime) ev.endTime = detail.endTime;
				if (detail.description) ev.description = detail.description;
				ev.detailsFetched = true;
			} catch (e) {
				Log.warn(`${TAG} details for "${ev.title}" (${ev.date}): ${e.message}`);
			}
		}
	},

	/** Removes fetched events of the past (manual events are kept until deleted). */
	prune () {
		const limit = Core.todayIso(new Date(Date.now() - 2 * 86400000));
		this.state.events = this.state.events.filter((ev) => ev.source === "manual" || ev.date >= limit);
		const ids = new Set(this.state.sources.map((s) => s.id));
		for (const id of Object.keys(this.state.status)) if (!ids.has(id)) delete this.state.status[id];
	},

	// ---------- REST API ----------

	registerRoutes () {
		this.expressApp.get("/eventtracker", (req, res) => {
			res.writeHead(302, { Location: "/modules/MMM-EventTracker/public/config.html" });
			res.end();
		});
		this.expressApp.use("/eventtracker/api", (req, res) => {
			this.handleApi(req, res).catch((e) => {
				Log.error(`${TAG} ${e.stack || e}`);
				this.send(res, 500, { error: "internal_error" });
			});
		});
	},

	send (res, status, body) {
		if (res.headersSent) return;
		res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
		res.end(body === undefined ? "" : JSON.stringify(body));
	},

	authorized (req) {
		if (!this.apiToken) return true;
		const given = Buffer.from(String(req.headers["x-eventtracker-token"] || ""));
		const expected = Buffer.from(this.apiToken);
		return given.length === expected.length && crypto.timingSafeEqual(given, expected);
	},

	readBody (req) {
		// Express may already have parsed the body (express.json()).
		if (req._body && req.body && typeof req.body === "object") return Promise.resolve(req.body);
		if (req.readableEnded) return Promise.resolve({});
		return new Promise((resolve, reject) => {
			let raw = "";
			req.setEncoding("utf8");
			req.on("data", (chunk) => {
				raw += chunk;
				if (raw.length > MAX_BODY) {
					reject(Object.assign(new Error("body too large"), { status: 413 }));
					req.destroy();
				}
			});
			req.on("end", () => {
				try {
					resolve(raw ? JSON.parse(raw) : {});
				} catch (e) {
					reject(Object.assign(new Error("invalid json"), { status: 400 }));
				}
			});
			req.on("error", reject);
		});
	},

	async handleApi (req, res) {
		const parts = new URL(req.url, "http://localhost").pathname.split("/").filter(Boolean);
		const method = req.method;

		if (parts[0] === "meta" && method === "GET") {
			return this.send(res, 200, { ready: this.ready, needsToken: !!this.apiToken, language: this.language, languages: LANGUAGES });
		}
		if (!this.ready) return this.send(res, 503, { error: "not_ready" });
		if (!this.authorized(req)) return this.send(res, 401, { error: "unauthorized" });

		let body = {};
		if (method === "POST" || method === "PUT") {
			try {
				body = await this.readBody(req);
			} catch (e) {
				return this.send(res, e.status || 400, { error: e.message });
			}
		}

		const [resource, id] = parts;

		if (resource === "state" && method === "GET") {
			return this.send(res, 200, Object.assign({ defaults: Object.assign({}, Core.DEFAULT_SETTINGS, this.configDefaults), fetching: !!this.fetching }, this.state));
		}

		if (resource === "settings" && method === "PUT") {
			const result = this.validateSettings(body);
			if (result.error) return this.send(res, 400, { error: result.error });
			const intervalChanged = result.value.updateIntervalHours !== undefined && result.value.updateIntervalHours !== this.settings().updateIntervalHours;
			this.state.settings = Object.assign({}, this.state.settings, result.value);
			if (intervalChanged && !this.fetching) this.schedule();
			return this.commit(res, 200, this.state.settings);
		}

		if (resource === "refresh" && method === "POST") {
			await this.refresh(true);
			return this.send(res, 200, { status: this.state.status });
		}

		if (resource === "alert" && method === "POST") {
			if (id === "dismiss") {
				if (typeof body.key !== "string" || body.key.length > 500) return this.send(res, 400, { error: "invalid_key" });
				this.dismiss(body.key);
				return this.commit(res, 200, { dismissed: this.state.dismissed });
			}
			if (id === "reset") {
				this.state.dismissed = [];
				return this.commit(res, 200, { dismissed: [] });
			}
			if (id === "test") {
				this.sendSocketNotification("EVENTTRACKER_TEST_ALERT", {});
				return this.send(res, 204);
			}
		}

		if (resource === "events") return this.handleEvents(req, res, method, id, body);
		if (resource === "types" && parts[2] === "move" && method === "POST") {
			const index = this.state.types.findIndex((tp) => tp.id === id);
			const target = index + (Number(body.delta) < 0 ? -1 : 1);
			if (index === -1) return this.send(res, 404, { error: "not_found" });
			if (target >= 0 && target < this.state.types.length) {
				const [item] = this.state.types.splice(index, 1);
				this.state.types.splice(target, 0, item);
			}
			return this.commit(res, 200, this.state.types);
		}
		if (resource === "types") return this.handleCollection(res, method, id, body, "types", (b) => this.validateType(b));
		if (resource === "sources") {
			const result = this.handleCollection(res, method, id, body, "sources", (b) => this.validateSource(b));
			if (method === "DELETE" && id) {
				this.state.events = this.state.events.filter((ev) => ev.sourceId !== id);
				this.save();
				this.broadcast();
			}
			return result;
		}
		return this.send(res, 404, { error: "not_found" });
	},

	handleEvents (req, res, method, id, body) {
		const list = this.state.events;
		if (!id && method === "GET") return this.send(res, 200, list);
		if (!id && method === "POST") {
			const result = this.validateManualEvent(body);
			if (result.error) return this.send(res, 400, { error: result.error });
			const ev = Object.assign({ id: this.newId(), source: "manual" }, result.value);
			list.push(ev);
			return this.commit(res, 201, ev);
		}
		const index = list.findIndex((ev) => ev.id === id);
		if (!id || index === -1) return this.send(res, 404, { error: "not_found" });
		const current = list[index];
		if (method === "PUT") {
			// Fetched events: only the user overrides can be changed, the rest comes from the source.
			const result = current.source === "manual" ? this.validateManualEvent(body) : this.validateOverrides(body);
			if (result.error) return this.send(res, 400, { error: result.error });
			list[index] = Object.assign({}, current, result.value, { id });
			return this.commit(res, 200, list[index]);
		}
		if (method === "DELETE") {
			if (current.source !== "manual") return this.send(res, 400, { error: "fetched_event" });
			list.splice(index, 1);
			return this.commit(res, 204);
		}
		return this.send(res, 405, { error: "method_not_allowed" });
	},

	handleCollection (res, method, id, body, name, validate) {
		const list = this.state[name];
		if (!id && method === "GET") return this.send(res, 200, list);
		if (!id && method === "POST") {
			const result = validate(body);
			if (result.error) return this.send(res, 400, { error: result.error });
			const item = Object.assign({ id: this.newId() }, result.value);
			list.push(item);
			return this.commit(res, 201, item);
		}
		const index = list.findIndex((item) => item.id === id);
		if (!id || index === -1) return this.send(res, 404, { error: "not_found" });
		if (method === "PUT") {
			const result = validate(body);
			if (result.error) return this.send(res, 400, { error: result.error });
			list[index] = Object.assign({ id }, result.value);
			return this.commit(res, 200, list[index]);
		}
		if (method === "DELETE") {
			list.splice(index, 1);
			if (name === "types") {
				for (const ev of this.state.events) if (ev.typeId === id) delete ev.typeId;
			}
			return this.commit(res, 204);
		}
		return this.send(res, 405, { error: "method_not_allowed" });
	},

	commit (res, status, body) {
		this.save();
		this.broadcast();
		this.send(res, status, body);
	},

	// ---------- validation ----------

	str (value, max) {
		return typeof value === "string" ? value.trim().slice(0, max) : "";
	},

	validIcon (icon) {
		return /^[a-z0-9 -]{0,60}$/i.test(icon);
	},

	validColor (color) {
		return !color || /^#[0-9a-f]{6}$/i.test(color);
	},

	validateOverrides (input) {
		if (!input || typeof input !== "object") return { error: "invalid_event" };
		const value = { hidden: input.hidden === true };
		if (input.alert === true || input.alert === false) value.alert = input.alert;
		else value.alert = null;
		const label = this.str(input.label, 100);
		value.label = label;
		const typeId = this.str(input.typeId, 40);
		if (typeId && !this.state.types.some((t) => t.id === typeId)) return { error: "invalid_type" };
		value.typeId = typeId;
		return { value };
	},

	validateManualEvent (input) {
		if (!input || typeof input !== "object") return { error: "invalid_event" };
		const title = this.str(input.title, 120);
		if (!title) return { error: "invalid_title" };
		if (!Core.isValidDate(input.date)) return { error: "invalid_date" };
		const time = this.str(input.time, 5);
		if (time && !Core.isValidTime(time)) return { error: "invalid_time" };
		const endTime = this.str(input.endTime, 5);
		if (endTime && !Core.isValidTime(endTime)) return { error: "invalid_time" };
		const overrides = this.validateOverrides(input);
		if (overrides.error) return overrides;
		return {
			value: Object.assign(overrides.value, {
				title,
				date: input.date,
				time,
				endTime: time ? endTime : "",
				description: this.str(input.description, 1000)
			})
		};
	},

	validateType (input) {
		if (!input || typeof input !== "object") return { error: "invalid_type" };
		const name = this.str(input.name, 60);
		if (!name) return { error: "invalid_name" };
		const icon = this.str(input.icon, 60);
		if (!this.validIcon(icon)) return { error: "invalid_icon" };
		const color = this.str(input.color, 7);
		if (!this.validColor(color)) return { error: "invalid_color" };
		return {
			value: {
				name,
				match: this.str(input.match, 300),
				label: this.str(input.label, 60),
				icon,
				color,
				alert: input.alert !== false,
				enabled: input.enabled !== false
			}
		};
	},

	validateSource (input) {
		if (!input || typeof input !== "object") return { error: "invalid_source" };
		const url = this.str(input.url, 500);
		let parsed;
		try {
			parsed = new URL(url);
		} catch (e) {
			return { error: "invalid_url" };
		}
		if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { error: "invalid_url" };
		return { value: { name: this.str(input.name, 100) || parsed.hostname, url: parsed.href, enabled: input.enabled !== false } };
	},

	validateSettings (input) {
		if (!input || typeof input !== "object") return { error: "invalid_settings" };
		const value = {};
		for (const [key, rule] of Object.entries(SETTINGS)) {
			if (input[key] === undefined) continue;
			const v = input[key];
			if (rule.type === "bool") {
				if (typeof v !== "boolean") return { error: `invalid_${key}` };
				value[key] = v;
			} else if (rule.type === "int") {
				const n = Number(v);
				if (!Number.isInteger(n) || n < rule.min || n > rule.max) return { error: `invalid_${key}` };
				value[key] = n;
			} else if (rule.type === "time") {
				if (!Core.isValidTime(v)) return { error: `invalid_${key}` };
				value[key] = v;
			} else if (!rule.values.includes(v)) {
				return { error: `invalid_${key}` };
			} else {
				value[key] = v;
			}
		}
		return { value };
	}
});
