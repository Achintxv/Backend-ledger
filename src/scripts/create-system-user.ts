import { connectToDB, disconnectDB } from "../config/db";
import { AccountModel } from "../models/account.model";
import { UserModel } from "../models/user.model";
import { registerSchema } from "../schemas";

/**
 * npm run seed:system -- admin@bank.com 'a-strong-password'
 * Creates a system user (the source of all money) and its account. Not reachable through the public API.
 */
async function main(): Promise<void> {
  const [email, password] = process.argv.slice(2);
  const input = registerSchema.parse({ name: "System", email, password });

  await connectToDB();
  const user = await UserModel.create({ ...input, systemUser: true });
  const account = await AccountModel.create({ user: user._id });
  console.log(`System user created: ${user.email}`);
  console.log(`System account id:   ${account._id.toString()}`);
  await disconnectDB();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
