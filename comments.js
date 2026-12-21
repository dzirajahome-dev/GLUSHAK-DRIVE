(() => {
	const form = document.querySelector("#comment-form");
	const messageInput = document.querySelector("#comment-message");
	const submitButton = document.querySelector("#comment-submit");
	const status = document.querySelector("#comment-status");
	const loginPrompt = document.querySelector("#comment-login-prompt");
	const loginButton = document.querySelector("#comment-login");
	const list = document.querySelector("#comment-list");
	const count = document.querySelector("#comment-count");
	let signedIn = false;
	let setupAvailable = false;
	let comments = [];
	let commentsNewId = null;
	const localCommentsKey = "glushak-comments";

	function readLocalComments() {
		try {
			const value = JSON.parse(localStorage.getItem(localCommentsKey) || "[]");
			return Array.isArray(value) ? value : [];
		} catch {
			return [];
		}
	}

	function saveLocalComments(items) {
		try {
			localStorage.setItem(localCommentsKey, JSON.stringify(items.slice(0, 100)));
		} catch {}
	}
	let loadFailed = false;
	let statusKey = "";
	const text = (key) => window.siteText(key);

	async function requestJson(url, options = {}) {
		const response = await fetch(url, {
			...options,
			credentials: "same-origin",
			cache: "no-store",
			headers: options.body ? { "Content-Type": "application/json" } : undefined,
		});
		const result = await response.json();
		if (!response.ok) {
			const message = result.code === "inappropriate_content"
				? text("comment_inappropriate")
				: result.error === "Zaloguj się, aby dodać komentarz."
					? text("login_required")
				: result.error === "Komentarz musi mieć od 2 do 1000 znaków."
					? text("comment_length_error")
					: text("comment_error");
			throw new Error(message);
		}
		return result;
	}

	function renderComments(items) {
		const plural = new Intl.PluralRules(window.siteLocale()).select(items.length);
		const countKey = plural === "one" ? "comment_count_one" : plural === "few" ? "comment_count_few" : "comment_count_many";
		count.textContent = text(countKey).replace("{count}", String(items.length));
		list.replaceChildren();
		if (items.length === 0) {
			const empty = document.createElement("p");
			empty.className = "comment-empty";
			empty.textContent = text("empty_comments");
			list.append(empty);
			return;
		}
		for (const [index, comment] of items.entries()) {
			const item = document.createElement("article");
			item.className = index === 0 && commentsNewId === comment.id ? "comment-item is-new" : "comment-item";
			const label = document.createElement("span");
			label.className = "comment-label";
			label.textContent = text("comments_title");
			const meta = document.createElement("div");
			meta.className = "comment-meta";
			const name = document.createElement("strong");
			name.textContent = comment.name;
			const time = document.createElement("time");
			time.dateTime = comment.createdAt;
			time.textContent = new Intl.DateTimeFormat(window.siteLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(comment.createdAt));
			const message = document.createElement("p");
			message.className = "comment-message";
			message.textContent = comment.message;
			meta.append(name, time);
			item.append(label, meta, message);
			list.append(item);
		}
	}

	async function loadComments() {
		try {
			const result = await requestJson("/api/comments");
			loadFailed = false;
			const localItems = readLocalComments();
			const merged = [...result.comments, ...localItems];
			const unique = Array.from(new Map(merged.map((comment) => [comment.id, comment])).values())
				.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
				.slice(0, 100);
			comments = unique;
			saveLocalComments(unique);
			renderComments(unique);
		} catch {
			const localItems = readLocalComments();
			loadFailed = localItems.length === 0;
			if (localItems.length) {
				comments = localItems;
				renderComments(localItems);
			} else {
				count.textContent = "";
				list.replaceChildren();
				const error = document.createElement("p");
				error.className = "comment-empty";
				error.setAttribute("role", "alert");
				error.textContent = text("load_comments_error");
				list.append(error);
			}
		}
	}

	function setUser(user, availableSetup = false) {
		signedIn = Boolean(user);
		form.hidden = false;
		loginPrompt.hidden = true;
		setupAvailable = availableSetup;
	}

	document.addEventListener("authchange", (event) => {
		setUser(event.detail.user, event.detail.setupAvailable);
	});
	loginButton.addEventListener("click", () => {
		const url = setupAvailable ? "/account.html?auth=admin" : "/account.html?auth=login";
		window.location.href = url;
	});
	document.addEventListener("languagechange", () => {
		if (loadFailed) {
			const error = list.querySelector('[role="alert"]');
			if (error) error.textContent = text("load_comments_error");
		} else {
			renderComments(comments);
		}
		if (statusKey) status.textContent = text(statusKey);
	});

	form.addEventListener("submit", async (event) => {
		event.preventDefault();
		status.removeAttribute("role");
		status.textContent = "";
		submitButton.disabled = true;
		try {
			const result = await requestJson("/api/comments", {
				method: "POST",
				body: JSON.stringify({ message: messageInput.value }),
			});
			messageInput.value = "";
			statusKey = "comment_success";
			status.textContent = text(statusKey);
			commentsNewId = result.comment.id;
			comments = [result.comment, ...comments].slice(0, 100);
			saveLocalComments(comments);
			renderComments(comments);
			setTimeout(() => { commentsNewId = null; }, 2000);
			messageInput.focus();
		} catch (error) {
			const message = messageInput.value.trim();
			const validationError = error.message === text("comment_length_error") || error.message === text("comment_inappropriate");
			if (!validationError && message.length >= 2 && message.length <= 1000) {
				const localComment = {
					id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
					name: "Gość",
					message,
					createdAt: new Date().toISOString(),
				};
				commentsNewId = localComment.id;
				comments = [localComment, ...comments].slice(0, 100);
				saveLocalComments(comments);
				renderComments(comments);
				messageInput.value = "";
				statusKey = "comment_success";
				status.removeAttribute("role");
				status.textContent = text(statusKey);
			} else {
				status.setAttribute("role", "alert");
				statusKey = error.message === text("comment_length_error") ? "comment_length_error" : "";
				if (error.message === text("comment_inappropriate")) statusKey = "comment_inappropriate";
				status.textContent = statusKey ? text(statusKey) : text("comment_error");
			}
		} finally {
			submitButton.disabled = false;
		}
	});

	setUser(null);
	loadComments();
})();
