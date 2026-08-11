import { deletePdPersonByName } from "./index";

const nameToDelete = process.argv[2];

if (!nameToDelete) {
  console.error("Usage: npx ts-node src/delete.ts \"Person Name\"");
  console.error("Example: npx ts-node src/delete.ts \"Robert Chen\"");
  process.exit(1);
}

deletePdPersonByName(nameToDelete)
  .then((res) => {
    console.log(`Successfully deleted Person (ID: ${res.id}) from Pipedrive.`);
  })
  .catch((err) => {
    console.error(`Delete Error: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
