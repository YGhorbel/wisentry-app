import type { App, Environment } from "aws-cdk-lib";
import { BaseStack } from "./base-stack.js";
import { DnsStack } from "./dns-stack.js";
import { WebStack } from "./web-stack.js";

export function buildApp(app: App, env: Environment) {
  const imageTag = String(app.node.tryGetContext("imageTag") ?? "bootstrap");
  const dns = new DnsStack(app, "WisentryDns", { env });
  const base = new BaseStack(app, "WisentryBase", { env });
  const web = new WebStack(app, "WisentryWeb", { env, base, zone: dns.zone, imageTag });
  return { dns, base, web };
}
