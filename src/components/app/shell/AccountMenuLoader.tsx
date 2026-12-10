import { connection } from "next/server";
import { signInConfigured } from "@/server/auth/mode";
import { AccountMenu } from "./AccountMenu";

/** Reads the sign-in mode per request (a built image follows its runtime env), so Sign out shows only when a real sign-in is set up. */
export async function AccountMenuLoader() {
  await connection();
  return <AccountMenu signOut={signInConfigured(process.env)} />;
}
