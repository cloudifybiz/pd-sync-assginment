import dotenv from "dotenv";
import type { PipedrivePerson } from "./types/pipedrive";
import inputData from "./mappings/inputData.json";
import mappings from "./mappings/mappings.json";

dotenv.config();

const apiKey = process.env.PIPEDRIVE_API_KEY;
const companyDomain = process.env.PIPEDRIVE_COMPANY_DOMAIN;

// Types 
interface Mapping {
  pipedriveKey: string;
  inputKey: string;
}

interface PipedriveSearchResponse {
  success: boolean;
  data: {
    items: Array<{
      result_score: number;
      item: PipedrivePerson;
    }>;
  } | null;
}

interface PipedrivePersonResponse {
  success: boolean;
  data: PipedrivePerson | null;
}

// Helpers

function getNestedValue(obj: Record<string, any>, path: string): any {
  return path.split(".").reduce((current, key) => {
    if (current === null || current === undefined) return undefined;
    return current[key];
  }, obj);
}

// Checking credentials 

function validateEnv(): { apiKey: string; companyDomain: string } {
  if (!apiKey || !companyDomain) {
    throw new Error(
      "Missing required environment variables: PIPEDRIVE_API_KEY and/or PIPEDRIVE_COMPANY_DOMAIN. " +
        "Please check your .env file."
    );
  }
  return { apiKey, companyDomain };
}

function buildPersonPayload(
  input: Record<string, any>,
  mappingList: Mapping[]
): Record<string, any> {
  const payload: Record<string, any> = {};

  for (const mapping of mappingList) {
    const value = getNestedValue(input, mapping.inputKey);

    if (value === undefined || value === null) {
      console.warn(
        `[buildPersonPayload] Warning: inputKey "${mapping.inputKey}" resolved to ${value}. ` +
          `Skipping field "${mapping.pipedriveKey}".`
      );
      continue;
    }

    payload[mapping.pipedriveKey] = value;
  }

  return payload;
}

function resolvePersonName(
  input: Record<string, any>,
  mappingList: Mapping[]
): string {
  const nameMapping = mappingList.find((m) => m.pipedriveKey === "name");

  if (!nameMapping) {
    throw new Error(
      'No mapping found for pipedriveKey "name". ' +
        "A name mapping is required to search for existing persons."
    );
  }

  const name = getNestedValue(input, nameMapping.inputKey);

  if (!name || typeof name !== "string" || name.trim() === "") {
    throw new Error(
      `The name value resolved from inputKey "${nameMapping.inputKey}" is empty or invalid. ` +
        "A valid name is required."
    );
  }

  return name.trim();
}

// Finding person by name

async function findPersonByName(
  name: string,
  env: { apiKey: string; companyDomain: string }
): Promise<PipedrivePerson | null> {
  const url =
    `https://${env.companyDomain}.pipedrive.com/api/v1/persons/search` +
    `?term=${encodeURIComponent(name)}&fields=name&exact_match=true&api_token=${env.apiKey}`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(
      `Pipedrive search API returned ${response.status} ${response.statusText} ` +
        `while searching for person "${name}".`
    );
  }

  const json: PipedriveSearchResponse = await response.json();

  if (!json.success) {
    throw new Error(
      `Pipedrive search API responded with success=false for name "${name}".`
    );
  }

  const items = json.data?.items ?? [];
  if (items.length === 0) return null;

  return items[0].item;
}

// Updating person

async function updatePerson(
  personId: number,
  payload: Record<string, any>,
  env: { apiKey: string; companyDomain: string }
): Promise<PipedrivePerson> {
  const url = `https://${env.companyDomain}.pipedrive.com/api/v1/persons/${personId}?api_token=${env.apiKey}`;

  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(
      `Pipedrive update API returned ${response.status} ${response.statusText} ` +
        `while updating person ID ${personId}.`
    );
  }

  const json: PipedrivePersonResponse = await response.json();

  if (!json.success || !json.data) {
    throw new Error(
      `Pipedrive update API responded with success=false for person ID ${personId}.`
    );
  }

  return json.data;
}

// Creating person

async function createPerson(
  payload: Record<string, any>,
  env: { apiKey: string; companyDomain: string }
): Promise<PipedrivePerson> {
  const url = `https://${env.companyDomain}.pipedrive.com/api/v1/persons?api_token=${env.apiKey}`;

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(
      `Pipedrive create API returned ${response.status} ${response.statusText} ` +
        `while creating a new person.`
    );
  }

  const json: PipedrivePersonResponse = await response.json();

  if (!json.success || !json.data) {
    throw new Error(
      "Pipedrive create API responded with success=false when creating a new person."
    );
  }

  return json.data;
}

// Main Function 

const syncPdPerson = async (): Promise<PipedrivePerson> => {
  const env = validateEnv();

  const personName = resolvePersonName(
    inputData as Record<string, any>,
    mappings as Mapping[]
  );

  const payload = buildPersonPayload(
    inputData as Record<string, any>,
    mappings as Mapping[]
  );

  console.log(`[syncPdPerson] Resolved name: "${personName}"`);
  console.log("[syncPdPerson] Built payload:", payload);

  const existingPerson = await findPersonByName(personName, env);

  let result: PipedrivePerson;

  if (existingPerson) {
    console.log(
      `[syncPdPerson] Person found (ID: ${existingPerson.id}). Updating...`
    );
    result = await updatePerson(existingPerson.id, payload, env);
    console.log(`[syncPdPerson] Person updated successfully.`);
  } else {
    console.log(
      `[syncPdPerson] Person not found. Creating new person...`
    );
    result = await createPerson(payload, env);
    console.log(
      `[syncPdPerson] Person created successfully (ID: ${result.id}).`
    );
  }

  console.log("[syncPdPerson] Final Pipedrive person:", result);
  return result;
};

syncPdPerson()
  .then((person) => {
    console.log("\n✅ Sync complete:", person);
  })
  .catch((err: Error) => {
    console.error("\n❌ Sync failed:", err.message);
    process.exit(1);
  });