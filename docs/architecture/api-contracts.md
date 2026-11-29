# API Contracts

## Conventions
- Base path: `/api/v1`.
- JSON request/response.
- ISO 8601 date-time values.
- Validate params, query and body.
- Use explicit response DTOs.
- Paginate list endpoints.
- Enforce business scope and roles on every protected route.

## Public endpoints
| Method | Route | Purpose |
|---|---|---|
| GET | `/public/business` | Public salon profile/settings |
| GET | `/public/services` | Active services |
| GET | `/public/services/:slug` | Service detail |
| GET | `/public/staff` | Active professionals |
| GET | `/public/staff/:slug` | Professional detail |
| GET | `/public/gallery` | Published gallery |
| GET | `/public/availability` | Available time slots |
| POST | `/public/bookings` | Create guest/account booking |
| GET | `/public/bookings/:reference` | Limited booking lookup through secure verification |

## Auth endpoints
| Method | Route | Purpose |
|---|---|---|
| POST | `/auth/login` | Admin login |
| POST | `/auth/logout` | Revoke current session |
| GET | `/auth/me` | Current user |
| POST | `/auth/forgot-password` | Request recovery |
| POST | `/auth/reset-password` | Reset with one-time token |

## Admin endpoints
| Method | Route | Purpose |
|---|---|---|
| GET | `/admin/appointments` | List appointments |
| GET | `/admin/appointments/:id` | Appointment detail |
| POST | `/admin/appointments` | Create walk-in/admin booking |
| PATCH | `/admin/appointments/:id/status` | Valid status transition |
| PATCH | `/admin/appointments/:id/reschedule` | Reschedule |
| GET/POST | `/admin/services` | List/create services |
| PATCH/DELETE | `/admin/services/:id` | Update/deactivate service |
| GET/POST | `/admin/staff` | List/create staff |
| PATCH | `/admin/staff/:id` | Update staff |
| GET | `/admin/customers` | List/search customers |
| GET | `/admin/customers/:id` | Customer history |
| GET/POST | `/admin/payments` | List/record payment |
| GET | `/admin/analytics/overview` | Dashboard metrics |
| PATCH | `/admin/business/settings` | Business configuration |

## Error shape
```json
{
  "statusCode": 409,
  "code": "BOOKING_SLOT_UNAVAILABLE",
  "message": "This appointment time is no longer available.",
  "requestId": "request-id"
}
```

Use `409` for slot conflicts, `401` for unauthenticated requests and `403` for insufficient permission. Do not expose booking information through a guessable reference alone.
