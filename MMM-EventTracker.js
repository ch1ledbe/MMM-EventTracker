/* MagicMirror²
 * Module: MMM-EventTracker
 * Shows upcoming events (e.g. waste collection dates scraped from a municipality website)
 * and raises an alert before the next event. Configured through a web interface (/eventtracker).
 */
Module.register("MMM-EventTracker", {
	defaults: {
		maxEvents: 6, // 0 = unlimited
		maxDaysAhead: 0, // 0 = unlimited
		showDate: true,
		showTime: true,
		showIcons: true,
		showDescription: false,
		highlightNext: true,
		alertEnabled: true,
		alertDaysBefore: 1, // alert starts … days before the event
		alertTime: "18:00", // … at this time
		alertUntil: "start", // "start" | "end" of the event
		alertPopup: true, // show a popup through MagicMirror's alert module
		alertSound: false,
		alertRepeatMinutes: 0, // repeat popup/sound every … minutes while the alert is active (0 = once)
		alertPopupSeconds: 20,
		updateIntervalHours: 6,
		fetchDetails: true, // read times and descriptions from the event detail pages
		defaultIcon: "calendar-day",
		apiToken: "", // optional: protects the web configuration
		sources: [], // optional: initial sources, used only if no saved data exists yet
		types: [], // optional: initial event types
		events: [] // optional: initial manual events
	},

	// Options that can be overridden from the web configuration.
	settingKeys: ["maxEvents", "maxDaysAhead", "showDate", "showTime", "showIcons", "showDescription", "highlightNext", "alertEnabled", "alertDaysBefore", "alertTime", "alertUntil", "alertPopup", "alertSound", "alertRepeatMinutes", "updateIntervalHours", "fetchDetails"],

	getScripts () {
		return [this.file("core.js")];
	},

	getStyles () {
		return ["font-awesome.css", this.file("MMM-EventTracker.css")];
	},

	getTranslations () {
		return {
			en: "translations/en.json",
			de: "translations/de.json",
			fr: "translations/fr.json",
			it: "translations/it.json"
		};
	},

	start () {
		this.events = [];
		this.types = [];
		this.settings = {};
		this.dismissed = [];
		this.loaded = false;
		this.alertKey = null;
		this.alertNotified = 0;
		this.sendSocketNotification("EVENTTRACKER_INIT", {
			apiToken: this.config.apiToken,
			sources: this.config.sources,
			types: this.config.types,
			events: this.config.events,
			language: config.language,
			defaults: Object.fromEntries(this.settingKeys.map((key) => [key, this.config[key]]))
		});
		this.scheduleTick();
	},

	socketNotificationReceived (notification, payload) {
		if (notification === "EVENTTRACKER_DATA") {
			this.events = payload.events || [];
			this.types = payload.types || [];
			this.settings = payload.settings || {};
			this.dismissed = payload.dismissed || [];
			this.loaded = true;
			this.checkAlert(true);
			this.updateDom(this.config.animationSpeed || 300);
		} else if (notification === "EVENTTRACKER_TEST_ALERT") {
			this.testAlert();
		}
	},

	notificationReceived (notification) {
		// Other modules (buttons, touch, voice) can acknowledge the current alert.
		if (notification === "EVENTTRACKER_DISMISS") this.dismissAlert();
	},

	options () {
		const opts = Object.assign({}, this.config);
		for (const key of this.settingKeys) {
			if (this.settings[key] !== undefined) opts[key] = this.settings[key];
		}
		return opts;
	},

	scheduleTick () {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.checkAlert(false);
			this.updateDom();
			this.scheduleTick();
		}, 60000 - Date.now() % 60000 + 50);
	},

	// ---------- alert ----------

	currentAlert () {
		return EventTrackerCore.nextAlert(this.events, this.types, new Date(), this.options(), this.dismissed);
	},

	checkAlert (dataChanged) {
		if (!this.loaded) return;
		const opts = this.options();
		const alert = this.currentAlert();
		const active = alert && alert.active ? alert : null;

		if (!active) {
			if (this.alertKey) {
				this.sendNotification("EVENTTRACKER_ALERT_END", { key: this.alertKey });
				this.hidePopup();
			}
			this.alertKey = null;
			return;
		}

		const isNew = active.key !== this.alertKey;
		const repeatDue = opts.alertRepeatMinutes > 0 && Date.now() - this.alertNotified >= opts.alertRepeatMinutes * 60000 - 1000;
		if (!isNew && !repeatDue) return;
		if (!isNew && dataChanged) return; // data refresh is not a reason to notify again
		this.alertKey = active.key;
		this.alertNotified = Date.now();
		this.notify(active, opts);
	},

	alertPayload (alert) {
		return {
			key: alert.key,
			date: alert.date,
			title: this.alertTitle(alert),
			message: this.alertMessage(alert),
			events: alert.items.map((item) => ({
				title: EventTrackerCore.displayTitle(item.ev, item.type),
				date: item.ev.date,
				time: item.ev.time || "",
				type: item.type ? item.type.name : ""
			}))
		};
	},

	notify (alert, opts) {
		const payload = this.alertPayload(alert);
		this.sendNotification("EVENTTRACKER_ALERT", payload);
		if (opts.alertPopup) {
			const first = alert.items[0];
			this.sendNotification("SHOW_ALERT", {
				type: "notification",
				title: payload.title,
				message: payload.message,
				imageFA: this.faName(first.type && first.type.icon || opts.defaultIcon),
				timer: Math.max(3, Number(opts.alertPopupSeconds) || 20) * 1000
			});
		}
		if (opts.alertSound) this.playSound();
	},

	hidePopup () {
		if (this.options().alertPopup) this.sendNotification("HIDE_ALERT");
	},

	testAlert () {
		const now = new Date();
		const opts = this.options();
		const next = EventTrackerCore.upcoming(this.events, this.types, now, Object.assign({}, opts, { maxEvents: 1 }))[0];
		const ev = next ? next.ev : { id: "test", title: this.translate("TEST_EVENT"), date: EventTrackerCore.todayIso(now) };
		const item = next || Object.assign({ ev, type: null, running: false, allDay: true }, EventTrackerCore.span(ev));
		this.notify({ key: "test", date: ev.date, items: [item] }, Object.assign({}, opts, { alertPopup: true }));
		this.testUntil = Date.now() + 15000;
		this.testItem = item;
		this.updateDom();
		setTimeout(() => this.updateDom(), 15100);
	},

	dismissAlert () {
		const alert = this.currentAlert();
		if (!alert || !alert.active) return;
		this.dismissed = this.dismissed.concat(alert.key);
		this.sendSocketNotification("EVENTTRACKER_DISMISS", { key: alert.key });
		this.checkAlert(false);
		this.updateDom(this.config.animationSpeed || 300);
	},

	playSound () {
		try {
			const Ctx = window.AudioContext || window.webkitAudioContext;
			if (!Ctx) return;
			this.audio = this.audio || new Ctx();
			const ctx = this.audio;
			if (ctx.state === "suspended") ctx.resume();
			[0, 0.35, 0.7].forEach((offset, i) => {
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				osc.type = "sine";
				osc.frequency.value = i === 2 ? 1046 : 784;
				const t0 = ctx.currentTime + offset;
				gain.gain.setValueAtTime(0.0001, t0);
				gain.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02);
				gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
				osc.connect(gain).connect(ctx.destination);
				osc.start(t0);
				osc.stop(t0 + 0.32);
			});
		} catch (e) {
			Log.warn(`[MMM-EventTracker] sound: ${e.message}`);
		}
	},

	alertTitle (alert) {
		const days = EventTrackerCore.dayDiff(new Date(), alert.items[0].start);
		if (days <= 0) return this.translate("ALERT_TITLE_TODAY");
		if (days === 1) return this.translate("ALERT_TITLE_TOMORROW");
		return this.translate("ALERT_TITLE_DAYS", { n: days });
	},

	alertMessage (alert) {
		return alert.items.map((item) => {
			const title = EventTrackerCore.displayTitle(item.ev, item.type);
			return item.ev.time ? `${title} (${this.translate("AT_TIME", { time: item.ev.time })})` : title;
		}).join(", ");
	},

	// ---------- rendering ----------

	getDom () {
		const wrapper = document.createElement("div");
		wrapper.className = "eventtracker";

		if (!this.loaded) {
			wrapper.className += " dimmed light small";
			wrapper.textContent = this.translate("LOADING");
			return wrapper;
		}

		const opts = this.options();
		const now = new Date();

		let alert = this.currentAlert();
		if (this.testUntil > Date.now()) alert = { key: "test", active: true, items: [this.testItem] };
		if (alert && alert.active) wrapper.appendChild(this.createAlert(alert, opts));

		const list = EventTrackerCore.upcoming(this.events, this.types, now, opts);
		if (list.length === 0) {
			const empty = document.createElement("div");
			empty.className = "dimmed light small";
			empty.textContent = this.translate("NO_EVENTS");
			wrapper.appendChild(empty);
			return wrapper;
		}

		const alertIds = alert && alert.active ? new Set(alert.items.map((item) => item.ev.id)) : new Set();
		const table = document.createElement("table");
		table.className = "small";
		list.forEach((item, index) => table.appendChild(this.createRow(item, now, opts, index === 0, alertIds.has(item.ev.id))));
		wrapper.appendChild(table);
		return wrapper;
	},

	createAlert (alert, opts) {
		const box = document.createElement("div");
		box.className = "et-alert";
		const first = alert.items[0];
		if (first.type && first.type.color) box.style.setProperty("--et-color", first.type.color);

		const icon = document.createElement("i");
		icon.className = `${this.iconClass(first.type && first.type.icon || opts.defaultIcon)} et-alert-icon`;
		const text = document.createElement("div");
		text.className = "et-alert-text";
		const title = document.createElement("div");
		title.className = "et-alert-title xsmall";
		title.textContent = this.alertTitle(alert);
		const message = document.createElement("div");
		message.className = "et-alert-message bright";
		message.textContent = this.alertMessage(alert);
		text.append(title, message);
		box.append(icon, text);

		// touch screens: tap the alert to acknowledge it
		box.addEventListener("click", () => this.dismissAlert());
		return box;
	},

	createRow (item, now, opts, isFirst, inAlert) {
		const { ev, type } = item;
		const row = document.createElement("tr");
		row.className = "et-row";
		if (isFirst && opts.highlightNext) row.classList.add("et-next");
		if (inAlert) row.classList.add("et-alerting");
		if (item.running) row.classList.add("et-running");
		if (type && type.color) row.style.setProperty("--et-color", type.color);

		if (opts.showIcons) {
			const iconCell = document.createElement("td");
			iconCell.className = "et-icon";
			const icon = document.createElement("i");
			icon.className = this.iconClass(type && type.icon || opts.defaultIcon);
			iconCell.appendChild(icon);
			row.appendChild(iconCell);
		}

		const main = document.createElement("td");
		main.className = "et-main";
		const title = document.createElement("div");
		title.className = "et-title bright";
		title.textContent = EventTrackerCore.displayTitle(ev, type);
		main.appendChild(title);
		if (opts.showDate) {
			const date = document.createElement("div");
			date.className = "et-date xsmall dimmed";
			date.textContent = this.formatDate(item, now, opts);
			main.appendChild(date);
		}
		if (opts.showDescription && ev.description) {
			const desc = document.createElement("div");
			desc.className = "et-desc xsmall dimmed";
			desc.textContent = ev.description.split("\n")[0];
			main.appendChild(desc);
		}
		row.appendChild(main);

		const when = document.createElement("td");
		when.className = "et-when";
		when.textContent = this.relative(item, now);
		if (EventTrackerCore.dayDiff(now, item.start) <= 1) when.classList.add("bright");
		row.appendChild(when);
		return row;
	},

	iconClass (icon) {
		// Accepts "leaf", "fa-leaf" or a full class list like "fa-solid fa-leaf".
		const name = String(icon).trim();
		if (/\s/.test(name)) return `${name} fa-fw`;
		return `fa fa-fw fa-${name.replace(/^fa-/, "")}`;
	},

	faName (icon) {
		const parts = String(icon).trim().split(/\s+/);
		return parts[parts.length - 1].replace(/^fa-/, "");
	},

	formatDate (item, now, opts) {
		const options = { weekday: "short", day: "numeric", month: "short" };
		if (item.start.getFullYear() !== now.getFullYear()) options.year = "numeric";
		let text;
		try {
			text = new Intl.DateTimeFormat(config.language, options).format(item.start);
		} catch (e) {
			text = item.start.toLocaleDateString();
		}
		if (opts.showTime && item.ev.time) {
			text += ` · ${item.ev.time}`;
			if (item.ev.endTime) text += `–${item.ev.endTime}`;
		}
		return text;
	},

	relative (item, now) {
		if (item.running && !item.allDay) return this.translate("NOW");
		const days = EventTrackerCore.dayDiff(now, item.start);
		if (days === 0) return this.translate("TODAY");
		if (days === 1) return this.translate("TOMORROW");
		return this.translate("IN_DAYS", { n: days });
	}
});
