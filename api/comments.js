const crypto = require("node:crypto");

const sessionCookie = "glushak_session";
const inappropriateTerms = [
	"kurw", "chuj", "huj", "jeb", "pierd", "spierdal", "wypierdal", "skurw", "zjeb", "dziwk", "cwel",
	"fuck", "shit", "bitch", "asshole", "bastard", "motherf", "cunt",
];

function sendJson(response, status, value) {
	response.statusCode = status;
	response.setHeader("Content-Type", "application/json; charset=utf-8");
	response.setHeader("Cache-Control", "no-store");
	response.setHeader("X-Content-Type-Options", "nosniff");
	response.end(JSON.stringify(value));
}

function isSameOrigin(request) {
	const host = request.headers.host;
	if (typeof host !== "string") return false;
	if (request.headers["sec-fetch-site"] && request.headers["sec-fetch-site"] !== "same-origin") return false;
	const origin = request.headers.origin;
	if (!origin) return true;
	try {
		const parsed = new URL(origin);
		return ["http:", "https:"].includes(parsed.protocol) && parsed.host.toLowerCase() === host.toLowerCase()
			&& !parsed.username && !parsed.password;
	} catch {
		return false;
	}
}

function getSupabaseConfig() {
	const url = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
	const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
	if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !key) return null;
	return { url, key };
}

async function supabaseRequest(config, route, options = {}) {
	const response = await fetch(`${config.url}/rest/v1/${route}`, {
		...options,
		headers: {
			apikey: config.key,
			Authorization: `Bearer ${config.key}`,
			"Content-Type": "application/json",
			...(options.headers || {}),
		},
	});
	const text = await response.text();
	let result;
	try {
		result = text ? JSON.parse(text) : null;
	} catch {
		throw new Error(`Supabase returned a non-JSON response (HTTP ${response.status}).`);
	}
	if (!response.ok) throw new Error(`Supabase request failed (HTTP ${response.status}).`);
	return result;
}

function cookieValue(request, name) {
	const prefix = `${name}=`;
	const entry = (request.headers.cookie || "").split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
	if (!entry) return "";
	try {
		return decodeURIComponent(entry.slice(prefix.length));
	} catch {
		return "";
	}
}

async function hashToken(token) {
	return crypto.createHash("sha256").update(token).digest("hex");
}

async function getCurrentUser(config, request) {
	const token = cookieValue(request, sessionCookie);
	if (!token) return null;
	const tokenHash = await hashToken(token);
	const sessions = await supabaseRequest(config,
		`site_sessions?select=user_id&token_hash=eq.${encodeURIComponent(tokenHash)}&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`);
	if (!Array.isArray(sessions) || !sessions[0]?.user_id) return null;
	const users = await supabaseRequest(config,
		`site_users?select=id,name,role&id=eq.${encodeURIComponent(sessions[0].user_id)}&limit=1`);
	return Array.isArray(users) && users[0] ? users[0] : null;
}

function isInappropriate(message) {
	const normalized = message.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
		.replace(/[013457@$]/g, (character) => ({ "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" })[character]);
	return normalized.split(/\s+/).some((word) => {
		const clean = word.replace(/[^\p{L}\p{N}]/gu, "");
		return inappropriateTerms.some((term) => clean.includes(term));
	});
}

async function readBody(request) {
	if (request.body !== undefined) {
		if (typeof request.body === "string") {
			try {
				return JSON.parse(request.body);
			} catch {
				return null;
			}
		}
		return request.body;
	}
	const chunks = [];
	let size = 0;
	for await (const chunk of request) {
		size += chunk.length;
		if (size > 8192) return null;
		chunks.push(chunk);
	}
	try {
		return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
	} catch {
		return null;
	}
}

module.exports = async function commentsHandler(request, response) {
	response.setHeader("Allow", "GET, POST");
	if (!["GET", "POST"].includes(request.method)) {
		sendJson(response, 405, { error: "Method not allowed" });
		return;
	}

	const config = getSupabaseConfig();
	if (!config) {
		sendJson(response, 503, { error: "Komentarze nie są skonfigurowane. Skontaktuj się z administratorem." });
		return;
	}

	try {
		if (request.method === "GET") {
			const rows = await supabaseRequest(config,
				"site_comments?select=id,name,message,created_at&order=created_at.desc&limit=100");
			const comments = (Array.isArray(rows) ? rows : []).map((row) => ({
				id: row.id,
				name: row.name,
				message: row.message,
				createdAt: row.created_at,
			}));
			sendJson(response, 200, { comments });
			return;
		}

		if (!isSameOrigin(request)) {
			sendJson(response, 403, { error: "Żądanie spoza tej strony zostało zablokowane." });
			return;
		}
		const body = await readBody(request);
		const message = body && typeof body.message === "string" ? body.message.trim() : "";
		if (message.length < 2 || message.length > 1000) {
			sendJson(response, 400, { error: "Komentarz musi mieć od 2 do 1000 znaków." });
			return;
		}
		if (isInappropriate(message)) {
			sendJson(response, 400, { error: "Komentarz zawiera niedozwolone wulgaryzmy.", code: "inappropriate_content" });
			return;
		}

		const user = await getCurrentUser(config, request);
		const comment = {
			id: crypto.randomUUID(),
			user_id: user?.id || null,
			name: user?.name || "Gość",
			message,
			created_at: new Date().toISOString(),
		};
		await supabaseRequest(config, "site_comments", {
			method: "POST",
			headers: { Prefer: "return=representation" },
			body: JSON.stringify(comment),
		});
		sendJson(response, 201, {
			comment: { id: comment.id, name: comment.name, message: comment.message, createdAt: comment.created_at },
		});
	} catch (error) {
		console.error("Comments API failed:", error);
		sendJson(response, 500, { error: "Nie udało się połączyć z bazą komentarzy." });
	}
};
