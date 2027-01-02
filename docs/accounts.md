# Household access with authentik

Use a confidential OpenID Connect provider in [authentik](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/). Bookcase uses the authorization code flow with PKCE. The issuer and subject identify a profile. Only authentik authenticates users. The Bookcase database stores profile settings, sessions, household membership and sharing permissions.

## Set up the provider

1. Set the user attribute `bookcase_household` to a stable, case-sensitive string of 1 to 100 characters. Use the same value for each member of a household. Keep this attribute under the control of the identity provider administrator. Each value grants full access to one library.
2. Create an OAuth2 [scope mapping](https://docs.goauthentik.io/add-secure-apps/providers/property-mappings/) with scope name `bookcase` and this expression.

   ```python
   return {"bookcase_household": user.attributes.get("bookcase_household")}
   ```

3. Create an application and a confidential provider. Use a signing key, the per-provider issuer and a stable subject, for example the hashed user ID. Enable the authorization code grant. Set the strict redirect URI to `https://books.example.org/signin-oidc` with your own host.
4. Assign the `openid`, `profile` and `bookcase` scope mappings. Select **Include claims in id_token**. Restrict application access to eligible users.
5. Check the issuer in the provider discovery document. Copy the full value, including any final slash.

## Enable sign-in

Back up the database first. Finish CSV imports and offline exports before activation. In a private environment file, set the following values for the server. Use the same host as the private HTTPS proxy.

```dotenv
BOOKCASE_HOST=books.example.org
BOOKCASE_OIDC_AUTHORITY=https://auth.example.org/application/o/bookcase/
BOOKCASE_OIDC_CLIENT_ID=replace-with-client-id
BOOKCASE_OIDC_CLIENT_SECRET=replace-with-client-secret
BOOKCASE_INITIAL_HOUSEHOLD=Example
```

`BOOKCASE_INITIAL_HOUSEHOLD` must match the attribute for the household that owns the existing catalog. On first activation the server assigns all existing books, loans, locations and imports to this household. Only an empty catalog can omit the setting. The server stores the issuer and the assignment. A missing or changed issuer stops the server on subsequent starts. Restore the original issuer to resume service.

Restart the service with the new configuration. Keep a single server instance. OIDC challenges use transient keys. Start sign-in again if the process restarts during a redirect.

Check that an anonymous request to `/api/catalog` returns HTTP 401. Sign in with **Zaloguj przez authentik**. Check **Moje domostwo** and your imports. Test a user from a different household before you share a shelf.

A successful first sign-in creates a profile. A missing, empty or non-string household claim prevents sign-in. A session lasts 12 hours. Bookcase checks membership at sign-in. A changed household ends previous sessions, revokes MCP keys and removes incoming grants. A missing claim also ends existing sessions and revokes keys when Bookcase receives that sign-in response. Changes in authentik do not push updates into Bookcase.

## Use the library

- **Moje domostwo** shows members and shelves. Members can create shelves, rename them or remove empty ones. They have full access to all books, loans and imports in the household, including copies without a shelf.
- To share a shelf, ask the recipient for the identifier from **Mój profil**. Open the shelf settings, paste the identifier and select read or edit access. **Cofnij dostęp** ends the grant. Recipients can find the shelf in **Udostępnione mi**.
- A recipient sees books and covers on that shelf. Notes, borrower details, loan history, import photos and sharing controls stay in the household. An editor can change a copy and its description. If another copy uses the same publication, Bookcase separates the edited copy to keep the other records intact. Household members manage the series totals.
- Use the catalog selector to search all available books, your household or one shelf. Photos and manual entries go into your household. Each browser tab remembers the last photo location separately for each profile and household.
- **Mój profil** lets you change your display name and select initials, one of eight literary portraits, a cropped photo or Gravatar. The browser converts an uploaded picture into a square JPEG. With Gravatar selected, the server sends the SHA-256 hash of the normalized email address to [Gravatar](https://docs.gravatar.com/sdk/images/) when you save and stores the image.
- **Wyloguj z Bookcase** closes the current Bookcase session. You can close other sessions in your profile. To delete the profile, confirm your identity again in authentik. Bookcase removes the profile, sessions, incoming grants and keys. Books, loans, outgoing shelf grants and the authentik identity remain. Signing in again creates a fresh profile.

## Personal MCP keys

In **Mój profil → Połączenia MCP**, give the client a name and select **Utwórz klucz MCP**. Copy the key immediately. Use a separate key for each connection. Set the client endpoint to `https://books.example.org/mcp` and send `Authorization: Bearer <key>` in the HTTP header. Keep the key out of URLs and chat messages.

Each call uses the current household and individual grants of the key owner. MCP supports read-only search and retrieval. Use **Unieważnij** to revoke a key. Keys stay valid independently of browser sessions until revoked, deleted with the profile or invalidated during a membership change.

Activation disables the shared catalog token. Update existing clients, including tunnel clients, with personal keys. A tunnel that injects one static header gives all its callers the same identity. Restrict that connection to the key owner. For a direct authenticated ChatGPT connection, see the [OpenAI OAuth requirements](https://developers.openai.com/plugins/build/auth).
