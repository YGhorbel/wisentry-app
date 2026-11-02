import { App } from "aws-cdk-lib";
import { buildApp } from "../lib/app.js";
import { SETTINGS } from "../lib/settings.js";

const app = new App();
buildApp(app, { account: process.env.CDK_DEFAULT_ACCOUNT, region: SETTINGS.region });
