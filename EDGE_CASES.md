# Edge Cases & Failure Scenario Handling

This document details the edge cases identified and handled in the `syncPdPerson()` implementation for the Pipedrive Data Synchronization assignment.

---

### Edge Case 1: Missing Required 'name' Mapping or Invalid/Empty Name Input

**What can go wrong?**
Pipedrive requires the `name` field for person lookup and creation. If `mappings.json` does not contain any entry with `"pipedriveKey": "name"`, or if the resolved value from `inputData.json` for that mapped key is missing, `null`, `undefined`, or an empty string `""`, continuing would cause invalid API search queries or result in Pipedrive API 400 Bad Request errors.

**How did you handle it?**
Prior to making any network requests, `syncPdPerson()` validates that:
1. A mapping configuration for `"name"` exists in `mappings.json`.
2. Resolving `inputKey` against `inputData.json` yields a non-empty string.

If either condition fails, the function immediately throws a `ValidationError` describing the missing mapping or empty value, preventing unnecessary or invalid API calls.

---

### Edge Case 2: Ambiguous or Multiple Search Results from Pipedrive

**What can go wrong?**
A search query to `GET /v1/persons/search` by term (e.g., `"Jason"`) can return multiple search results. If the system blindly picks the first result, it risks overwriting the wrong contact's CRM details.

**How did you handle it?**
1. The search results returned by Pipedrive's API are filtered specifically for **exact name matches** (case-insensitive trim matching).
2. **0 Exact Matches**: A new Person record is created (`POST /v1/persons`).
3. **1 Exact Match**: The existing Person record is updated (`PATCH /v1/persons/{id}`).
4. **Multiple Exact Matches**: The system logs a warning with the matching Person IDs and throws a `DuplicatePersonError` to prevent corrupting ambiguous CRM records.

---

### Edge Case 3: Missing, Null, or Unresolvable Input Paths & Contact Field Formatting

**What can go wrong?**
- Mappings may reference deeply nested paths (e.g. `phone.home` or `user.contact.email`) that do not exist or evaluate to `null`/`undefined` in `inputData.json`.
- Sending `undefined` or improperly formatted nested structures to Pipedrive can result in API validation errors.
- Pipedrive requires `phone` and `email` properties to be formatted as structured contact info arrays (`[{ value: "...", primary: true }]`).

**How did you handle it?**
1. **Safe Path Resolution**: `getNestedValue` safely traverses dot-separated keys without throwing `TypeError: Cannot read properties of undefined`.
2. **Payload Cleaning**: Resolved values that are `null`, `undefined`, or empty strings are omitted from the request payload.
3. **Pipedrive Payload Formatting**: String values for `email` and `phone` are automatically converted into Pipedrive's expected array-of-objects format (`[{ value: "...", primary: true }]`).

---

### Edge Case 4: Missing Environment Variables & API Errors

**What can go wrong?**
Environment variables (`PIPEDRIVE_API_KEY`, `PIPEDRIVE_COMPANY_DOMAIN`) may be unconfigured, or the Pipedrive API may return HTTP errors (e.g., 401 Unauthorized, 429 Rate Limit Exceeded, 500 Internal Server Error).

**How did you handle it?**
- Environment variables are validated at runtime before attempting API interaction.
- API responses are inspected for HTTP status codes and Pipedrive's `success: true` flag. Specific HTTP errors (401, 403, 404, 429, 500+) throw descriptive `PipedriveApiError` instances containing the HTTP status and API response details.
