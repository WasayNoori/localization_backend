<script lang="ts">
	import TtsTestForm from '$lib/components/tts-test-form.svelte';
</script>

<svelte:head>
	<title>TTS Test · Localization</title>
</svelte:head>

<div class="page">
	<h1 class="page-title">TTS Test</h1>
	<p>Ad-hoc ElevenLabs synthesis against <code>POST /tts/test</code>.</p>
	<TtsTestForm />
</div>

<style>
	.page {
		max-width: 48rem;
	}
</style>
