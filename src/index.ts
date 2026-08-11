import dotenv from "dotenv";
import type {
  PipedrivePerson,
  MappingConfig,
  PipedriveSearchResponse,
  PipedrivePersonPayload,
  PipedriveApiResponse,
} from "./types/pipedrive";
import defaultInputData from "./mappings/inputData.json";
import defaultMappings from "./mappings/mappings.json";

// Load environment variables from .env file
dotenv.config();

// Custom error classes for clean error handling
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class PipedriveApiError extends Error {
  public statusCode?: number;
  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "PipedriveApiError";
    this.statusCode = statusCode;
  }
}

export class DuplicatePersonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicatePersonError";
  }
}

/**
 * Safely resolves nested property values using dot-notation paths.
 * Example: getNestedValue(data, "phone.home") -> data.phone.home
 */
export const getNestedValue = (
  obj: Record<string, unknown>,
  path: string
): unknown => {
  if (!obj || typeof obj !== "object" || !path) {
    return undefined;
  }
  const keys = path.split(".");
  let current: unknown = obj;

  for (const key of keys) {
    if (current === null || current === undefined || typeof current !== "object") {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }

  return current;
};

/**
 * Normalizes company domain to produce a valid Pipedrive API base URL.
 */
export const getApiBaseUrl = (companyDomain?: string): string => {
  if (!companyDomain || companyDomain.trim() === "" || companyDomain === "your_company_domain_here") {
    return "https://api.pipedrive.com/v1";
  }
  const cleanedDomain = companyDomain.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (cleanedDomain.includes("pipedrive.com")) {
    return `https://${cleanedDomain}/api/v1`;
  }
  return `https://${cleanedDomain}.pipedrive.com/api/v1`;
};

/**
 * Main function to synchronize inputData.json to a Pipedrive Person using mappings.json.
 * Supports optional overrides and custom fetch implementation for thorough integration testing.
 */
export const syncPdPerson = async (
  inputDataOverride?: Record<string, unknown>,
  mappingsOverride?: MappingConfig[],
  customFetch?: typeof fetch
): Promise<PipedrivePerson> => {
  const fetchImpl = customFetch ?? fetch;

  // 1. Validate environment configuration
  const apiKey = process.env.PIPEDRIVE_API_KEY;
  const companyDomain = process.env.PIPEDRIVE_COMPANY_DOMAIN;

  if (!apiKey || apiKey.trim() === "" || apiKey === "your_pipedrive_api_key_here") {
    throw new ValidationError(
      "Missing PIPEDRIVE_API_KEY in environment variables. Please set PIPEDRIVE_API_KEY in .env file."
    );
  }

  if (!companyDomain || companyDomain.trim() === "" || companyDomain === "your_company_domain_here") {
    throw new ValidationError(
      "Missing PIPEDRIVE_COMPANY_DOMAIN in environment variables. Please set PIPEDRIVE_COMPANY_DOMAIN in .env file."
    );
  }

  const baseUrl = getApiBaseUrl(companyDomain);
  const typedMappings = mappingsOverride ?? (defaultMappings as MappingConfig[]);
  const typedInputData = inputDataOverride ?? (defaultInputData as Record<string, unknown>);

  // 2. Find the name mapping dynamically.
  // The name mapping determines the lookup value because the assignment requires existence checks to be performed by name.
  const nameMapping = typedMappings.find((m) => m.pipedriveKey === "name");
  if (!nameMapping) {
    throw new ValidationError(
      "Invalid mapping configuration: No mapping found for pipedriveKey 'name'."
    );
  }

  // 3. Resolve the person's name from inputData (Edge Case 1: Missing/empty name value)
  const rawNameValue = getNestedValue(typedInputData, nameMapping.inputKey);
  if (typeof rawNameValue !== "string" || rawNameValue.trim() === "") {
    throw new ValidationError(
      `Invalid input data: Value for inputKey '${nameMapping.inputKey}' (mapped to Pipedrive 'name') must be a non-empty string.`
    );
  }
  const personName = rawNameValue.trim();

  // 4. Construct Pipedrive payload dynamically based on mappings.json (Edge Case 3: Nested/missing values & type formatting)
  const payload: PipedrivePersonPayload = { name: personName };

  for (const mapping of typedMappings) {
    const val = getNestedValue(typedInputData, mapping.inputKey);

    // Omit null, undefined, or empty string values to prevent invalid API payload fields
    if (val === null || val === undefined || (typeof val === "string" && val.trim() === "")) {
      continue;
    }

    if (mapping.pipedriveKey === "name") {
      payload.name = String(val).trim();
    } else if (mapping.pipedriveKey === "email") {
      const emailStr = String(val).trim();
      payload.email = [{ value: emailStr, primary: true }];
    } else if (mapping.pipedriveKey === "phone") {
      const phoneStr = String(val).trim();
      payload.phone = [{ value: phoneStr, primary: true }];
    } else {
      payload[mapping.pipedriveKey] = val;
    }
  }

  // 5. Search for existing person in Pipedrive by name using official v1 API
  // Official Pipedrive v1 search endpoint: GET /v1/persons/search?term=...&fields=name&exact_match=true&api_token=...
  const searchUrl = `${baseUrl}/persons/search?term=${encodeURIComponent(
    personName
  )}&fields=name&exact_match=true&api_token=${encodeURIComponent(apiKey)}`;

  const searchResponse = await fetchImpl(searchUrl, {
    method: "GET",
    headers: { "Content-Type": "application/json" },
  });

  if (!searchResponse.ok) {
    const errorText = await searchResponse.text();
    throw new PipedriveApiError(
      `Pipedrive search API failed with status ${searchResponse.status}: ${errorText}`,
      searchResponse.status
    );
  }

  const searchResult = (await searchResponse.json()) as PipedriveSearchResponse;
  const items = searchResult.data?.items ?? [];

  // Filter exact matches to handle any API fuzzy returns safely
  const exactMatches = items.filter(
    (item) => item.item?.name?.trim().toLowerCase() === personName.toLowerCase()
  );

  let targetPersonId: number | null = null;

  if (exactMatches.length === 1) {
    targetPersonId = exactMatches[0].item.id;
  } else if (exactMatches.length > 1) {
    // Edge Case 2: Multiple search matches found
    const matchingIds = exactMatches.map((m) => m.item.id).join(", ");
    throw new DuplicatePersonError(
      `Ambiguous search result: Multiple exact matches found for person '${personName}' (IDs: ${matchingIds}). Update aborted to prevent corrupting CRM data.`
    );
  }

  // 6. Update existing Person (PATCH) or Create new Person (POST)
  let apiEndpoint: string;
  let httpMethod: string;

  if (targetPersonId !== null) {
    apiEndpoint = `${baseUrl}/persons/${targetPersonId}?api_token=${encodeURIComponent(apiKey)}`;
    httpMethod = "PATCH";
    console.log(`Updating existing Pipedrive Person (ID: ${targetPersonId}) for '${personName}'...`);
  } else {
    apiEndpoint = `${baseUrl}/persons?api_token=${encodeURIComponent(apiKey)}`;
    httpMethod = "POST";
    console.log(`Creating new Pipedrive Person for '${personName}'...`);
  }

  let syncResponse = await fetchImpl(apiEndpoint, {
    method: httpMethod,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  // Fallback for Pipedrive API v1 servers that reject PATCH with 404 "Unknown method ."
  if (!syncResponse.ok && httpMethod === "PATCH" && syncResponse.status === 404) {
    const errorText = await syncResponse.clone().text();
    if (errorText.includes("Unknown method")) {
      syncResponse = await fetchImpl(apiEndpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
  }

  if (!syncResponse.ok) {
    const errorText = await syncResponse.text();
    throw new PipedriveApiError(
      `Pipedrive ${httpMethod} person API failed with status ${syncResponse.status}: ${errorText}`,
      syncResponse.status
    );
  }

  const syncResult = (await syncResponse.json()) as PipedriveApiResponse<PipedrivePerson>;

  if (!syncResult.success || !syncResult.data) {
    throw new PipedriveApiError(
      `Pipedrive API response indicated failure: ${syncResult.error || "Unknown error"}`
    );
  }

  console.log(`Successfully synchronized Pipedrive Person (ID: ${syncResult.data.id})`);
  return syncResult.data;
};

/**
 * Helper function to delete a Pipedrive Person by name directly from local terminal
 */
export const deletePdPersonByName = async (personName: string): Promise<{ id: number; deleted: boolean }> => {
  const apiKey = process.env.PIPEDRIVE_API_KEY;
  const companyDomain = process.env.PIPEDRIVE_COMPANY_DOMAIN;

  if (!apiKey || apiKey.trim() === "" || apiKey === "your_pipedrive_api_key_here") {
    throw new ValidationError("Missing PIPEDRIVE_API_KEY in environment variables.");
  }

  const baseUrl = getApiBaseUrl(companyDomain);
  const searchUrl = `${baseUrl}/persons/search?term=${encodeURIComponent(
    personName
  )}&fields=name&exact_match=true&api_token=${encodeURIComponent(apiKey)}`;

  const searchResponse = await fetch(searchUrl);
  if (!searchResponse.ok) {
    throw new PipedriveApiError(`Search API failed with status ${searchResponse.status}`, searchResponse.status);
  }

  const searchResult = (await searchResponse.json()) as PipedriveSearchResponse;
  const items = searchResult.data?.items ?? [];
  const exactMatches = items.filter(
    (item) => item.item?.name?.trim().toLowerCase() === personName.trim().toLowerCase()
  );

  if (exactMatches.length === 0) {
    throw new ValidationError(`Person '${personName}' not found in Pipedrive CRM.`);
  }

  const personId = exactMatches[0].item.id;
  const deleteUrl = `${baseUrl}/persons/${personId}?api_token=${encodeURIComponent(apiKey)}`;

  const deleteResponse = await fetch(deleteUrl, { method: "DELETE" });
  if (!deleteResponse.ok) {
    const errorText = await deleteResponse.text();
    throw new PipedriveApiError(`DELETE API failed with status ${deleteResponse.status}: ${errorText}`, deleteResponse.status);
  }

  console.log(`Successfully deleted Pipedrive Person '${personName}' (ID: ${personId})`);
  return { id: personId, deleted: true };
};

// Execute synchronization when script is run directly
if (require.main === module) {
  syncPdPerson()
    .then((person) => {
      console.log("\n=== Synchronized Pipedrive Person Result ===");
      console.log(JSON.stringify(person, null, 2));
    })
    .catch((err) => {
      console.error("\n=== Synchronization Error ===");
      console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
      process.exit(1);
    });
}
