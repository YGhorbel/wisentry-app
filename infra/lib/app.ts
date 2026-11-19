import type { App, Environment } from "aws-cdk-lib";
import { AuthStack } from "./auth-stack.js";
import { BaseStack } from "./base-stack.js";
import { DnsStack } from "./dns-stack.js";
import { EvalStack } from "./eval-stack.js";
import { LogsStack } from "./logs-stack.js";
import { WebStack } from "./web-stack.js";

export function buildApp(app: App, env: Environment) {
  const imageTag = String(app.node.tryGetContext("imageTag") ?? "bootstrap");
  const dns = new DnsStack(app, "WisentryDns", { env });
  const base = new BaseStack(app, "WisentryBase", { env });
  const web = new WebStack(app, "WisentryWeb", { env, base, zone: dns.zone, imageTag });
  // Standalone (no reference to the stacks above); deployed by hand only: npx cdk deploy WisentryEval --exclusively
  const evals = new EvalStack(app, "WisentryEval", { env });
  // Sign-in (brick 8g). Standalone as well; deployed by hand only, after approval: npx cdk deploy WisentryAuth --exclusively
  const auth = new AuthStack(app, "WisentryAuth", { env });
  // CloudFront access logs (issue #93). Standalone; deployed by hand only, after approval:
  // npx cdk deploy WisentryLogs --exclusively -c distributionArn=<arn from the CloudFront console> -c alertEmail=<email>
  const distributionArn = app.node.tryGetContext("distributionArn") as string | undefined;
  const alertEmail = app.node.tryGetContext("alertEmail") as string | undefined;
  const logs = new LogsStack(app, "WisentryLogs", { env, distributionArn, alertEmail });
  return { dns, base, web, evals, auth, logs };
}
