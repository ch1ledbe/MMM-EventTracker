/* Standalone preview server – runs the module without a full MagicMirror installation.
 *   node dev/server.js [port] [language]
 * Mirror preview:     http://localhost:8091/
 * Web configuration:  http://localhost:8091/eventtracker
 * Data is stored in dev/data/ so a real installation is not touched.
 * Set EVENTTRACKER_OFFLINE=1 to serve the test fixtures instead of fetching the real website.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const Module = require("module");

const PORT = Number(process.argv[2]) || 8091;
const LANGUAGE = process.argv[3] || "de";
const ROOT = path.resolve(__dirname, "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
const NAME = "MMM-EventTracker";

// Provide MagicMirror's "node_helper" and "logger" modules.
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
	if (request === "node_helper") return path.join(__dirname, "stubs", "node_helper.js");
	if (request === "logger") return path.join(__dirname, "stubs", "logger.js");
	return resolve.call(this, request, ...args);
};

if (process.env.EVENTTRACKER_OFFLINE) {
	const fixtures = path.join(ROOT, "test", "fixtures");
	global.fetch = async (url) => {
		const file = /eventdate/.test(url) ? "govis-detail.html" : "govis-list.html";
		const text = fs.readFileSync(path.join(fixtures, file), "utf8");
		return { ok: true, status: 200, headers: { get: () => "text/html" }, text: async () => text };
	};
}

const routes = [];
const app = {
	get: (p, fn) => routes.push({ method: "GET", path: p, exact: true, fn }),
	use: (p, fn) => routes.push({ path: p, exact: false, fn })
};

const helper = require("../node_helper.js");
helper.setName(NAME);
helper.setPath(path.join(__dirname)); // data/ ends up in dev/data
helper.setExpressApp(app);

// The preview page polls this endpoint instead of using socket.io.
const queue = [];
let seq = 0;
helper.sendSocketNotification = (notification, payload) => {
	queue.push({ seq: ++seq, notification, payload });
	if (queue.length > 20) queue.shift();
};
helper.start();

function serveStatic (res, file) {
	if (!file.startsWith(ROOT)) {
		res.writeHead(403);
		return res.end();
	}
	fs.readFile(file, (err, data) => {
		if (err) {
			res.writeHead(404);
			return res.end("not found");
		}
		res.writeHead(200, { "Content-Type": `${MIME[path.extname(file)] || "application/octet-stream"}; charset=utf-8` });
		res.end(data);
	});
}

http.createServer((req, res) => {
	const url = new URL(req.url, "http://localhost");
	const pathname = decodeURIComponent(url.pathname);

	for (const route of routes) {
		if (route.method && route.method !== req.method) continue;
		const match = route.exact ? pathname === route.path : pathname === route.path || pathname.startsWith(`${route.path}/`);
		if (!match) continue;
		if (!route.exact) req.url = req.url.slice(route.path.length) || "/";
		return route.fn(req, res);
	}

	if (pathname === "/dev/socket" && req.method === "POST") {
		let raw = "";
		req.on("data", (c) => (raw += c));
		req.on("end", () => {
			const { notification, payload } = JSON.parse(raw || "{}");
			helper.socketNotificationReceived(notification, payload);
			res.writeHead(204);
			res.end();
		});
		return;
	}
	if (pathname === "/dev/socket") {
		const since = Number(url.searchParams.get("since")) || 0;
		res.writeHead(200, { "Content-Type": "application/json" });
		return res.end(JSON.stringify(queue.filter((m) => m.seq > since)));
	}
	if (pathname === "/") return serveStatic(res, path.join(__dirname, "index.html"));
	if (pathname === "/dev/config.js") {
		res.writeHead(200, { "Content-Type": "text/javascript" });
		return res.end(`var config = { language: ${JSON.stringify(LANGUAGE)} };`);
	}
	if (pathname.startsWith(`/modules/${NAME}/`)) {
		return serveStatic(res, path.join(ROOT, pathname.slice(`/modules/${NAME}/`.length)));
	}
	if (pathname.startsWith("/dev/")) return serveStatic(res, path.join(__dirname, pathname.slice(5)));
	res.writeHead(404);
	res.end("not found");
}).listen(PORT, () => {
	console.log(`${NAME} preview: http://localhost:${PORT}/  –  configuration: http://localhost:${PORT}/eventtracker`);
});
