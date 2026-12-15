# Task: TTS Test Page

Build the first real page: a form-based UI for `POST /tts/test` on the
backend running at http://localhost:3000.

## Request shape (exact field names, case-sensitive)

```json
{
  "text": "string",
  "voiceId": "string",
  "modelId": "string",
  "voiceSettings": {
    "stability": 0,
    "similarityBoost": 0,
    "style": 0,
    "useSpeakerBoost": true,
    "speed": 0
  },
  "previousText": "string",
  "nextText": "string",
  "seed": 0,
  "previousRequestIds": ["string"],
  "outputFormat": "string"
}
```

## Form requirements

- **Textboxes, not sliders** — `stability`, `similarityBoost`, `style`,
  `speed` are all plain number inputs. No range/slider components anywhere
  on this page.
- **Fields, grouped logically:**
  - `text` — multiline textarea, required
  - `voiceId`, `modelId` — single-line text inputs, required
  - `voiceSettings` group: `stability`, `similarityBoost`, `style`, `speed`
    as number inputs; `useSpeakerBoost` as a checkbox/toggle
  - `previousText`, `nextText` — multiline textareas, optional
  - `seed` — number input, optional
  - `previousRequestIds` — single text input, comma-separated; split into a
    string array before sending, omit the field entirely if empty
  - `outputFormat` — text input, optional, default the field value to
    `mp3_44100_192` as a placeholder (not a locked dropdown — we may test
    other formats)
- Omit optional fields from the request body when left blank rather than
  sending empty strings/zeros — don't assume the backend treats `""` or `0`
  as "not provided."
- Client-side validation: only enforce `text`, `voiceId`, `modelId` as
  required. Don't invent validation rules (ranges, formats) beyond what's
  required — this is a test tool, not a production form.

## Result display

- On success, show whatever the response actually contains — **check the
  live response shape first rather than assuming it**; don't hardcode a
  guess. Likely candidates: a file path, a URL, or a list of clip
  references.
- Render each returned audio reference as a clickable link. If it's a
  local file path, show it as plain text plus a `file://` link if the
  browser will resolve it; if it's a URL, render as a normal anchor
  (`target="_blank"`) so it opens/plays directly.
- Also include a collapsible "raw response" section (`<details>`) showing
  the full JSON — useful for debugging while this is still a test page,
  cost nothing to leave in.
- On error, show the actual error message/status from the API response,
  not a generic "something went wrong."
- Loading state on submit (disable button, simple spinner/text) — nothing
  elaborate.

## Auth

Send the dummy dev API key header per CLAUDE.md's Auth section. Use the
existing fetch wrapper if one exists yet; if not, create it now as the one
place this key lives, per CLAUDE.md's conventions.

## Style

Clean and minimal — this is a test/dev tool, not a polished product page.
Favor clarity (labeled fields, sensible spacing, readable monospace for the
raw response) over visual flourish. No design system dependency yet; plain
CSS or Svelte's scoped styles are enough for one page.

## File naming

Follow kebab-case convention from CLAUDE.md, matching component export
names.

## Scope guardrails

- One page only. Don't scaffold routing, navigation, or a layout shell
  beyond what's needed to render this page — that's not concretely needed
  yet.
- Don't build a generic "form builder" abstraction for one form.
- Don't guess the `/tts/test` response shape — hit the live endpoint (or
  ask me for a sample response) before writing the rendering logic.