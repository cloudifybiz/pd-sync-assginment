import { syncPdPerson, ValidationError } from "./index";
import type { MappingConfig } from "./types/pipedrive";

const personName = process.argv[2];
const newEmail = process.argv[3];
const newPhone = process.argv[4];

if (!personName) {
  console.error("Usage: npm run update \"Person Name\" [newEmail] [newPhone]");
  console.error("Example: npm run update \"Jason\" \"jason.new@email.com\" \"123-456-7890\"");
  process.exit(1);
}

const customInput: Record<string, unknown> = {
  fullName: personName,
};

if (newEmail) {
  customInput.emailAdress = newEmail;
}

if (newPhone) {
  customInput.phoneNumber = { home: newPhone };
}

const customMappings: MappingConfig[] = [
  { pipedriveKey: "name", inputKey: "fullName" },
];

if (newEmail) {
  customMappings.push({ pipedriveKey: "email", inputKey: "emailAdress" });
}

if (newPhone) {
  customMappings.push({ pipedriveKey: "phone", inputKey: "phoneNumber.home" });
}

console.log(`Updating '${personName}' from CLI...`);

syncPdPerson(customInput, customMappings)
  .then((person) => {
    console.log(`\nSuccessfully updated Pipedrive Person '${person.name}' (ID: ${person.id})`);
    if (newEmail) console.log(`- Email set to: ${newEmail}`);
    if (newPhone) console.log(`- Phone set to: ${newPhone}`);
  })
  .catch((err) => {
    console.error(`\nUpdate Error: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
