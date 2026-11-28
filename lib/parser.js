/* MMM-EventTracker
 * Parsers for event sources:
 *  - GOViS CMS event lists (used by many Swiss municipalities, e.g. lohn-ammannsegg.ch "Entsorgungskalender")
 *  - GOViS CMS event detail pages (start/end time and description)
 *  - iCalendar (.ics) feeds
 * No dependencies – regular expressions only, tolerant to small markup changes.
 */

const MONTHS = {
	// German
	januar: 1, jänner: 1, februar: 2, märz: 3, maerz: 3, april: 4, mai: 5, juni: 6, juli: 7, august: 8, september: 9, oktober: 10, november: 11, dezember: 12,
	// French
	janvier: 1, février: 2, fevrier: 2, mars: 3, avril: 4, juin: 6, juillet: 7, août: 8, aout: 8, septembre: 9, octobre: 10, novembre: 11, décembre: 12, decembre: 12,
	// Italian
	gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6, luglio: 7, agosto: 8, settembre: 9, ottobre: 10, dicembre: 12,
	// English
	january: 1, february: 2, march: 3, may: 5, june: 6, july: 7, october: 10, december: 12
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", agrave: "à", ndash: "–", mdash: "—", hellip: "…" };

function decodeEntities (text) {
	return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code) => {
		if (code[0] === "#") {
			const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
			return Number.isFinite(n) ? String.fromCodePoint(n) : m;
		}
		return ENTITIES[code] !== undefined ? ENTITIES[code] : m;
	});
}

function stripTags (html) {
	return decodeEntities(String(html).replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]*>/g, ""))
		.replace(/[ \t\u00a0]+/g, " ")
		.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

const pad = (n) => String(n).padStart(2, "0");

function isoDate (y, m, d) {
	if (!(y > 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
	const date = new Date(y, m - 1, d);
	if (date.getMonth() !== m - 1) return null;
	return `${y}-${pad(m)}-${pad(d)}`;
}

/** "10. Dezember 2026", "10 décembre 2026", "10.12.2026", "2026-12-10" -> "2026-12-10" */
function parseDateText (text) {
	const s = decodeEntities(String(text || "")).trim().toLowerCase();
	let m = /(\d{1,2})\.?\s+([a-zäöüéèûôàç]+)\.?\s+(\d{4})/.exec(s);
	if (m && MONTHS[m[2]]) return isoDate(Number(m[3]), MONTHS[m[2]], Number(m[1]));
	m = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s);
	if (m) return isoDate(Number(m[3]), Number(m[2]), Number(m[1]));
	m = /(\d{4})-(\d{2})-(\d{2})/.exec(s);
	if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
	return null;
}

/** "6:30" / "06.30" -> "06:30" */
function normTime (text) {
	const m = /(\d{1,2})[:.](\d{2})/.exec(String(text || ""));
	if (!m) return "";
	const h = Number(m[1]);
	const mi = Number(m[2]);
	return h < 24 && mi < 60 ? `${pad(h)}:${m[2]}` : "";
}

function absoluteUrl (href, base) {
	try {
		return new URL(decodeEntities(href), base).href;
	} catch (e) {
		return "";
	}
}

/**
 * Parses a GOViS CMS event list page.
 * The visible date text is used (the datetime attribute holds the start of the series, not the occurrence).
 * @returns {{title: string, date: string, url: string}[]}
 */
function parseGovisList (html, baseUrl) {
	const events = [];
	const items = String(html).split(/<li\b[^>]*class="[^"]*\bevent-item\b[^"]*"[^>]*>/i).slice(1);
	for (const chunk of items) {
		const item = chunk.split(/<\/li>/i)[0];
		const titleMatch = /class="[^"]*\bevent-title\b[^"]*"[^>]*>([\s\S]*?)<\/h\d>/i.exec(item);
		if (!titleMatch) continue;
		const title = stripTags(titleMatch[1]).replace(/\s+/g, " ").trim();
		const hrefMatch = /<a\b[^>]*href="([^"]+)"/i.exec(titleMatch[1]);
		const timeMatch = /<time\b[^>]*class="[^"]*\bdtstart\b[^"]*"[^>]*>([\s\S]*?)<\/time>/i.exec(item);
		let date = timeMatch ? parseDateText(stripTags(timeMatch[1])) : null;
		if (!date && timeMatch) {
			const attr = /datetime="([^"]+)"/i.exec(timeMatch[0]);
			date = attr ? parseDateText(attr[1]) : null;
		}
		if (!title || !date) continue;
		const timeFrom = /class="[^"]*\bevent-time-from\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(item);
		const timeTo = /class="[^"]*\bevent-time-to\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(item);
		const fromText = timeFrom ? stripTags(timeFrom[1]).replace(/^[^,]*/, "") : "";
		events.push({
			title,
			date,
			time: normTime(fromText),
			endTime: timeTo ? normTime(stripTags(timeTo[1])) : "",
			url: hrefMatch ? absoluteUrl(hrefMatch[1], baseUrl) : ""
		});
	}
	return events;
}

