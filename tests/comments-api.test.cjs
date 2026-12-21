const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const workspace = path.resolve(__dirname, "..");
const commentsFile = path.join(workspace, "comments.json");

test("comments API supports read, guest write, validation and filtering", async (t) => {
	const originalComments = fs.existsSync(commentsFile) ? fs.readFileSync(commentsFile, "utf8") : null;
	const port = 3011;
	const child = spawn(process.execPath, ["server.cjs"], {
		cwd: workspace,
		env: { ...process.env, PORT: String(port), HOST: "127.0.0.1" },
		stdio: "ignore",
	});

	t.after(() => {
		child.kill();
		if (originalComments !== null) fs.writeFileSync(commentsFile, originalComments);
		else if (fs.existsSync(commentsFile)) fs.unlinkSync(commentsFile);
	});

	let ready = false;
	for (let attempt = 0; attempt < 40; attempt += 1) {
		await new Promise((resolve) => setTimeout(resolve, 50));
		try {
			const response = await fetch(`http://127.0.0.1:${port}/api/comments`, { cache: "no-store" });
			if (response.ok) {
				ready = true;
				break;
			}
		} catch {}
	}
	assert.equal(ready, true, "the local comments server should start");

	const initialResponse = await fetch(`http://127.0.0.1:${port}/api/comments`, { cache: "no-store" });
	assert.equal(initialResponse.status, 200);
	const initial = await initialResponse.json();
	assert.ok(Array.isArray(initial.comments));

	const tooShort = await fetch(`http://127.0.0.1:${port}/api/comments`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ message: "x" }),
	});
	assert.equal(tooShort.status, 400);

	const inappropriate = await fetch(`http://127.0.0.1:${port}/api/comments`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ message: "to jest kurwa test" }),
	});
	assert.equal(inappropriate.status, 400);

	const message = `Test komentarza ${Date.now()}`;
	const postResponse = await fetch(`http://127.0.0.1:${port}/api/comments`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ message }),
	});
	assert.equal(postResponse.status, 201);
	const posted = await postResponse.json();
	assert.equal(posted.comment.name, "Gość");

	const refreshResponse = await fetch(`http://127.0.0.1:${port}/api/comments`, { cache: "no-store" });
	assert.equal(refreshResponse.status, 200);
	const refreshed = await refreshResponse.json();
	assert.ok(refreshed.comments.some((comment) => comment.id === posted.comment.id && comment.message === message));
});
