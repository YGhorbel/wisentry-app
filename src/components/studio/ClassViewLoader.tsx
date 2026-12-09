import { connection } from "next/server";
import { ClassViewSync } from "./class-view";

/** Reads DEPLOY_ENV per request (never at build time) and tells the client whether to read the project's class view. */
export async function ClassViewLoader() {
  await connection();
  return <ClassViewSync live={process.env.DEPLOY_ENV === "development"} />;
}