/**
 * Parses a GOViS CMS event detail page.
 * @returns {{time: string, endTime: string, description: string, ical: string}}
 */
function parseGovisDetail (html, baseUrl) {
	const s = String(html);
	const from = /class="[^"]*\bevent-time-from\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(s);
	const to = /class="[^"]*\bevent-time-to\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i.exec(s);
	// "<time>10. Dezember 2026</time>, 6:30" -> only the part after the date
	const fromText = from ? stripTags(from[1].replace(/<time\b[\s\S]*?<\/time>/i, "")) : "";
	const content = /class="[^"]*\bmod-event__content\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(s);
	const ical = /href="([^"]*iCalendar[^"]*)"/i.exec(s);
	return {
		time: normTime(fromText),
		endTime: to ? normTime(stripTags(to[1])) : "",
		description: content ? stripTags(content[1]).slice(0, 1000) : "",
		ical: ical ? absoluteUrl(ical[1], baseUrl) : ""
	};
}

function unfoldIcs (text) {
	return String(text).replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function icsValue (v) {
	return v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
}

/** "20261210T053000Z" / "20261210T063000" / "20261210" -> { date, time } in local time */
function parseIcsDate (value, params) {
	const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
	if (!m) return null;
	if (!m[4] || /VALUE=DATE(?!-)/i.test(params)) return { date: isoDate(Number(m[1]), Number(m[2]), Number(m[3])), time: "" };
	let d;
	// Treat a "UTC" TZID like a Z suffix (GOViS exports UTC values with TZID="(UTC) …").
	if (m[7] || /TZID="?\(?UTC/i.test(params)) d = new Date(Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6] || 0));
	else d = new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6] || 0);
	return { date: isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate()), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

/**
 * Parses an iCalendar feed (single events, no RRULE expansion).
 * @returns {{title: string, date: string, time: string, endTime: string, description: string, uid: string, url: string}[]}
 */
function parseIcs (text) {
	const events = [];
	const blocks = unfoldIcs(text).split("BEGIN:VEVENT").slice(1);
	for (const block of blocks) {
		const body = block.split("END:VEVENT")[0];
		const ev = { title: "", date: "", time: "", endTime: "", description: "", uid: "", url: "" };
		for (const line of body.split("\n")) {
			const idx = line.indexOf(":");
			if (idx < 0) continue;
			const [name, ...rest] = line.slice(0, idx).split(";");
			const params = rest.join(";");
			const value = line.slice(idx + 1);
			switch (name.toUpperCase()) {
				case "SUMMARY": ev.title = icsValue(value); break;
				case "DESCRIPTION": ev.description = icsValue(value).slice(0, 1000); break;
				case "UID": ev.uid = value.trim(); break;
				case "URL": ev.url = value.trim(); break;
				case "DTSTART": {
					const d = parseIcsDate(value, params);
					if (d) Object.assign(ev, d);
					break;
				}
				case "DTEND": {
					const d = parseIcsDate(value, params);
					if (d && d.time) ev.endTime = d.time;
					break;
				}
				default:
			}
		}
		if (ev.title && ev.date) events.push(ev);
	}
	return events;
}

function looksLikeIcs (text, contentType) {
	return /text\/calendar/i.test(contentType || "") || /^\s*BEGIN:VCALENDAR/.test(String(text).slice(0, 200));
}

module.exports = { parseGovisList, parseGovisDetail, parseIcs, parseDateText, looksLikeIcs, stripTags, decodeEntities };
