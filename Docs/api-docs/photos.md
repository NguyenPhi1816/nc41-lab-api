# Photos API (`/api/v1/photos`)

Authenticated CRUD endpoints for managing a user's non-destructive film photo edits stored in Neon PostgreSQL (`PhotoEdit`) and linked to original/thumbnail/retouch files on the user's Google Drive.

## Auth

- All endpoints require `Authorization: Bearer <accessToken>` (`JwtAuthGuard`).
- Optional header `X-Google-Access-Token` may be supplied for Google Drive ownership verification/deletion (resolved automatically from the user's encrypted offline refresh token if connected).

## Endpoints

### `GET /api/v1/photos`
- **Query**: `page` (default `1`), `limit` (default `20`).
- **Response (`200 OK`)**: `{ items: PhotoEditResponseDto[], meta: { page, limit, total, totalPages } }`.

### `GET /api/v1/photos/:id`
- **Params**: `id` (UUID).
- **Response (`200 OK`)**: `PhotoEditResponseDto`.
- **Errors**: `404 Not Found` if missing or owned by another user.

### `POST /api/v1/photos`
- **Body**: `CreatePhotoDto` (including `filmStock`, `params: FilmParamsDto`, Google Drive file IDs).
- **Response (`201 Created`)**: `PhotoEditResponseDto`.

### `PATCH /api/v1/photos/:id`
- **Params**: `id` (UUID).
- **Body**: `UpdatePhotoDto` (partial updates to `displayName`, `filmStock`, `params`, `activeRecipeId`, Drive thumbnail/retouch/subjectMask references, `editHistory`).
- **Response (`200 OK`)**: `PhotoEditResponseDto`.

### `DELETE /api/v1/photos/:id?confirm=true`
- **Params**: `id` (UUID).
- **Query**: `confirm=true` (required).
- **Response (`200 OK`)**: `{ deleted: true, id }`.

### `DELETE /api/v1/photos?confirm=true`
- **Query**: `confirm=true` (required).
- **Response (`200 OK`)**: `{ deletedCount }`.

## Non-Destructive Spot Healing (`params.healingSpots`)

`FilmParamsDto` accepts an optional `healingSpots` array (max **100** spots) for client-side blemish / spot removal so edits stay non-destructive and persist across `POST /api/v1/photos`, `PATCH /api/v1/photos/:id`, and `editHistory`:

```json
{
  "healingSpots": [
    {
      "id": "spot_1",
      "x": 0.48,
      "y": 0.35,
      "radius": 0.015,
      "sourceX": 0.51,
      "sourceY": 0.36,
      "feather": 0.5,
      "opacity": 1,
      "mode": "heal"
    }
  ]
}
```

| Field | Type | Constraints | Description |
| --- | --- | --- | --- |
| `id` | `string` (optional) | `1..64` chars | Client-side ID for selecting/deleting individual spots |
| `x`, `y` | `number` (required) | `0..1` | Normalized target center coordinates |
| `radius` | `number` (required) | `0.001..0.25` | Normalized brush radius relative to `min(width, height)` |
| `sourceX`, `sourceY` | `number` (optional) | `0..1` | Normalized sample source center coordinates |
| `feather` | `number` (optional) | `0..1` | Edge feathering softness |
| `opacity` | `number` (optional) | `0..1` | Blend opacity |
| `mode` | `'heal' \| 'clone'` (optional) | enum | Seamless heal (color-matched) or direct clone |
