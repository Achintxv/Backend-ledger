import { connectToDB, disconnectDB } from "../config/db";
import { reconcile } from "../services/reconciliation.service";

/** npm run reconcile  ->  exits with code 1 if the ledger and cached balances disagree. */
async function main(): Promise<void> {
  await connectToDB();
  const report = await reconcile();
  console.log(JSON.stringify(report, null, 2));
  await disconnectDB();
  process.exit(report.balanced && report.mismatches.length === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
