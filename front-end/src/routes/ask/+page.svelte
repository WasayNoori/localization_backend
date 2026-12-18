<script lang="ts">
	// Ask tab — UI shell only. Not wired to a backend yet: the read-only
	// assistant (Claude + read-only DB tools, later also an MCP endpoint) is
	// planned; see docs (assistant plan). Questions get a placeholder reply.

	type Message = { role: 'user' | 'assistant'; text: string };

	const suggestions = ['Where is “CEX” used?', 'Lessons not yet split', 'Failed jobs this week'];

	let messages = $state<Message[]>([]);
	let question = $state('');

	function ask(text: string) {
		const q = text.trim();
		if (!q) return;
		messages = [
			...messages,
			{ role: 'user', text: q },
			{ role: 'assistant', text: 'The assistant isn’t connected yet — this tab is a preview of the layout.' }
		];
		question = '';
	}

	function onSubmit(event: SubmitEvent) {
		event.preventDefault();
		ask(question);
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			ask(question);
		}
	}
</script>

<svelte:head>
	<title>Ask · Localization</title>
</svelte:head>

<div class="layout">
	<section class="card chat" aria-label="Conversation">
		<div class="chat-head">
			<h1>Ask the console</h1>
			<span class="pill">Read-only</span>
			<span class="pill muted">Not connected yet</span>
			<button class="btn btn-sm" type="button" onclick={() => (messages = [])} disabled={!messages.length}>New chat</button>
		</div>

		<div class="thread" aria-live="polite">
			{#if !messages.length}
				<p class="empty">
					Ask about courses, lessons, segments, jobs or voices — for example where a term is used. Answers with data open
					as a table on the right, with links to each segment.
				</p>
			{/if}
			{#each messages as m, i (i)}
				<div class="msg {m.role}">{m.text}</div>
			{/each}
		</div>

		<form class="composer" onsubmit={onSubmit}>
			<label for="ask-input" class="visually-hidden">Ask a question</label>
			<textarea
				id="ask-input"
				rows="3"
				placeholder="Ask about courses, lessons, segments, jobs, voices…"
				bind:value={question}
				onkeydown={onKeydown}
			></textarea>
			<div class="composer-row">
				<span class="try">Try:</span>
				{#each suggestions as s (s)}
					<button class="btn btn-sm" type="button" onclick={() => ask(s)}>{s}</button>
				{/each}
				<button class="btn btn-primary" type="submit" disabled={!question.trim()}>Ask</button>
			</div>
		</form>
	</section>

	<section class="results" aria-label="Results">
		<div class="tabs" role="tablist" aria-label="Result history">
			<span class="tab-placeholder">Results</span>
		</div>
		<div class="card results-empty">
			<h2>No results yet</h2>
			<p>
				When an answer returns data — e.g. every segment that mentions a term — it appears here as a table you can filter,
				copy or export, with each row linking to its lesson and segment. Each answer gets its own tab.
			</p>
		</div>
	</section>
</div>

<style>
	.layout {
		display: flex;
		flex-wrap: wrap;
		gap: 24px;
		align-items: stretch;
	}
	.chat {
		flex: 1 1 380px;
		max-width: 440px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		min-height: 640px;
	}
	.chat-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 14px 18px;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.chat-head h1 {
		margin: 0;
		font-size: 16px;
		font-weight: 600;
	}
	.chat-head .btn {
		margin-left: auto;
	}
	.pill {
		font-size: 12px;
		font-weight: 500;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--color-neutral-bg);
		color: var(--color-text-secondary);
	}
	.pill.muted {
		background: var(--color-draft-bg);
		color: var(--color-draft-text);
	}
	.thread {
		flex: 1;
		padding: 16px 18px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		overflow-y: auto;
	}
	.empty {
		margin: 0;
		color: var(--color-text-muted);
	}
	.msg {
		max-width: 88%;
		padding: 10px 12px;
		white-space: pre-wrap;
	}
	.msg.user {
		align-self: flex-end;
		background: var(--color-accent);
		color: #ffffff;
		border-radius: 10px 10px 2px 10px;
	}
	.msg.assistant {
		align-self: flex-start;
		background: var(--color-surface-muted);
		border: 1px solid var(--color-border-subtle);
		border-radius: 10px 10px 10px 2px;
	}
	.composer {
		padding: 12px 18px 16px;
		border-top: 1px solid var(--color-border-subtle);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.composer textarea {
		font: inherit;
		padding: 10px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius);
		resize: vertical;
		width: 100%;
	}
	.composer-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.composer-row .btn-primary {
		margin-left: auto;
	}
	.try {
		font-size: 12px;
		color: var(--color-text-muted);
	}
	.results {
		flex: 999 1 560px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.tabs {
		display: flex;
		gap: 4px;
		border-bottom: 1px solid var(--color-border);
	}
	.tab-placeholder {
		padding: 10px 12px;
		font-size: 13px;
		font-weight: 600;
		border-bottom: 2px solid var(--color-accent);
	}
	.results-empty {
		padding: 32px;
		color: var(--color-text-muted);
	}
	.results-empty h2 {
		margin: 0 0 6px;
		font-size: 16px;
		color: var(--color-text);
	}
	.results-empty p {
		margin: 0;
		max-width: 60ch;
	}
</style>
