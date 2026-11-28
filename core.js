/* MMM-EventTracker
 * Shared logic, used by the mirror frontend, the web configuration and the node helper.
 */
(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) {
		module.exports = api;
	} else {
		root.EventTrackerCore = api;
	}
})(typeof self !== "undefined" ? self : this, function () {
	const DAY = 86400000;
	const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
	const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

	const DEFAULT_SETTINGS = {
		maxEvents: 6,
		maxDaysAhead: 0,
		showDate: true,
		showTime: true,
		showIcons: true,
		showDescription: false,
		highlightNext: true,
		alertEnabled: true,
		alertDaysBefore: 1,
		alertTime: "18:00",
		alertUntil: "start",
		alertPopup: true,
		alertSound: false,
		alertRepeatMinutes: 0,
		updateIntervalHours: 6,
		fetchDetails: true
	};

	function isValidDate (value) {
		const m = DATE_RE.exec(value || "");
		if (!m) return false;
		const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
		return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
	}

	function isValidTime (value) {
		return TIME_RE.test(value || "");
	}

	function at (date, time) {
		const d = DATE_RE.exec(date || "");
		if (!d) return null;
		const t = TIME_RE.exec(time || "");
		return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), t ? Number(t[1]) : 0, t ? Number(t[2]) : 0);
	}

	function startOfDay (date) {
		return new Date(date.getFullYear(), date.getMonth(), date.getDate());
	}

	function addDays (date, n) {
		return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, date.getHours(), date.getMinutes());
	}

	/** Calendar days between two dates (0 = same day), independent of DST. */
	function dayDiff (from, to) {
		return Math.round((startOfDay(to) - startOfDay(from)) / DAY);
	}

	function todayIso (now) {
		const d = now || new Date();
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
	}

	/** Start and end of an event. Without end time the event lasts until the end of its day. */
	function span (ev) {
		const start = at(ev.date, ev.time);
		if (!start) return null;
		let end = ev.endTime && ev.time ? at(ev.date, ev.endTime) : null;
		if (!end || end <= start) end = addDays(startOfDay(start), 1);
		return { start, end, allDay: !ev.time };
	}

	/**
	 * Finds the type of an event: an explicitly assigned type, otherwise the first type
	 * whose keywords (comma separated, case insensitive) occur in the title.
	 */
	function typeOf (ev, types) {
		const list = Array.isArray(types) ? types : [];
		if (ev.typeId) {
			const explicit = list.find((t) => t.id === ev.typeId);
			if (explicit) return explicit;
		}
		const title = String(ev.title || "").toLowerCase();
		for (const type of list) {
			const keywords = String(type.match || "").split(",").map((k) => k.trim().toLowerCase()).filter(Boolean);
			if (keywords.some((k) => title.includes(k))) return type;
		}
		return null;
	}

	function displayTitle (ev, type) {
		if (ev.label) return ev.label;
		if (type && type.label) return type.label;
		return ev.title;
	}

	function isVisible (ev, type) {
		return ev.hidden !== true && !(type && type.enabled === false);
	}

	function wantsAlert (ev, type) {
		if (ev.alert === false || ev.alert === true) return ev.alert;
		return !(type && type.alert === false);
	}

	/**
	 * Upcoming visible events, sorted by start.
	 * @returns {{ev: object, type: object|null, start: Date, end: Date, allDay: boolean, running: boolean}[]}
	 */
	function upcoming (events, types, now, opts) {
		const o = Object.assign({}, DEFAULT_SETTINGS, opts);
		const limitDate = o.maxDaysAhead > 0 ? addDays(startOfDay(now), o.maxDaysAhead + 1) : null;
		const list = [];
		for (const ev of events || []) {
			const s = span(ev);
			if (!s || s.end <= now) continue;
			const type = typeOf(ev, types);
			if (!isVisible(ev, type)) continue;
			if (limitDate && s.start >= limitDate) continue;
			list.push(Object.assign({ ev, type, running: s.start <= now }, s));
		}
		list.sort((a, b) => a.start - b.start || String(a.ev.title).localeCompare(String(b.ev.title)));
		return o.maxEvents > 0 ? list.slice(0, o.maxEvents) : list;
	}

	/**
	 * Alert for the next event(s) with alerts enabled. All alert events on the same day are combined.
	 * The alert starts `alertDaysBefore` days before the event at `alertTime` and ends at the
	 * start of the event (`alertUntil: "start"`, all-day events: end of day) or at its end (`"end"`).
	 * @returns {null|{key: string, date: string, items: object[], from: Date, until: Date, active: boolean, dismissed: boolean}}
	 */
	function nextAlert (events, types, now, opts, dismissed) {
		const o = Object.assign({}, DEFAULT_SETTINGS, opts);
		if (!o.alertEnabled) return null;
		const candidates = upcoming(events, types, now, Object.assign({}, o, { maxEvents: 0, maxDaysAhead: 0 }))
			.filter((item) => wantsAlert(item.ev, item.type))
			.filter((item) => alertUntil(item, o) > now);
		if (candidates.length === 0) return null;
		const date = candidates[0].ev.date;
		const items = candidates.filter((item) => item.ev.date === date);
		const until = new Date(Math.max(...items.map((item) => alertUntil(item, o))));
		let from = alertFrom(items[0], o);
		// e.g. "same day at 18:00" for a pickup at 07:00 -> alert from midnight instead of never
		if (from >= until) from = startOfDay(items[0].start);
		const key = `${date}|${items.map((item) => item.ev.id).sort().join(",")}`;
		const isDismissed = Array.isArray(dismissed) && dismissed.includes(key);
		return { key, date, items, from, until, active: now >= from && now < until && !isDismissed, dismissed: isDismissed };
	}

	function alertFrom (item, o) {
		const t = TIME_RE.exec(o.alertTime || "") || [null, "18", "00"];
		const base = startOfDay(item.start);
		const from = new Date(base.getFullYear(), base.getMonth(), base.getDate() - Number(o.alertDaysBefore || 0), Number(t[1]), Number(t[2]));
		return from;
	}

	function alertUntil (item, o) {
		if (o.alertUntil === "end" || item.allDay) return item.end;
		return item.start;
	}

	return { DEFAULT_SETTINGS, isValidDate, isValidTime, at, span, dayDiff, todayIso, typeOf, displayTitle, isVisible, wantsAlert, upcoming, nextAlert };
});
