// src/config/key-vault-names.ts
//
// The code asks ISecretsProvider for logical names ("deepl-api-key"); the
// Key Vault ("AIFastAPI") is shared with other apps and uses its own names.
// This is the one place that maps between them. Names not listed here are
// looked up in the vault as-is. Key Vault names are case-insensitive.
// LocalFileSecretsProvider ignores this map and uses the logical names.

export const KEY_VAULT_SECRET_NAMES: Readonly<Record<string, string>> = {
  "deepl-api-key": "SP-DEEPL-API-KEY",
  "anthropic-api-key": "Claude-API-Key",
  "elevenlabs-api-key": "ElevenLabsAPIKey",
  "monday-api-key": "Monday-API-Token",
  // This app's own secrets: prefixed so they don't clash in the shared vault.
  "api-key": "Localization-API-Key",
  "database-url": "Localization-Database-Url",
  "box-client-id": "Localization-Box-Client-Id",
  "box-client-secret": "Localization-Box-Client-Secret",
  "box-enterprise-id": "Localization-Box-Enterprise-Id",
};

