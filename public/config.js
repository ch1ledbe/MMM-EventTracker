/* MMM-EventTracker – web configuration */
(function () {
	const API = "/eventtracker/api";
	const LANGS = ["de", "en", "fr", "it"];
	const DISPLAY_KEYS = ["maxEvents", "maxDaysAhead", "showDate", "showTime", "showIcons", "showDescription", "highlightNext"];
	const ALERT_KEYS = ["alertEnabled", "alertDaysBefore", "alertTime", "alertUntil", "alertPopup", "alertSound", "alertRepeatMinutes"];
	const FETCH_KEYS = ["updateIntervalHours", "fetchDetails"];
	const ICON_PICKS = ["trash-can", "leaf", "newspaper", "box", "wine-bottle", "recycle", "gears", "couch", "tree", "triangle-exclamation", "battery-half", "shirt", "calendar-day", "truck"];

	const $ = (sel) => document.querySelector(sel);
	const Core = window.EventTrackerCore;
	let T = {};
	let lang = "en";
	let state = { events: [], types: [], sources: [], settings: {}, defaults: {}, dismissed: [], status: {} };
	const editing = { event: null, type: null, source: null };

	const store = {
		get (key) {
			try { return localStorage.getItem(key); } catch (e) { return null; }
		},
		set (key, value) {
			try { localStorage.setItem(key, value); } catch (e) { /* storage unavailable */ }
		}
	};
	let token = store.get("eventtracker-token") || "";

	function t (key, vars) {
		let text = T[key] !== undefined ? T[key] : key;
		for (const [k, v] of Object.entries(vars || {})) text = text.split(`{${k}}`).join(v);
		return text;
	}

	function errorText (code) {
		const key = `ERR_${String(code).toUpperCase()}`;
		return T[key] || code;
	}

	function toast (message, isError) {
		const el = $("#toast");
		el.textContent = message;
		el.classList.toggle("err", !!isError);
		el.classList.add("show");
		clearTimeout(toast.timer);
		toast.timer = setTimeout(() => el.classList.remove("show"), 2800);
	}

	function iconClass (icon) {
		const name = String(icon || "calendar-day").trim();
		if (/\s/.test(name)) return `${name} fa-fw`;
		return `fa-solid fa-fw fa-${name.replace(/^fa-/, "")}`;
	}

	function el (tag, className, text) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	}

	function iconEl (icon, color) {
		const span = el("span", "item-icon");
		const i = el("i", iconClass(icon));
		span.appendChild(i);
		if (color) span.style.setProperty("--c", color);
		return span;
	}

	function badge (text, kind) {
		return el("span", `badge ${kind || ""}`, text);
	}

	function actionButton (icon, label, onClick, extra) {
		const btn = el("button", `btn icon ${extra || ""}`);
		btn.type = "button";
		btn.title = label;
		btn.setAttribute("aria-label", label);
		btn.appendChild(el("i", `fa-solid ${icon}`));
		btn.addEventListener("click", onClick);
		return btn;
	}

	function fmtDate (date, withTime) {
		const options = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
		if (withTime) Object.assign(options, { hour: "2-digit", minute: "2-digit" });
		return new Intl.DateTimeFormat(lang, options).format(date);
	}

	function relative (start, now) {
		const days = Core.dayDiff(now, start);
		if (days < 0) return t("UI_PAST");
		if (days === 0) return t("TODAY");
		if (days === 1) return t("TOMORROW");
		return t("IN_DAYS", { n: days });
	}

	// ---------- i18n ----------

	async function setLanguage (code) {
		lang = LANGS.includes(code) ? code : "en";
		const res = await fetch(`../translations/${lang}.json`);
		T = await res.json();
		document.documentElement.lang = lang;
		document.title = t("UI_TITLE");
		document.querySelectorAll("[data-i18n]").forEach((node) => {
			node.textContent = t(node.dataset.i18n);
		});
		$("#lang-select").value = lang;
		renderAll();
	}

	function detectLanguage (mirrorLanguage) {
		const saved = store.get("eventtracker-lang");
		if (LANGS.includes(saved)) return saved;
		for (const l of navigator.languages || [navigator.language]) {
			const short = String(l).slice(0, 2).toLowerCase();
			if (LANGS.includes(short)) return short;
		}
		return LANGS.includes(mirrorLanguage) ? mirrorLanguage : "en";
	}

	// ---------- API ----------

	function askToken () {
		return new Promise((resolve) => {
			const form = $("#token-form");
			form.elements.token.value = "";
			form.onsubmit = () => {
				token = form.elements.token.value.trim();
				store.set("eventtracker-token", token);
				resolve();
			};
			$("#token-dialog").showModal();
		});
	}

	async function api (method, path, body) {
		const headers = { "Content-Type": "application/json" };
		if (token) headers["X-EventTracker-Token"] = token;
		const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
		if (res.status === 401) {
			await askToken();
			return api(method, path, body);
		}
		if (!res.ok) {
			const err = await res.json().catch(() => ({}));
			throw new Error(errorText(err.error || `HTTP ${res.status}`));
		}
		return res.status === 204 ? null : res.json();
	}

	async function reload () {
		state = await api("GET", "/state");
		renderAll();
	}

	function settings () {
		return Object.assign({}, Core.DEFAULT_SETTINGS, state.defaults, state.settings);
	}

	function renderAll () {
		if (!T.UI_TITLE) return;
		renderAlertStatus();
		renderEvents();
		renderTypes();
		renderSources();
		renderSettings();
	}

	// ---------- alert status ----------

	function renderAlertStatus () {
		const now = new Date();
		const s = settings();
		const alert = Core.nextAlert(state.events, state.types, now, s, state.dismissed);
		const card = $("#alert-status");
		card.classList.remove("active", "off");
		$("#dismiss-btn").hidden = true;
		const names = (a) => a.items.map((item) => Core.displayTitle(item.ev, item.type)).join(", ");

		if (!s.alertEnabled) {
			card.classList.add("off");
			$("#alert-head").textContent = t("UI_ALERT_DISABLED");
			$("#alert-sub").textContent = "";
		} else if (!alert) {
			$("#alert-head").textContent = t("UI_ALERT_NONE");
			$("#alert-sub").textContent = "";
		} else if (alert.active) {
			card.classList.add("active");
			$("#alert-head").textContent = t("UI_ALERT_ACTIVE", { events: names(alert) });
			$("#alert-sub").textContent = t("UI_ALERT_UNTIL", { date: fmtDate(alert.until, true) });
			$("#dismiss-btn").hidden = false;
		} else if (alert.dismissed) {
			$("#alert-head").textContent = t("UI_ALERT_DISMISSED", { events: names(alert) });
			$("#alert-sub").textContent = fmtDate(alert.items[0].start, !alert.items[0].allDay);
		} else {
			$("#alert-head").textContent = t("UI_ALERT_NEXT", { events: names(alert) });
			$("#alert-sub").textContent = t("UI_ALERT_FROM", { date: fmtDate(alert.from, true) });
		}
	}

	async function dismissAlert () {
		const alert = Core.nextAlert(state.events, state.types, new Date(), settings(), state.dismissed);
		if (!alert) return;
		try {
			await api("POST", "/alert/dismiss", { key: alert.key });
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
	}

	// ---------- events ----------

	function renderEvents () {
		const now = new Date();
		const today = Core.todayIso(now);
		const typeById = new Map(state.types.map((tp) => [tp.id, tp]));
		const items = state.events
			.map((ev) => ({ ev, type: Core.typeOf(ev, state.types), span: Core.span(ev) }))
			.filter((item) => item.span && (item.span.end > now || item.ev.source === "manual"))
			.sort((a, b) => a.span.start - b.span.start);
		const alert = Core.nextAlert(state.events, state.types, now, settings(), state.dismissed);
		const alertIds = new Set(alert ? alert.items.map((item) => item.ev.id) : []);

		$("#event-list").replaceChildren(...items.map(({ ev, type, span }) => {
			const li = el("li", "item");
			if (!Core.isVisible(ev, type) || span.end <= now) li.classList.add("inactive");
			const body = el("div", "item-body");
			const title = el("div", "item-title", Core.displayTitle(ev, type));
			if (ev.label || (type && type.label)) title.appendChild(el("span", "item-orig", ev.title));
			title.appendChild(badge(ev.source === "manual" ? t("UI_MANUAL") : t("UI_WEB"), ev.source === "manual" ? "manual" : "web"));
			if (ev.hidden) title.appendChild(badge(t("UI_HIDDEN")));
			if (alertIds.has(ev.id)) title.appendChild(badge(t("UI_NEXT_ALERT"), "alert"));
			if (!Core.wantsAlert(ev, type)) title.appendChild(badge(t("UI_NO_ALERT")));
			const meta = el("div", "item-meta");
			const parts = [fmtDate(span.start, false)];
			if (ev.time) parts.push(ev.endTime ? `${ev.time}–${ev.endTime}` : ev.time);
			else parts.push(t("UI_ALL_DAY"));
			const tp = ev.typeId ? typeById.get(ev.typeId) : type;
			if (tp) parts.push(tp.name);
			meta.textContent = parts.join(" · ");
			body.append(title, meta);
			if (ev.description) body.appendChild(el("div", "item-desc", ev.description));

			const when = el("div", "item-when", ev.date < today ? t("UI_PAST") : relative(span.start, now));
			const actions = el("div", "item-actions");
			if (ev.url) {
				const link = el("a", "btn icon");
				link.href = ev.url;
				link.target = "_blank";
				link.rel = "noopener";
				link.title = t("UI_OPEN_SOURCE");
				link.appendChild(el("i", "fa-solid fa-arrow-up-right-from-square"));
				actions.appendChild(link);
			}
			actions.appendChild(actionButton(ev.hidden ? "fa-eye" : "fa-eye-slash", ev.hidden ? t("UI_SHOW") : t("UI_HIDE"), () => toggleHidden(ev)));
			actions.appendChild(actionButton("fa-pen", t("UI_EDIT"), () => openEventEditor(ev)));
			if (ev.source === "manual") actions.appendChild(actionButton("fa-trash", t("UI_DELETE"), () => removeEvent(ev), "danger"));

			li.append(iconEl(type && type.icon, type && type.color), body, when, actions);
			return li;
		}));
		$("#events-empty").hidden = items.length > 0;
	}

	function overridesOf (ev) {
		return { hidden: !!ev.hidden, alert: ev.alert === true || ev.alert === false ? ev.alert : null, label: ev.label || "", typeId: ev.typeId || "" };
	}

	async function toggleHidden (ev) {
		const data = ev.source === "manual" ? Object.assign({}, ev, { hidden: !ev.hidden }) : Object.assign(overridesOf(ev), { hidden: !ev.hidden });
		try {
			await api("PUT", `/events/${encodeURIComponent(ev.id)}`, data);
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
	}

	function fillTypeSelect (select) {
		const auto = el("option", "", t("UI_TYPE_AUTO"));
		auto.value = "";
		select.replaceChildren(auto, ...state.types.map((tp) => {
			const option = el("option", "", tp.name);
			option.value = tp.id;
			return option;
		}));
	}

	function openEventEditor (ev) {
		const form = $("#event-form");
		const isWeb = ev && ev.source !== "manual";
		editing.event = ev;
		$("#event-dialog-title").textContent = ev ? t("UI_EDIT") : t("UI_ADD_EVENT");
		$("#event-web-hint").hidden = !isWeb;
		fillTypeSelect(form.elements.typeId);
		const f = form.elements;
		f.title.value = ev ? ev.title : "";
		f.date.value = ev ? ev.date : Core.todayIso();
		f.time.value = ev ? ev.time || "" : "";
		f.endTime.value = ev ? ev.endTime || "" : "";
		f.description.value = ev ? ev.description || "" : "";
		f.label.value = ev ? ev.label || "" : "";
		f.typeId.value = ev ? ev.typeId || "" : "";
		f.alert.value = ev && (ev.alert === true || ev.alert === false) ? String(ev.alert) : "";
		f.hidden.checked = ev ? !!ev.hidden : false;
		for (const name of ["title", "date", "time", "endTime", "description"]) f[name].disabled = isWeb;
		$("#event-error").hidden = true;
		$("#event-dialog").showModal();
		(isWeb ? f.label : f.title).focus();
	}

	async function saveEvent (e) {
		e.preventDefault();
		const f = e.target.elements;
		const ev = editing.event;
		const data = {
			label: f.label.value.trim(),
			typeId: f.typeId.value,
			alert: f.alert.value === "" ? null : f.alert.value === "true",
			hidden: f.hidden.checked
		};
		if (!ev || ev.source === "manual") {
			Object.assign(data, {
				title: f.title.value.trim(),
				date: f.date.value,
				time: f.time.value,
				endTime: f.endTime.value,
				description: f.description.value.trim()
			});
			if (!data.title || !Core.isValidDate(data.date)) return showError("#event-error", t("UI_REQUIRED"));
		}
		try {
			if (ev) await api("PUT", `/events/${encodeURIComponent(ev.id)}`, data);
			else await api("POST", "/events", data);
			$("#event-dialog").close();
			toast(t("UI_SAVED"));
			await reload();
		} catch (err) {
			showError("#event-error", t("UI_ERROR", { msg: err.message }));
		}
	}

	async function removeEvent (ev) {
		if (!confirm(t("UI_CONFIRM_DELETE", { title: ev.title }))) return;
		try {
			await api("DELETE", `/events/${encodeURIComponent(ev.id)}`);
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
	}

	async function refreshNow () {
		const btn = $("#refresh-btn");
		btn.disabled = true;
		btn.querySelector("i").classList.add("fa-spin");
		try {
			const result = await api("POST", "/refresh");
			await reload();
			const failed = Object.values(result.status || {}).filter((s) => !s.ok);
			if (failed.length) toast(t("UI_REFRESH_FAILED", { msg: failed.map((s) => errorText(s.error)).join(", ") }), true);
			else toast(t("UI_REFRESHED"));
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		} finally {
			btn.disabled = false;
			btn.querySelector("i").classList.remove("fa-spin");
		}
	}

	// ---------- types ----------

	function renderTypes () {
		const counts = new Map();
		const now = new Date();
		for (const ev of state.events) {
			const span = Core.span(ev);
			if (!span || span.end <= now) continue;
			const type = Core.typeOf(ev, state.types);
			if (type) counts.set(type.id, (counts.get(type.id) || 0) + 1);
		}
		$("#type-list").replaceChildren(...state.types.map((tp, index) => {
			const li = el("li", "item");
			if (tp.enabled === false) li.classList.add("inactive");
			const body = el("div", "item-body");
			const title = el("div", "item-title", tp.name);
			if (tp.label) title.appendChild(el("span", "item-orig", `→ ${tp.label}`));
			if (tp.enabled === false) title.appendChild(badge(t("UI_HIDDEN")));
			if (tp.alert === false) title.appendChild(badge(t("UI_NO_ALERT")));
			const meta = el("div", "item-meta", tp.match ? `${t("UI_FIELD_MATCH")}: ${tp.match}` : t("UI_NO_KEYWORDS"));
			body.append(title, meta);
			const when = el("div", "item-when", t("UI_UPCOMING_COUNT", { n: counts.get(tp.id) || 0 }));
			const actions = el("div", "item-actions");
			actions.append(
				actionButton("fa-arrow-up", t("UI_MOVE_UP"), () => moveType(index, -1), index === 0 ? "hidden-btn" : ""),
				actionButton("fa-pen", t("UI_EDIT"), () => openTypeEditor(tp)),
				actionButton("fa-trash", t("UI_DELETE"), () => removeType(tp), "danger")
			);
			li.append(iconEl(tp.icon, tp.color), body, when, actions);
			return li;
		}));
		$("#types-empty").hidden = state.types.length > 0;
	}

	function openTypeEditor (tp) {
		const f = $("#type-form").elements;
		editing.type = tp;
		$("#type-dialog-title").textContent = tp ? t("UI_EDIT") : t("UI_ADD_TYPE");
		f.name.value = tp ? tp.name : "";
		f.match.value = tp ? tp.match || "" : "";
		f.label.value = tp ? tp.label || "" : "";
		f.icon.value = tp ? tp.icon || "" : "";
		f.color.value = tp && tp.color ? tp.color : "#ffffff";
		f.alert.checked = tp ? tp.alert !== false : true;
		f.enabled.checked = tp ? tp.enabled !== false : true;
		$("#type-error").hidden = true;
		updateIconPreview();
		$("#type-dialog").showModal();
		f.name.focus();
	}

	function typeData (f) {
		return {
			name: f.name.value.trim(),
			match: f.match.value.trim(),
			label: f.label.value.trim(),
			icon: f.icon.value.trim(),
			color: f.color.value,
			alert: f.alert.checked,
			enabled: f.enabled.checked
		};
	}

	async function saveType (e) {
		e.preventDefault();
		const data = typeData(e.target.elements);
		if (!data.name) return showError("#type-error", t("UI_REQUIRED_NAME"));
		try {
			if (editing.type) await api("PUT", `/types/${encodeURIComponent(editing.type.id)}`, data);
			else await api("POST", "/types", data);
			$("#type-dialog").close();
			toast(t("UI_SAVED"));
			await reload();
		} catch (err) {
			showError("#type-error", t("UI_ERROR", { msg: err.message }));
		}
	}

	async function moveType (index, delta) {
		// Order matters: the first type with a matching keyword wins.
		try {
			await api("POST", `/types/${encodeURIComponent(state.types[index].id)}/move`, { delta });
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
	}

	async function removeType (tp) {
		if (!confirm(t("UI_CONFIRM_DELETE", { title: tp.name }))) return;
		try {
			await api("DELETE", `/types/${encodeURIComponent(tp.id)}`);
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
	}

	function updateIconPreview () {
		$("#icon-preview").className = iconClass($("#type-form").elements.icon.value);
	}

	// ---------- sources ----------

	function renderSources () {
		$("#source-list").replaceChildren(...state.sources.map((src) => {
			const li = el("li", "item");
			if (src.enabled === false) li.classList.add("inactive");
			const status = state.status[src.id];
			const body = el("div", "item-body");
			const title = el("div", "item-title", src.name);
			if (src.enabled === false) title.appendChild(badge(t("UI_INACTIVE")));
			const meta = el("div", "item-meta url", src.url);
			const info = el("div", "item-desc");
			if (!status) info.textContent = t("UI_NOT_FETCHED");
			else if (status.ok) info.textContent = t("UI_FETCH_OK", { date: fmtDate(new Date(status.time), true), n: status.count });
			else {
				info.textContent = t("UI_FETCH_ERROR", { date: fmtDate(new Date(status.time), true), msg: errorText(status.error) });
				info.classList.add("error-text");
			}
			body.append(title, meta, info);
			const statusIcon = el("span", "item-icon");
			statusIcon.appendChild(el("i", `fa-solid fa-fw ${!status ? "fa-clock" : status.ok ? "fa-circle-check" : "fa-circle-exclamation"}`));
			statusIcon.style.setProperty("--c", !status ? "#9aa0a6" : status.ok ? "#34a853" : "#ea4335");
			const actions = el("div", "item-actions");
			const link = el("a", "btn icon");
			link.href = src.url;
			link.target = "_blank";
			link.rel = "noopener";
			link.title = t("UI_OPEN_SOURCE");
			link.appendChild(el("i", "fa-solid fa-arrow-up-right-from-square"));
			actions.append(
				link,
				actionButton("fa-pen", t("UI_EDIT"), () => openSourceEditor(src)),
				actionButton("fa-trash", t("UI_DELETE"), () => removeSource(src), "danger")
			);
			li.append(statusIcon, body, el("div", "item-when"), actions);
			return li;
		}));
		$("#sources-empty").hidden = state.sources.length > 0;
	}

	function openSourceEditor (src) {
		const f = $("#source-form").elements;
		editing.source = src;
		$("#source-dialog-title").textContent = src ? t("UI_EDIT") : t("UI_ADD_SOURCE");
		f.name.value = src ? src.name : "";
		f.url.value = src ? src.url : "";
		f.enabled.checked = src ? src.enabled !== false : true;
		$("#source-error").hidden = true;
		$("#source-dialog").showModal();
		f.url.focus();
	}

	async function saveSource (e) {
		e.preventDefault();
		const f = e.target.elements;
		const data = { name: f.name.value.trim(), url: f.url.value.trim(), enabled: f.enabled.checked };
		try {
			if (editing.source) await api("PUT", `/sources/${encodeURIComponent(editing.source.id)}`, data);
			else await api("POST", "/sources", data);
			$("#source-dialog").close();
			toast(t("UI_SAVED"));
			await reload();
			if (data.enabled) refreshNow();
		} catch (err) {
			showError("#source-error", t("UI_ERROR", { msg: err.message }));
		}
	}

	async function removeSource (src) {
		if (!confirm(t("UI_CONFIRM_DELETE_SOURCE", { title: src.name }))) return;
		try {
			await api("DELETE", `/sources/${encodeURIComponent(src.id)}`);
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
	}

	// ---------- settings ----------

	function renderSettings () {
		const s = settings();
		for (const form of [$("#display-form"), $("#alert-form"), $("#fetch-form")]) {
			for (const [key, value] of Object.entries(s)) {
				const input = form.elements[key];
				if (!input) continue;
				if (input.type === "checkbox") input.checked = !!value;
				else input.value = value;
			}
		}
	}

	function settingsSaver (keys) {
		return async (e) => {
			e.preventDefault();
			const form = e.target;
			const data = {};
			for (const key of keys) {
				const input = form.elements[key];
				data[key] = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) : input.value;
			}
			try {
				state.settings = await api("PUT", "/settings", data);
				toast(t("UI_SAVED"));
				renderAll();
			} catch (err) {
				toast(t("UI_ERROR", { msg: err.message }), true);
			}
		};
	}

	function showError (selector, message) {
		const node = $(selector);
		node.textContent = message;
		node.hidden = false;
	}

	// ---------- tabs ----------

	function showTab (name) {
		document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === name));
		document.querySelectorAll(".panel").forEach((panel) => {
			panel.hidden = panel.dataset.panel !== name;
		});
		store.set("eventtracker-tab", name);
	}

	// ---------- init ----------

	async function init () {
		document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => showTab(tab.dataset.tab)));
		document.querySelectorAll("dialog [data-close]").forEach((btn) => btn.addEventListener("click", () => btn.closest("dialog").close()));
		$("#add-event-btn").addEventListener("click", () => openEventEditor(null));
		$("#add-type-btn").addEventListener("click", () => openTypeEditor(null));
		$("#add-source-btn").addEventListener("click", () => openSourceEditor(null));
		$("#refresh-btn").addEventListener("click", refreshNow);
		$("#dismiss-btn").addEventListener("click", dismissAlert);
		$("#event-form").addEventListener("submit", saveEvent);
		$("#type-form").addEventListener("submit", saveType);
		$("#source-form").addEventListener("submit", saveSource);
		$("#type-form").elements.icon.addEventListener("input", updateIconPreview);
		$("#display-form").addEventListener("submit", settingsSaver(DISPLAY_KEYS));
		$("#alert-form").addEventListener("submit", settingsSaver(ALERT_KEYS));
		$("#fetch-form").addEventListener("submit", settingsSaver(FETCH_KEYS));
		$("#test-alert-btn").addEventListener("click", async () => {
			try {
				await api("POST", "/alert/test");
				toast(t("UI_TEST_SENT"));
			} catch (err) {
				toast(t("UI_ERROR", { msg: err.message }), true);
			}
		});
		$("#reset-alert-btn").addEventListener("click", async () => {
			try {
				await api("POST", "/alert/reset");
				await reload();
				toast(t("UI_SAVED"));
			} catch (err) {
				toast(t("UI_ERROR", { msg: err.message }), true);
			}
		});
		$("#lang-select").addEventListener("change", (e) => {
			store.set("eventtracker-lang", e.target.value);
			setLanguage(e.target.value);
		});
		$("#icon-picks").replaceChildren(...ICON_PICKS.map((name) => {
			const btn = el("button");
			btn.type = "button";
			btn.title = name;
			btn.appendChild(el("i", iconClass(name)));
			btn.addEventListener("click", () => {
				$("#type-form").elements.icon.value = name;
				updateIconPreview();
			});
			return btn;
		}));
		// a tab can be opened directly: /eventtracker#alert
		const isTab = (name) => /^[a-z]+$/.test(name || "") && !!document.querySelector(`.tab[data-tab="${name}"]`);
		const hashTab = location.hash.slice(1);
		const savedTab = store.get("eventtracker-tab");
		showTab(isTab(hashTab) ? hashTab : isTab(savedTab) ? savedTab : "events");

		let meta = { ready: false, language: "en" };
		try {
			meta = await fetch(`${API}/meta`).then((r) => r.json());
		} catch (e) { /* handled below */ }
		await setLanguage(detectLanguage(meta.language));

		if (!meta.ready) {
			const banner = $("#banner");
			banner.textContent = t("UI_NOT_READY");
			banner.hidden = false;
			$("#alert-status").hidden = true;
			return;
		}
		try {
			await reload();
		} catch (err) {
			toast(t("UI_ERROR", { msg: err.message }), true);
		}
		// pick up fetches and acknowledgements done elsewhere
		setInterval(() => {
			if (!document.querySelector("dialog[open]")) reload().catch(() => {});
		}, 60000);
	}

	init();
})();
