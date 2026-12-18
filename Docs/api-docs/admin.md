# Admin API (`/api/v1/admin`)

Administrator endpoints for managing the public Community Recipes catalog.

## Configuration

| Environment Variable | Default | Description |
| --- | --- | --- |
| `ADMIN_USERNAME` | `admin` | Administrator login username |
| `ADMIN_PASSWORD` | `123123@` | Administrator login password |
| `ADMIN_JWT_EXPIRES_IN` | `12h` | Admin JWT lifetime (uses `JWT_ACCESS_SECRET`) |

Admin JWT tokens use `type: "admin_access"` and `role: "admin"` and are isolated from Google user `access` tokens (`AdminAuthGuard` rejects user tokens, and `JwtAuthGuard` rejects admin tokens).

## Endpoints

### `POST /api/v1/admin/login`
- **Auth**: Public
- **Body**: `{ "username": string, "password": string }`
- **Response (`200 OK`)**:
  ```json
  {
    "accessToken": "<jwt>",
    "expiresInSeconds": 43200,
    "admin": { "username": "admin", "role": "admin" }
  }
  ```
- **Errors**: `401 Unauthorized` when credentials are invalid; `400 Bad Request` on validation failure.

### `GET /api/v1/admin/me`
- **Auth**: `Authorization: Bearer <adminAccessToken>` (`AdminAuthGuard`)
- **Response (`200 OK`)**: `{ "username": string, "role": "admin" }`

### `GET /api/v1/admin/community-recipes`
- **Auth**: `AdminAuthGuard`
- **Query Params**: `q`, `source`, `filmStock`, `sensor`, `lighting`, `tag`, `featured` (`true`/`false`), `status` (`PUBLISHED` | `PENDING` | `ARCHIVED`), `sort` (`popular` | `source_likes` | `newest` | `name`), `page`, `limit`.
- **Response (`200 OK`)**:
  - `items`: `CommunityRecipe[]`
  - `pagination`: `{ page, limit, total, totalPages }`
  - `stats`: `{ total, published, pending, archived, featured }`

### `POST /api/v1/admin/community-recipes`
- **Auth**: `AdminAuthGuard`
- **Body**: `AdminCreateCommunityRecipeDto` (all `CreateCommunityRecipeDto` fields plus optional `source`, `sourceName`, `status`, `featured`, `sourceLikesCount`).
- **Response (`201 Created`)**: Created `CommunityRecipe`.

### `PATCH /api/v1/admin/community-recipes/:id`
- **Auth**: `AdminAuthGuard`
- **Params**: `id` (UUID)
- **Body**: `AdminUpdateCommunityRecipeDto` (partial update of any metadata, status, featured flag, `previewImageUrl`, `previewThumbUrl`, or simulation parameter).
- **Response (`200 OK`)**: Updated `CommunityRecipe`.
- **Errors**: `404 Not Found` if recipe does not exist; `400 Bad Request` on invalid UUID or `sourceUrl`.

### `POST /api/v1/admin/community-recipes/:id/preview`
- **Auth**: `AdminAuthGuard`
- **Params**: `id` (UUID)
- **Body**: `multipart/form-data` with field `file` (required fullsize JPEG, PNG, or WebP, max 12 MB) and optional field `thumb` (lightweight list thumbnail JPEG, PNG, or WebP, max 12 MB).
- **Behavior**: Validates image magic bytes, saves files to `public/community-previews/<id>-<hash>.<ext>` (and optional `<id>-<hash>-thumb.<ext>`, served statically at `/public/community-previews/...`), removes any previous local preview/thumb files for that recipe, and updates `CommunityRecipe.previewImageUrl` and `CommunityRecipe.previewThumbUrl`.
- **Response (`200 OK`)**: `{ "id": "<uuid>", "previewImageUrl": "/public/community-previews/<filename>", "previewThumbUrl": "/public/community-previews/<thumbFilename>" | null }`
- **Errors**: `400 Bad Request` when `file` is missing or any uploaded file is not a valid JPEG/PNG/WebP; `404 Not Found` if recipe does not exist.

### `DELETE /api/v1/admin/community-recipes/:id`
- **Auth**: `AdminAuthGuard`
- **Params**: `id` (UUID)
- **Response (`200 OK`)**: `{ "deleted": true, "id": "<uuid>" }`
- **Errors**: `404 Not Found` if recipe does not exist.
