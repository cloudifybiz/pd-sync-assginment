import dotenv from "dotenv";
import type { PipedrivePerson, PipedriveContactInfo } from "./types/pipedrive";
import inputData from "./mappings/inputData.json";
import mappings from "./mappings/mappings.json";

dotenv.config();

const apiKey = process.env.PIPEDRIVE_API_KEY;
const companyDomain = process.env.PIPEDRIVE_COMPANY_DOMAIN;

interface FieldMapping {
  pipedriveKey: string;
  inputKey: string;
}

interface PipedriveApiResponse<T> {
  success: boolean;
  data: T;
}

interface PipedriveSearchResponse {
  success: boolean;
  data: {
    items: Array<{
      item: PipedrivePerson;
      result_score: number;
    }>;
  };
}

interface PipedriveRequestOptions {
  method: "GET" | "POST" | "PATCH";
  endpoint: string;
  params?: URLSearchParams;
  body?: Record<string, unknown>;
}

class PipedriveApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly endpoint: string,
    public readonly responseBody: string
  ) {
    super(`Pipedrive API error [${statusCode}] at ${endpoint}: ${responseBody}`);
    this.name = "PipedriveApiError";
  }
}

const RATE_LIMIT_RETRY_DELAY_MS = 2000;

function getValueByPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((current, segment) => {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[segment];
  }, obj);
}

function validateMappingsForDuplicates(fieldMap: FieldMapping[]): void {
  const seen = new Map<string, number>();

  for (const { pipedriveKey } of fieldMap) {
    seen.set(pipedriveKey, (seen.get(pipedriveKey) ?? 0) + 1);
  }

  const duplicates = [...seen.entries()]
    .filter(([, count]) => count > 1)
    .map(([key, count]) => `"${key}" (appears ${count} times)`);

  if (duplicates.length > 0) {
    throw new Error(
      `Duplicate pipedriveKey(s) found in mappings: ${duplicates.join(", ")}. ` +
        "Each pipedriveKey must be unique to avoid silent data overwrites."
    );
  }
}

/**
 * Builds a Pipedrive-compatible person payload from the field mappings.
 * Handles email/phone normalization to the plural API v2 format (emails/phones)
 * which expects arrays of { value, primary, label } objects.
 */
function buildPersonPayload(
  data: Record<string, unknown>,
  fieldMap: FieldMapping[]
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  for (const { pipedriveKey, inputKey } of fieldMap) {
    const value = getValueByPath(data, inputKey);

    if (value === undefined || value === null || value === "") {
      console.warn(
        `Skipping mapping "${inputKey}" -> "${pipedriveKey}": ` +
          (value === undefined ? `path "${inputKey}" not found in input data` : "empty value")
      );
      continue;
    }

    // Pipedrive API v2 requires plural field names for contact info
    const isEmail = pipedriveKey === "email" || pipedriveKey === "emails";
    const isPhone = pipedriveKey === "phone" || pipedriveKey === "phones";

    if (isEmail || isPhone) {
      const contactEntry: PipedriveContactInfo = {
        value: String(value),
        primary: true,
        label: isEmail ? "work" : "home",
      };
      payload[isEmail ? "emails" : "phones"] = [contactEntry];
    } else {
      payload[pipedriveKey] = value;
    }
  }

  return payload;
}

function apiUrl(path: string): string {
  return `https://${companyDomain}.pipedrive.com/api/v2${path}`;
}

