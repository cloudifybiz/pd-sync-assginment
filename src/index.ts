import dotenv from "dotenv";
import type { PipedrivePerson } from "./types/pipedrive";
import inputData from "./mappings/inputData.json";
import mappings from "./mappings/mappings.json";

// Load environment variables from .env file
dotenv.config();

// Get API key and company domain from environment variables
const apiKey = process.env.PIPEDRIVE_API_KEY;
const companyDomain = process.env.PIPEDRIVE_COMPANY_DOMAIN;

interface Mapping {
  pipedriveKey: string;
  inputKey: string;
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
  additional_data?: any;
}

interface PersonSearchResult {
  items: Array<{
    item: PipedrivePerson;
  }>;
}

const getNestedValue = (obj: any, path: string): any => {
  return path.split('.').reduce((current, key) => current?.[key], obj);
};

const buildApiUrl = (endpoint: string): string => {
  if (!companyDomain) throw new Error("PIPEDRIVE_COMPANY_DOMAIN is not defined");
  if (!apiKey) throw new Error("PIPEDRIVE_API_KEY is not defined");
  return `https://${companyDomain}.pipedrive.com/api/v1${endpoint}`;
};

const makeApiRequest = async <T>(url: string, options: RequestInit = {}): Promise<T> => {
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Pipedrive API error (${response.status}): ${errorBody}`);
  }

  const data = await response.json() as ApiResponse<any>;
  if (!data.success) {
    throw new Error(`API returned success: false - ${JSON.stringify(data)}`);
  }

  return data as T;
};

const searchPersonByName = async (name: string): Promise<PipedrivePerson | null> => {
  const searchUrl = buildApiUrl(`/persons/search?term=${encodeURIComponent(name)}&fields=name&exact_match=true&api_token=${apiKey}`);
  
  try {
    const result = await makeApiRequest<ApiResponse<PersonSearchResult>>(searchUrl);
    
    if (result.data?.items && result.data.items.length > 0) {
      return result.data.items[0].item;
    }
    return null;
  } catch (error) {
    if (error instanceof Error && error.message.includes('404')) {
      return null;
    }
    throw error;
  }
};

const mapInputDataToPipedrive = (mappings: Mapping[], inputData: any): Record<string, any> => {
  const mappedData: Record<string, any> = {};

  for (const mapping of mappings) {
    const value = getNestedValue(inputData, mapping.inputKey);
    
    if (value !== undefined && value !== null && value !== '') {
      if (mapping.pipedriveKey === 'email' || mapping.pipedriveKey === 'phone') {
        mappedData[mapping.pipedriveKey] = [{ value, primary: true }];
      } else {
        mappedData[mapping.pipedriveKey] = value;
      }
    }
  }

  return mappedData;
};

const createPerson = async (personData: Record<string, any>): Promise<PipedrivePerson> => {
  const createUrl = buildApiUrl(`/persons?api_token=${apiKey}`);
  
  const result = await makeApiRequest<ApiResponse<PipedrivePerson>>(createUrl, {
    method: 'POST',
    body: JSON.stringify(personData),
  });

  return result.data;
};

const updatePerson = async (personId: number, personData: Record<string, any>): Promise<PipedrivePerson> => {
  const updateUrl = buildApiUrl(`/persons/${personId}?api_token=${apiKey}`);
  
  const result = await makeApiRequest<ApiResponse<PipedrivePerson>>(updateUrl, {
    method: 'PUT',
    body: JSON.stringify(personData),
  });

  return result.data;
};

const syncPdPerson = async (): Promise<PipedrivePerson> => {
  try {
    if (!apiKey || !companyDomain) {
      throw new Error("Missing required environment variables: PIPEDRIVE_API_KEY or PIPEDRIVE_COMPANY_DOMAIN");
    }

    const nameMapping = mappings.find((m) => m.pipedriveKey === 'name');
    if (!nameMapping) {
      throw new Error("No mapping found for 'name' field. Cannot identify person.");
    }

    const nameValue = getNestedValue(inputData, nameMapping.inputKey);
    if (!nameValue || typeof nameValue !== 'string' || nameValue.trim() === '') {
      throw new Error(`Invalid or missing name value at path '${nameMapping.inputKey}' in inputData`);
    }

    const mappedData = mapInputDataToPipedrive(mappings, inputData);

    if (Object.keys(mappedData).length === 0) {
      throw new Error("No valid data to sync after mapping");
    }

    const existingPerson = await searchPersonByName(nameValue);

    let person: PipedrivePerson;
    
    if (existingPerson) {
      console.log(`Person found with ID ${existingPerson.id}. Updating...`);
      person = await updatePerson(existingPerson.id, mappedData);
      console.log(`Person updated successfully: ${person.name}`);
    } else {
      console.log(`Person not found. Creating new person...`);
      person = await createPerson(mappedData);
      console.log(`Person created successfully: ${person.name} (ID: ${person.id})`);
    }

    return person;
  } catch (error) {
    if (error instanceof Error) {
      console.error(`Error syncing person: ${error.message}`);
      throw error;
    }
    throw new Error(`Unknown error occurred: ${error}`);
  }
};

syncPdPerson()
  .then((person) => {
    console.log('\nFinal Person Data:');
    console.log(JSON.stringify(person, null, 2));
  })
  .catch((error) => {
    console.error('\nFailed to sync person:', error.message);
    process.exit(1);
  });
