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

type InputData = Record<string, unknown>;

interface PersonPayload {
  name?: string;
  email?: PipedriveContactInfo[];
  phone?: PipedriveContactInfo[];
  [key: string]: unknown;
}

function getNestedValue(obj: InputData, path: string): unknown {
  if (!path || typeof path !== "string") {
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
}

function formatContactField(value: unknown, label: string): PipedriveContactInfo[] | undefined {
  if (!value || (typeof value === "string" && value.trim() === "")) {
    return undefined;
  }

  return [
    {
      value: String(value),
      primary: true,
      label: label,
    },
  ];
}

function buildPersonPayload(data: InputData, fieldMappings: FieldMapping[]): PersonPayload {
  const payload: PersonPayload = {};

  for (const mapping of fieldMappings) {
    const { pipedriveKey, inputKey } = mapping;
    const value = getNestedValue(data, inputKey);

    if (value === undefined || value === null) {
      console.log(`Skipping "${pipedriveKey}": No value found at path "${inputKey}"`);
      continue;
    }

    if (pipedriveKey === "email") {
      const formatted = formatContactField(value, "work");
      if (formatted) {
        payload.email = formatted;
      }
    } else if (pipedriveKey === "phone") {
      const pathParts = inputKey.split(".");
      const label = pathParts.length > 1 ? pathParts[pathParts.length - 1] : "primary";
      const formatted = formatContactField(value, label);
      if (formatted) {
        payload.phone = formatted;
      }
    } else {
      payload[pipedriveKey] = value;
    }
  }

  return payload;
}

function getBaseUrl(): string {
  if (!companyDomain) {
    throw new Error("Missing PIPEDRIVE_COMPANY_DOMAIN environment variable");
  }
  return `https://${companyDomain}.pipedrive.com/api/v1`;
}

function validateConfig(): void {
  if (!apiKey) {
    throw new Error(
      "Missing PIPEDRIVE_API_KEY environment variable. " +
      "Please add it to your .env file. See: https://pipedrive.readme.io/docs/how-to-find-the-api-token"
    );
  }
  if (!companyDomain) {
    throw new Error(
      "Missing PIPEDRIVE_COMPANY_DOMAIN environment variable. " +
      "Please add your company subdomain to .env (e.g., PIPEDRIVE_COMPANY_DOMAIN=mycompany)"
    );
  }
}

async function searchPersonByName(name: string): Promise<PipedrivePerson | null> {
  const baseUrl = getBaseUrl();
  const searchUrl = `${baseUrl}/persons/search?term=${encodeURIComponent(name)}&exact_match=true&api_token=${apiKey}`;

  console.log(`Searching for person with name: "${name}"`);

  const response = await fetch(searchUrl, {
    method: "GET",
    headers: {
      "Accept": "application/json",
    },
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Pipedrive API search failed with status ${response.status}: ${errorBody}`
    );
  }

  const result = await response.json();

  if (result.data?.items && result.data.items.length > 0) {
    const personItem = result.data.items[0].item;
    console.log(`Found existing person with ID: ${personItem.id}`);
    return personItem as PipedrivePerson;
  }

  console.log("No existing person found");
  return null;
}

async function createPerson(payload: PersonPayload): Promise<PipedrivePerson> {
  const baseUrl = getBaseUrl();
  const createUrl = `${baseUrl}/persons?api_token=${apiKey}`;

  console.log("Creating new person in Pipedrive...");

  const response = await fetch(createUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Pipedrive API create failed with status ${response.status}: ${errorBody}`
    );
  }

  const result = await response.json();

  if (!result.success) {
    throw new Error(`Pipedrive API create failed: ${result.error || "Unknown error"}`);
  }

  console.log(`Successfully created person with ID: ${result.data.id}`);
  return result.data as PipedrivePerson;
}

async function updatePerson(personId: number, payload: PersonPayload): Promise<PipedrivePerson> {
  const baseUrl = getBaseUrl();
  const updateUrl = `${baseUrl}/persons/${personId}?api_token=${apiKey}`;

  console.log(`Updating person with ID: ${personId}`);

  const response = await fetch(updateUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Pipedrive API update failed with status ${response.status}: ${errorBody}`
    );
  }

  const result = await response.json();

  if (!result.success) {
    throw new Error(`Pipedrive API update failed: ${result.error || "Unknown error"}`);
  }

  console.log(`Successfully updated person with ID: ${result.data.id}`);
  return result.data as PipedrivePerson;
}

const syncPdPerson = async (): Promise<PipedrivePerson> => {
  try {
    console.log("Starting Pipedrive person sync...\n");

    validateConfig();
    console.log("Configuration validated\n");

    console.log("Building person payload from input data:");
    const payload = buildPersonPayload(inputData as InputData, mappings as FieldMapping[]);
    console.log("\nFinal payload:", JSON.stringify(payload, null, 2), "\n");

    if (!payload.name || (typeof payload.name === "string" && payload.name.trim() === "")) {
      throw new Error(
        "Name field is required but not found in payload. " +
        "Ensure mappings.json includes a mapping with pipedriveKey: 'name'"
      );
    }

    const existingPerson = await searchPersonByName(payload.name as string);

    let resultPerson: PipedrivePerson;

    if (existingPerson) {
      resultPerson = await updatePerson(existingPerson.id, payload);
    } else {
      resultPerson = await createPerson(payload);
    }

    console.log("\nSync completed successfully!");
    return resultPerson;
  } catch (error) {
    console.error("\nSync failed with error:");

    if (error instanceof Error) {
      console.error(`   Message: ${error.message}`);

      if (error.message.includes("401")) {
        console.error("   Hint: Your API key may be invalid or expired");
      } else if (error.message.includes("403")) {
        console.error("   Hint: You may not have permission for this operation");
      } else if (error.message.includes("429")) {
        console.error("   Hint: Rate limit exceeded. Please wait and try again");
      }
    } else {
      console.error(`   Unknown error: ${error}`);
    }

    throw error;
  }
};

syncPdPerson()
  .then((person) => {
    console.log("\nFinal Person Object:");
    console.log(JSON.stringify(person, null, 2));
  })
  .catch((error) => {
    console.error("\nFatal error during sync:", error.message);
    process.exit(1);
  });
