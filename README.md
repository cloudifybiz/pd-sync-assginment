# Pipedrive Data Synchronization Assignment

A TypeScript-based data synchronization service that reads input person data (`inputData.json`) and maps it dynamically (`mappings.json`) to create or update a contact in Pipedrive CRM via official Pipedrive REST API v1 endpoints.

---

## 🚀 Getting Started

### 1. Prerequisites
- Node.js (v18+)
- npm or pnpm

### 2. Environment Setup
Create a `.env` file in the root directory (refer to `.env.example`):

```env
PIPEDRIVE_API_KEY=your_pipedrive_api_token
PIPEDRIVE_COMPANY_DOMAIN=your_company_domain
```

### 3. Build & Run Commands

```bash
# Install dependencies
npm install

# Run development mode (TypeScript execution & sync)
npm run dev

# Run full automated test suite (25 unit & integration tests)
npm test

# Build production bundle
npm run build

# Run production build
npm start
```

### 4. Helper Utility Commands (Optional CLI Tools)

```bash
# Update any contact directly from terminal
npm run update "Person Name" "new_email@example.com" "123-456-7890"

# Delete any contact directly from terminal
npm run delete "Person Name"
```

---

## 📋 Synchronization Workflow

```text
inputData.json + mappings.json
              │
              ▼
   1. Dynamic Path Resolution (getNestedValue)
              │
              ▼
  2. Extract Name Mapping & Target Search Value
              │
              ▼
3. GET /v1/persons/search?term={name}&fields=name&exact_match=true
              │
     ┌────────┴────────┐
     │                 │
  [Found]          [Not Found]
     │                 │
     ▼                 ▼
4. PATCH /v1/persons/{id}  POST /v1/persons
   (Update existing)     (Create new)
     │                 │
     └────────┬────────┘
              │
              ▼
   Return PipedrivePerson Object
```

---

## 🧪 Evaluator Testing Scenarios & Verification

Here is how the synchronization engine processes the assignment's required evaluation scenarios:

1. **Create Flow (`POST`)**: If `inputData.json` contains a person name that does not exist in Pipedrive CRM, the search returns 0 items and calls `POST /v1/persons`.
2. **Update Flow (`PATCH`)**: If `inputData.json` contains a person name that already exists in Pipedrive CRM, the search extracts their ID from Pipedrive's search API response and calls `PATCH /v1/persons/{id}`.
3. **Dynamic Mappings & Nested Paths**: Fields are resolved dynamically without hard-coding property names. Supported path structures include `fullName`, `phoneNumber.home`, `profile.name`, and `user.address.city`.

---

## 🛡️ Edge Cases Documentation

### Edge Case 1: Missing Required 'name' Mapping or Invalid/Empty Name Input
**What can go wrong?**
Pipedrive requires the `name` field for person lookup and creation. If `mappings.json` does not contain any entry with `"pipedriveKey": "name"`, or if the resolved value from `inputData.json` for that mapped key is missing, `null`, `undefined`, or an empty string `""`, continuing would cause invalid API search queries or result in Pipedrive API 400 Bad Request errors.

**How did you handle it?**
Prior to making any network requests, `syncPdPerson()` validates that `"name"` mapping exists and resolves to a non-empty string. If either condition fails, `ValidationError` is thrown before making network requests.

### Edge Case 2: Ambiguous or Multiple Search Results from Pipedrive
**What can go wrong?**
A search query to `GET /v1/persons/search` by term (e.g., `"Jason"`) can return multiple search results. If the system blindly picks the first result, it risks overwriting the wrong contact's CRM details.

**How did you handle it?**
Search results are filtered specifically for exact name matches. If 0 exact matches are found, `POST` is called. If 1 exact match is found, `PATCH` is called. If 2+ exact matches are returned, `DuplicatePersonError` is thrown to prevent corrupting CRM data.

### Edge Case 3: Missing, Null, or Unresolvable Input Paths & Contact Field Formatting
**What can go wrong?**
Mappings may specify nested keys (e.g. `phone.home` or `user.contact.email`) that do not exist or evaluate to `null` in `inputData.json`. Also, Pipedrive requires `phone` and `email` as array objects (`[{ value: "...", primary: true }]`).

**How did you handle it?**
`getNestedValue` safely navigates dot-notation paths without throwing `TypeError`. Unresolvable or `null` values are omitted from the request payload, and contact fields are formatted strictly to match Pipedrive API specifications.

### Edge Case 4: Missing Environment Variables & API Errors
**What can go wrong?**
Environment variables (`PIPEDRIVE_API_KEY`, `PIPEDRIVE_COMPANY_DOMAIN`) may be unconfigured, or the Pipedrive API may return HTTP errors (e.g., 401 Unauthorized, 429 Rate Limit Exceeded, 500 Internal Server Error).

**How did you handle it?**
Environment variables are validated upfront throwing `ValidationError`. Non-200 HTTP API responses throw `PipedriveApiError` capturing status code and response body.

---

## ✅ Candidate Submission Checklist

- [x] `syncPdPerson()` implemented in `src/index.ts`
- [x] Input data mapped dynamically from `mappings.json`
- [x] Dot-notation `inputKey` paths handled safely (`getNestedValue`)
- [x] Name mapping resolved dynamically for lookup
- [x] Existing person searched (`GET /v1/persons/search`)
- [x] Existing person updated (`PATCH /v1/persons/{id}`)
- [x] Missing person created (`POST /v1/persons`)
- [x] Person ID extracted from Pipedrive search API response
- [x] Function returns resulting `PipedrivePerson` object
- [x] Strict TypeScript types and interfaces defined (0 `any` types)
- [x] Environment configuration validated upfront (`PIPEDRIVE_API_KEY`, `PIPEDRIVE_COMPANY_DOMAIN`)
- [x] API errors and status codes handled cleanly (`PipedriveApiError`)
- [x] Edge cases implemented and documented
- [x] No hard-coded API credentials in source code
- [x] Full automated test suite (25 tests passing in `src/test.ts`)
