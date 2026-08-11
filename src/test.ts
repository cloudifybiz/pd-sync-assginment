import {
  getNestedValue,
  getApiBaseUrl,
  syncPdPerson,
  ValidationError,
  DuplicatePersonError,
  PipedriveApiError,
} from "./index";
import type { PipedrivePerson, MappingConfig } from "./types/pipedrive";

let passedTests = 0;
let failedTests = 0;

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`✅ PASS: ${testName}`);
    passedTests++;
  } else {
    console.error(`❌ FAIL: ${testName}`);
    failedTests++;
  }
}

async function runTests() {
  console.log("=== Running Comprehensive Pipedrive Synchronization Tests ===\n");

  // Save initial env
  const origKey = process.env.PIPEDRIVE_API_KEY;
  const origDomain = process.env.PIPEDRIVE_COMPANY_DOMAIN;

  try {
    // -------------------------------------------------------------
    // UNIT TESTS: Path Resolution & Domain Utilities
    // -------------------------------------------------------------
    const sampleObj = {
      fullName: "Jason",
      emailAdress: "Jason@email.com",
      phoneNumber: { home: "123-456-7890", work: "098-765-4321" },
      address: { city: "Anytown", zip: "12345" },
      profile: { name: "Nested Name" },
      user: { address: { city: "Metropolis" } },
    };

    assert(getNestedValue(sampleObj, "fullName") === "Jason", "Resolves top-level string key");
    assert(
      getNestedValue(sampleObj, "phoneNumber.home") === "123-456-7890",
      "Resolves 2-level nested dot path (phoneNumber.home)"
    );
    assert(
      getNestedValue(sampleObj, "profile.name") === "Nested Name",
      "Resolves 2-level nested dot path (profile.name)"
    );
    assert(
      getNestedValue(sampleObj, "user.address.city") === "Metropolis",
      "Resolves 3-level nested dot path (user.address.city)"
    );
    assert(
      getNestedValue(sampleObj, "phoneNumber.mobile") === undefined,
      "Returns undefined for missing nested property"
    );
    assert(
      getNestedValue(sampleObj, "address.city.invalid") === undefined,
      "Handles traversal on non-object safely without throwing"
    );

    assert(
      getApiBaseUrl("mycompany") === "https://mycompany.pipedrive.com/api/v1",
      "Normalizes company domain name to API URL"
    );

    // -------------------------------------------------------------
    // INTEGRATION TEST 1: Full Create Flow (Person does not exist)
    // -------------------------------------------------------------
    process.env.PIPEDRIVE_API_KEY = "test_valid_key";
    process.env.PIPEDRIVE_COMPANY_DOMAIN = "testcompany";

    // Custom mappings fixing the inputKey to match inputData.json's "phoneNumber.home"
    const validMappingsForTest: MappingConfig[] = [
      { pipedriveKey: "name", inputKey: "fullName" },
      { pipedriveKey: "email", inputKey: "emailAdress" },
      { pipedriveKey: "phone", inputKey: "phoneNumber.home" },
    ];

    let searchCalled = false;
    let postCalled = false;
    let postBodyCaptured: any = null;

    const mockFetchCreate = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (urlStr.includes("/persons/search")) {
        searchCalled = true;
        assert(urlStr.includes("term=Jason"), "Search URL includes term=Jason");
        assert(urlStr.includes("fields=name"), "Search URL includes fields=name");
        assert(urlStr.includes("exact_match=true"), "Search URL includes exact_match=true");
        return new Response(JSON.stringify({ success: true, data: { items: [] } }), { status: 200 });
      }

      if (urlStr.includes("/persons") && init?.method === "POST") {
        postCalled = true;
        postBodyCaptured = JSON.parse(init.body as string);
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: 101, name: "Jason", phone: postBodyCaptured.phone, email: postBodyCaptured.email },
          }),
          { status: 201 }
        );
      }

      throw new Error(`Unexpected fetch call to ${urlStr}`);
    }) as typeof fetch;

    const resultCreate = await syncPdPerson(undefined, validMappingsForTest, mockFetchCreate);
    assert(searchCalled && postCalled, "Full Create Flow: Called search and then POST create endpoint");
    assert(resultCreate.id === 101, "Full Create Flow: Returns newly created PipedrivePerson object");
    assert(
      postBodyCaptured?.phone?.[0]?.value === "123-456-7890",
      "Full Create Flow: Correctly formatted phone array [{ value, primary: true }]"
    );
    assert(
      postBodyCaptured?.email?.[0]?.value === "Jason@email.com",
      "Full Create Flow: Correctly formatted email array [{ value, primary: true }]"
    );

    // -------------------------------------------------------------
    // INTEGRATION TEST 2: Full Update Flow (Person exists -> PATCH)
    // -------------------------------------------------------------
    let patchCalled = false;
    let patchBodyCaptured: any = null;

    const mockFetchUpdate = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();

      if (urlStr.includes("/persons/search")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              items: [{ result_score: 1, item: { id: 202, name: "Jason" } }],
            },
          }),
          { status: 200 }
        );
      }

      if (urlStr.includes("/persons/202") && init?.method === "PATCH") {
        patchCalled = true;
        patchBodyCaptured = JSON.parse(init.body as string);
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: 202, name: "Jason", email: patchBodyCaptured.email },
          }),
          { status: 200 }
        );
      }

      throw new Error(`Unexpected fetch call to ${urlStr}`);
    }) as typeof fetch;

    const resultUpdate = await syncPdPerson(undefined, validMappingsForTest, mockFetchUpdate);
    assert(patchCalled, "Full Update Flow: Called PATCH update endpoint for existing Person ID 202");
    assert(resultUpdate.id === 202, "Full Update Flow: Returns updated PipedrivePerson object");

    // -------------------------------------------------------------
    // INTEGRATION TEST 3: Missing Environment Variables
    // -------------------------------------------------------------
    delete process.env.PIPEDRIVE_API_KEY;
    try {
      await syncPdPerson(undefined, validMappingsForTest, mockFetchCreate);
      assert(false, "Expected ValidationError for missing PIPEDRIVE_API_KEY");
    } catch (err) {
      assert(
        err instanceof ValidationError && err.message.includes("PIPEDRIVE_API_KEY"),
        "Throws ValidationError when PIPEDRIVE_API_KEY is missing"
      );
    }

    process.env.PIPEDRIVE_API_KEY = "test_valid_key";
    delete process.env.PIPEDRIVE_COMPANY_DOMAIN;
    try {
      await syncPdPerson(undefined, validMappingsForTest, mockFetchCreate);
      assert(false, "Expected ValidationError for missing PIPEDRIVE_COMPANY_DOMAIN");
    } catch (err) {
      assert(
        err instanceof ValidationError && err.message.includes("PIPEDRIVE_COMPANY_DOMAIN"),
        "Throws ValidationError when PIPEDRIVE_COMPANY_DOMAIN is missing"
      );
    }
    process.env.PIPEDRIVE_COMPANY_DOMAIN = "testcompany";

    // -------------------------------------------------------------
    // INTEGRATION TEST 4: Edge Case 1 - Missing Name Mapping / Empty Name
    // -------------------------------------------------------------
    const invalidMappings: MappingConfig[] = [{ pipedriveKey: "email", inputKey: "emailAdress" }];
    try {
      await syncPdPerson(undefined, invalidMappings, mockFetchCreate);
      assert(false, "Edge Case 1: Expected error for missing 'name' mapping");
    } catch (err) {
      assert(
        err instanceof ValidationError && err.message.includes("No mapping found for pipedriveKey 'name'"),
        "Edge Case 1: Correctly throws ValidationError when name mapping is missing"
      );
    }

    const emptyNameInput = { fullName: "   " };
    try {
      await syncPdPerson(emptyNameInput, undefined, mockFetchCreate);
      assert(false, "Edge Case 1: Expected error for empty name input");
    } catch (err) {
      assert(
        err instanceof ValidationError && err.message.includes("must be a non-empty string"),
        "Edge Case 1: Correctly throws ValidationError when name value is whitespace/empty"
      );
    }

    // -------------------------------------------------------------
    // INTEGRATION TEST 5: Edge Case 2 - Ambiguous Multiple Search Matches
    // -------------------------------------------------------------
    const mockFetchMultiple = (async (url: string | URL | Request) => {
      if (url.toString().includes("/persons/search")) {
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              items: [
                { result_score: 1, item: { id: 301, name: "Jason" } },
                { result_score: 1, item: { id: 302, name: "Jason" } },
              ],
            },
          }),
          { status: 200 }
        );
      }
      throw new Error("Unexpected call");
    }) as typeof fetch;

    try {
      await syncPdPerson(undefined, validMappingsForTest, mockFetchMultiple);
      assert(false, "Edge Case 2: Expected DuplicatePersonError for multiple matches");
    } catch (err) {
      assert(
        err instanceof DuplicatePersonError && err.message.includes("Ambiguous search result"),
        "Edge Case 2: Correctly throws DuplicatePersonError on ambiguous duplicate search results"
      );
    }

    // -------------------------------------------------------------
    // INTEGRATION TEST 6: Edge Case 4 - API Error Status Code (500)
    // -------------------------------------------------------------
    const mockFetch500 = (async (url: string | URL | Request) => {
      if (url.toString().includes("/persons/search")) {
        return new Response("Internal Server Error", { status: 500, statusText: "Internal Server Error" });
      }
      throw new Error("Unexpected call");
    }) as typeof fetch;

    try {
      await syncPdPerson(undefined, validMappingsForTest, mockFetch500);
      assert(false, "Edge Case 4: Expected PipedriveApiError on 500 status");
    } catch (err) {
      assert(
        err instanceof PipedriveApiError && err.statusCode === 500,
        "Edge Case 4: Correctly captures status 500 in PipedriveApiError"
      );
    }

    // -------------------------------------------------------------
    // INTEGRATION TEST 7: Custom Dynamic Mapping Support
    // -------------------------------------------------------------
    const customInput = {
      profile: { displayName: "Sarah Connor" },
      contact: { mail: "sarah@sky.net" },
    };
    const customMap: MappingConfig[] = [
      { pipedriveKey: "name", inputKey: "profile.displayName" },
      { pipedriveKey: "email", inputKey: "contact.mail" },
    ];

    let customPostCaptured: any = null;
    const mockFetchCustom = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = url.toString();
      if (urlStr.includes("/persons/search")) {
        assert(urlStr.includes("term=Sarah%20Connor"), "Custom Mapping: Searches term=Sarah Connor");
        return new Response(JSON.stringify({ success: true, data: { items: [] } }), { status: 200 });
      }
      if (urlStr.includes("/persons") && init?.method === "POST") {
        customPostCaptured = JSON.parse(init.body as string);
        return new Response(
          JSON.stringify({
            success: true,
            data: { id: 505, name: "Sarah Connor", email: customPostCaptured.email },
          }),
          { status: 201 }
        );
      }
      throw new Error(`Unexpected call to ${urlStr}`);
    }) as typeof fetch;

    const customResult = await syncPdPerson(customInput, customMap, mockFetchCustom);
    assert(customResult.id === 505, "Custom Dynamic Mapping: Synchronizes using nested custom paths");
    assert(
      customPostCaptured?.email?.[0]?.value === "sarah@sky.net",
      "Custom Dynamic Mapping: Correctly mapped contact.mail -> email"
    );

  } finally {
    // Restore original env
    process.env.PIPEDRIVE_API_KEY = origKey;
    process.env.PIPEDRIVE_COMPANY_DOMAIN = origDomain;
  }

  console.log(`\nTest Summary: ${passedTests} passed, ${failedTests} failed.`);
  if (failedTests > 0) {
    process.exit(1);
  }
}

runTests();
