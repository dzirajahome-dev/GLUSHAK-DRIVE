const fs = require("node:fs");
const path = require("node:path");

const supabaseUrl = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const commentsFile = path.join(__dirname, "..", "comments.json");

if (!supabaseUrl || !serviceRoleKey) {
	throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before migrating comments.");
}
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)) {
	throw new Error("SUPABASE_URL must be an HTTPS Supabase project URL.");
}

async function request(route, options = {}) {
	const response = await fetch(`${supabaseUrl}/rest/v1/${route}`, {
		...options,
		headers: {
			apikey: serviceRoleKey,
			Authorization: `Bearer ${serviceRoleKey}`,
			"Content-Type": "application/json",
			...(options.headers || {}),
		},
	});
	const text = await response.text();
	if (!response.ok) throw new Error(`Supabase request failed (HTTP ${response.status}): ${text}`);
	return text ? JSON.parse(text) : null;
}

async function migrate() {
	if (!fs.existsSync(commentsFile)) throw new Error("comments.json was not found.");
	const parsed = JSON.parse(fs.readFileSync(commentsFile, "utf8").replace(/^\uFEFF/, ""));
	if (!Array.isArray(parsed.comments)) throw new Error("comments.json must contain a comments array.");

	const rows = parsed.comments.map((comment) => {
		if (!comment || typeof comment.message !== "string") throw new Error("A comment is malformed.");
		const message = comment.message.trim();
		if (message.length < 2 || message.length > 1000) throw new Error("A comment has an invalid message length.");
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(comment.id || "")) {
			throw new Error("A comment has an invalid ID.");
		}
		const createdAt = new Date(comment.createdAt);
		if (Number.isNaN(createdAt.getTime())) throw new Error("A comment has an invalid createdAt value.");
		return {
			id: comment.id,
			user_id: typeof comment.userId === "string" && /^[0-9a-f-]{36}$/i.test(comment.userId) ? comment.userId : null,
			name: typeof comment.name === "string" && comment.name.trim() ? comment.name.trim().slice(0, 50) : "Gość",
			message,
			created_at: createdAt.toISOString(),
		};
	});

	if (!rows.length) {
		console.log("No local comments to migrate.");
		return;
	}
	await request("site_comments", {
		method: "POST",
		headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
		body: JSON.stringify(rows),
	});
	console.log(`Migrated ${rows.length} comment(s) without deleting existing database comments.`);
}

migrate().catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
