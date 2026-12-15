# Azure Key Vault setup for the web app

How to let the App Service read its secrets from the shared **AIFastAPI**
vault. No code changes: `SECRETS_PROVIDER=azure-key-vault` switches the app
to `AzureKeyVaultSecretsProvider`, which signs in with the web app's managed
identity (`DefaultAzureCredential`).

- Vault: `AIFastAPI` (resource group `SPAIApps`), URL `https://aifastapi.vault.azure.net/`
- The vault uses **Azure RBAC** (not access policies), so access is a role assignment.
- Replace `<web-app>` and `<web-app-rg>` below with the App Service's name and resource group.

## 1. Turn on the web app's managed identity

Portal:

1. Open **App Services** → the web app.
2. Left menu → **Settings** → **Identity**.
3. **System assigned** tab → *Status* **On** → **Save** → **Yes** to confirm.
4. An *Object (principal) ID* appears: the identity exists.

```
az webapp identity assign --name <web-app> --resource-group <web-app-rg>
```

This gives the web app its own Entra ID identity; no client secret to store.

## 2. Let that identity read secrets

Portal:

1. Open **Key vaults** → **AIFastAPI**.
2. Left menu → **Access control (IAM)**.
3. **+ Add** → **Add role assignment**.
4. **Role** tab: search `Key Vault Secrets User`, select it → **Next**.
   (It's under *Job function roles*, not *Privileged administrator roles*.)
5. **Members** tab: *Assign access to* → **Managed identity**.
6. **+ Select members**. In the side panel:
   - *Subscription*: the web app's subscription.
   - *Managed identity*: **App Service** (the system-assigned list for web apps).
   - Click the web app → **Select**.
7. **Next** → **Review + assign** → **Review + assign** again to confirm.
8. Check: **Access control (IAM)** → **Role assignments** tab → the web app is
   listed under *Key Vault Secrets User*.

If **+ Add** is greyed out, your account can't assign roles on the vault
(needs *Owner* or *User Access Administrator*); ask whoever owns
`SPAIApps`.

```
az role assignment create \
  --role "Key Vault Secrets User" \
  --assignee $(az webapp identity show --name <web-app> --resource-group <web-app-rg> --query principalId -o tsv) \
  --scope $(az keyvault show --name AIFastAPI --query id -o tsv)
```

*Secrets User* is read-only. Role changes can take a few minutes to apply.

## 3. Make sure the vault has every secret

The app asks for logical names; `src/config/key-vault-names.ts` maps them to
vault names. All nine exist in AIFastAPI (checked 2026-12-15).

| App asks for | Vault secret | Status |
|---|---|---|
| `anthropic-api-key` | `Claude-API-Key` | ✅ shared |
| `deepl-api-key` | `SP-DEEPL-API-KEY` | ✅ shared |
| `elevenlabs-api-key` | `ElevenLabsAPIKey` | ✅ shared |
| `monday-api-key` | `Monday-API-Token` | ✅ shared |
| `api-key` | `Localization-API-Key` | ✅ |
| `database-url` | `Localization-Database-Url` | ✅ (the Azure Postgres URL) |
| `box-client-id` | `Localization-Box-Client-Id` | ✅ |
| `box-client-secret` | `Localization-Box-Client-Secret` | ✅ |
| `box-enterprise-id` | `Localization-Box-Enterprise-Id` | ✅ |

To add or change one later: creating a secret needs a write role on the vault (e.g. *Key Vault Secrets
Officer*) for **your** account, not the web app's:

```
az keyvault secret set --vault-name AIFastAPI --name Localization-Database-Url --value "<value>"
```

Check what's there: `az keyvault secret list --vault-name AIFastAPI --query [].name -o tsv`

## 4. Set the web app's settings

These are not secrets, so they go here rather than in the vault.

Portal:

1. Open **App Services** → the web app.
2. Left menu → **Settings** → **Environment variables**.
3. **App settings** tab → **+ Add** → enter *Name* and *Value* → **Apply**.
   Repeat for each row below.
4. **Apply** at the bottom of the page → **Confirm** (restarts the app).

| Setting | Value |
|---|---|
| `SECRETS_PROVIDER` | `azure-key-vault` |
| `KEY_VAULT_URL` | `https://aifastapi.vault.azure.net/` |
| `SPACY_SERVICE_URL` | `https://spacy-nlp-services-g4d2efhqa0cgdbaj.canadacentral-01.azurewebsites.net/` |

Optional: `ANTHROPIC_REVIEW_MODEL`, `LOCAL_OUTPUT_ROOT`, `FRONTEND_DIR` (see
`src/config/env.ts` for defaults).

## 5. Verify

- The app reads `api-key` and `database-url` at startup. If either can't be
  read, it fails to start and the log stream (Web App → **Log stream**) shows
  `Key Vault secret "..." could not be read: ...`.
  - `Forbidden` → step 2 missing or not applied yet.
  - `SecretNotFound` → step 3: wrong or missing vault name.
- `GET /api/health` responds once it's up.
- Other secrets (DeepL, ElevenLabs, Box, ...) are read on first use, so a
  missing one shows up only when that feature is called.

## Local development

Unchanged: `SECRETS_PROVIDER=local` reads `.secrets.local.json` with the
logical names. To test against the vault locally, set the two settings in
`.env` and run `az login` first; `DefaultAzureCredential` uses your account,
which then needs *Key Vault Secrets User* too.