function apiHeaders(): Record<string, string> {
  return {
    "x-api-token": apiKey!,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sends an HTTP request to the Pipedrive API v2.
 * Automatically retries once on 429 (rate limit) after a delay.
 */
async function pipedriveRequest<T>(options: PipedriveRequestOptions): Promise<T> {
  const { method, endpoint, params, body } = options;
  const label = `${method} ${endpoint}`;

  let url = apiUrl(endpoint);
  if (params) {
    url += `?${params.toString()}`;
  }

  const fetchOptions: RequestInit = {
    method,
    headers: apiHeaders(),
  };
  if (body) {
    fetchOptions.body = JSON.stringify(body);
  }

  let response = await fetch(url, fetchOptions);

  if (response.status === 429) {
    console.warn(`Rate-limited on ${label}, retrying in ${RATE_LIMIT_RETRY_DELAY_MS}ms...`);
    await sleep(RATE_LIMIT_RETRY_DELAY_MS);
    response = await fetch(url, fetchOptions);
  }

  if (!response.ok) {
    const responseBody = await response.text();
    throw new PipedriveApiError(response.status, label, responseBody);
  }

  return (await response.json()) as T;
}

/**
 * Searches for a person by name using exact case-insensitive matching.
 * The Pipedrive search API can return partial matches (e.g. "Jason Roy" for "Jason"),
 * so we filter results client-side to ensure only a full name match is returned.
 */
async function searchPersonByName(name: string): Promise<PipedrivePerson | null> {
  const params = new URLSearchParams({
    term: name,
    exact_match: "true",
    fields: "name",
  });

  console.log(`Searching for person: "${name}"`);

  const result = await pipedriveRequest<PipedriveSearchResponse>({
    method: "GET",
    endpoint: "/persons/search",
    params,
  });

  if (!result.success || !result.data?.items?.length) {
    console.log(`No person found with name: "${name}"`);
    return null;
  }

  const normalizedSearch = name.trim().toLowerCase();
  const exactMatch = result.data.items.find(
    ({ item }) => item.name.trim().toLowerCase() === normalizedSearch
  );

  if (exactMatch) {
    console.log(`Found existing person: id=${exactMatch.item.id}`);
    return exactMatch.item;
  }

  const partialNames = result.data.items.map(({ item }) => item.name);
  console.log(
    `Search returned ${partialNames.length} result(s) but no exact match for "${name}": [${partialNames.join(", ")}]`
  );
  return null;
}

async function createPerson(payload: Record<string, unknown>): Promise<PipedrivePerson> {
  console.log("Creating new person...");

  const result = await pipedriveRequest<PipedriveApiResponse<PipedrivePerson>>({
    method: "POST",
    endpoint: "/persons",
    body: payload,
  });

  if (!result.success || !result.data) {
    throw new Error(`Failed to create person: ${JSON.stringify(result)}`);
  }

  console.log(`Person created: id=${result.data.id}`);
  return result.data;
}

async function updatePerson(id: number, payload: Record<string, unknown>): Promise<PipedrivePerson> {
  console.log(`Updating person id=${id}...`);

  const result = await pipedriveRequest<PipedriveApiResponse<PipedrivePerson>>({
    method: "PATCH",
    endpoint: `/persons/${id}`,
    body: payload,
  });

  if (!result.success || !result.data) {
    throw new Error(`Failed to update person: ${JSON.stringify(result)}`);
  }

  console.log(`Person updated: id=${result.data.id}`);
  return result.data;
}

const syncPdPerson = async (): Promise<PipedrivePerson> => {
  if (!apiKey) {
    throw new Error("Missing PIPEDRIVE_API_KEY. Please set it in your .env file.");
  }
  if (!companyDomain) {
    throw new Error("Missing PIPEDRIVE_COMPANY_DOMAIN. Please set it in your .env file.");
  }

  const typedMappings: FieldMapping[] = mappings as FieldMapping[];
  validateMappingsForDuplicates(typedMappings);

  const payload = buildPersonPayload(inputData as Record<string, unknown>, typedMappings);
  console.log("Mapped payload:", JSON.stringify(payload, null, 2));

  if (Object.keys(payload).length === 0) {
    throw new Error(
      "No valid fields available to sync. All mappings resolved to undefined, null, or empty values."
    );
  }

  const nameMapping = typedMappings.find((m) => m.pipedriveKey === "name");
  if (!nameMapping) {
    throw new Error('No mapping found for pipedriveKey "name". Cannot search without a name field.');
  }

  const personName = getValueByPath(inputData as Record<string, unknown>, nameMapping.inputKey);
  if (typeof personName !== "string" || personName.trim() === "") {
    throw new Error(
      `The "name" input key "${nameMapping.inputKey}" resolved to: ${JSON.stringify(personName)}. ` +
        "A non-empty string is required."
    );
  }

  const trimmedName = personName.trim();

  try {
    const existingPerson = await searchPersonByName(trimmedName);

    if (existingPerson) {
      return await updatePerson(existingPerson.id, payload);
    }
    return await createPerson(payload);
  } catch (error) {
    if (error instanceof PipedriveApiError) {
      console.error(
        `Pipedrive API error [${error.statusCode}] at ${error.endpoint}: ${error.responseBody}`
      );

      if (error.statusCode === 401) {
        console.error("Hint: Your API key may be invalid or expired.");
      } else if (error.statusCode === 403) {
        console.error("Hint: Your API token may lack the required permissions.");
      } else if (error.statusCode === 429) {
        console.error("Hint: Rate limit exceeded even after retry. Wait and try again.");
      }
    } else if (error instanceof Error) {
      console.error(`Unexpected error: ${error.message}`);
    }

    throw error;
  }
};

(async () => {
  try {
    const pipedrivePerson = await syncPdPerson();
    console.log("\nSync complete. Person data:");
    console.log(JSON.stringify(pipedrivePerson, null, 2));
  } catch {
    console.error("\nSync failed.");
    process.exit(1);
  }
})();
