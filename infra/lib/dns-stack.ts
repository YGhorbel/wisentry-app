import { CfnOutput, Fn, Stack, type StackProps } from "aws-cdk-lib";
import * as route53 from "aws-cdk-lib/aws-route53";
import type { Construct } from "constructs";
import { SETTINGS } from "./settings.js";

/** Deployed first: its nameservers go into Namecheap before certificates can validate. */
export class DnsStack extends Stack {
  readonly zone: route53.PublicHostedZone;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    this.zone = new route53.PublicHostedZone(this, "Zone", { zoneName: SETTINGS.domain });
    new CfnOutput(this, "NameServers", {
      value: Fn.join(" ", this.zone.hostedZoneNameServers ?? []),
      description: "Paste these 4 nameservers into Namecheap (Domain > Nameservers > Custom DNS).",
    });
  }
}
