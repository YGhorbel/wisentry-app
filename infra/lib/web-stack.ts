import { Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cf from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elb from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as logs from "aws-cdk-lib/aws-logs";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as ses from "aws-cdk-lib/aws-ses";
import type { Construct } from "constructs";
import type { BaseStack } from "./base-stack.js";
import { SETTINGS } from "./settings.js";

type WebProps = StackProps & { base: BaseStack; zone: route53.IPublicHostedZone; imageTag: string };

const WWW_REDIRECT = `function handler(event) {
  var req = event.request;
  if (req.headers.host && req.headers.host.value.indexOf("www.") === 0) {
    return { statusCode: 301, statusDescription: "Moved Permanently",
      headers: { location: { value: "https://${SETTINGS.domain}" + req.uri } } };
  }
  return req;
}`;

/** The website: email identity, Fargate service behind a CloudFront-only load balancer, and DNS records. */
export class WebStack extends Stack {
  constructor(scope: Construct, id: string, props: WebProps) {
    super(scope, id, props);
    const { base, zone } = props;
    const domain = SETTINGS.domain;
    const originHost = `origin.${domain}`;

    // Email: SES identity with automatic DKIM records, a custom MAIL FROM and a DMARC policy.
    const identity = new ses.EmailIdentity(this, "Email", {
      identity: ses.Identity.publicHostedZone(zone),
      mailFromDomain: `mail.${domain}`,
    });
    new route53.TxtRecord(this, "Dmarc", {
      zone,
      recordName: `_dmarc.${domain}`,
      // No rua= report address: a personal mailbox would be public in DNS (add a wisentry.us mailbox later).
      values: ["v=DMARC1; p=none"],
    });

    // App container: smallest Fargate size (0.25 vCPU / 0.5 GB) is enough for a marketing site plus the waitlist.
    const cluster = new ecs.Cluster(this, "Cluster", { vpc: base.vpc });
    const task = new ecs.FargateTaskDefinition(this, "Task", {
      cpu: 256,
      memoryLimitMiB: 512,
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.X86_64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
    });
    task.addContainer("web", {
      image: ecs.ContainerImage.fromEcrRepository(base.repo, props.imageTag),
      portMappings: [{ containerPort: 3000 }],
      logging: ecs.LogDrivers.awsLogs({
        streamPrefix: "web",
        logGroup: new logs.LogGroup(this, "Logs", { retention: logs.RetentionDays.ONE_MONTH }),
      }),
      environment: {
        DEPLOY_ENV: "production",
        AWS_REGION: this.region,
        DB_CLUSTER_ARN: base.db.clusterArn,
        DB_SECRET_ARN: base.db.secret!.secretArn,
        DB_NAME: SETTINGS.dbName,
        SES_FROM: SETTINGS.sesFrom,
        SES_REPLY_TO: SETTINGS.sesReplyTo,
      },
      secrets: {
        SLACK_WEBHOOK_URL: ecs.Secret.fromSecretsManager(base.appSecret, "SLACK_WEBHOOK_URL"),
        TURNSTILE_SECRET_KEY: ecs.Secret.fromSecretsManager(base.appSecret, "TURNSTILE_SECRET_KEY"),
        IP_HASH_SALT: ecs.Secret.fromSecretsManager(base.appSecret, "IP_HASH_SALT"),
      },
    });
    base.db.grantDataApiAccess(task.taskRole);
    identity.grantSendEmail(task.taskRole);

    const service = new ecs.FargateService(this, "Service", {
      cluster,
      taskDefinition: task,
      desiredCount: 1,
      assignPublicIp: true,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      circuitBreaker: { rollback: true },
    });

    // Load balancer: HTTPS, reachable only from CloudFront's origin-facing IP ranges.
    const albSg = new ec2.SecurityGroup(this, "AlbSg", { vpc: base.vpc, allowAllOutbound: true });
    const cloudfrontIps = ec2.PrefixList.fromLookup(this, "CloudFrontIps", {
      prefixListName: "com.amazonaws.global.cloudfront.origin-facing",
    });
    albSg.addIngressRule(ec2.Peer.prefixList(cloudfrontIps.prefixListId), ec2.Port.tcp(443), "CloudFront only");
    const alb = new elb.ApplicationLoadBalancer(this, "Alb", { vpc: base.vpc, internetFacing: true, securityGroup: albSg });
    // CloudFront forwards the viewer's Host (wisentry.us) and checks the origin certificate against it,
    // so the certificate must cover the public names as well as origin.wisentry.us.
    const originCert = new acm.Certificate(this, "OriginCert", {
      domainName: originHost,
      subjectAlternativeNames: [domain, `www.${domain}`],
      validation: acm.CertificateValidation.fromDns(zone),
    });
    alb.addListener("Https", { port: 443, certificates: [originCert], open: false }).addTargets("Web", {
      port: 3000,
      protocol: elb.ApplicationProtocol.HTTP,
      targets: [service],
      healthCheck: { path: "/", healthyHttpCodes: "200", interval: Duration.seconds(30) },
      deregistrationDelay: Duration.seconds(30),
    });
    new route53.ARecord(this, "OriginRecord", {
      zone,
      recordName: originHost,
      target: route53.RecordTarget.fromAlias(new targets.LoadBalancerTarget(alb)),
    });

    // CloudFront: caches only immutable build assets; pages go to the app so HTML and RSC responses never mix.
    const siteCert = new acm.Certificate(this, "SiteCert", {
      domainName: domain,
      subjectAlternativeNames: [`www.${domain}`],
      validation: acm.CertificateValidation.fromDns(zone),
    });
    // 60 s read timeout: a submit that wakes the paused database can take ~25 s.
    const origin = new origins.HttpOrigin(originHost, {
      protocolPolicy: cf.OriginProtocolPolicy.HTTPS_ONLY,
      readTimeout: Duration.seconds(60),
    });
    const forwardAll = new cf.OriginRequestPolicy(this, "ForwardAll", {
      headerBehavior: cf.OriginRequestHeaderBehavior.all("CloudFront-Viewer-Address"),
      cookieBehavior: cf.OriginRequestCookieBehavior.all(),
      queryStringBehavior: cf.OriginRequestQueryStringBehavior.all(),
    });
    const distribution = new cf.Distribution(this, "Cdn", {
      domainNames: [domain, `www.${domain}`],
      certificate: siteCert,
      priceClass: cf.PriceClass.PRICE_CLASS_100,
      httpVersion: cf.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin,
        viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cf.AllowedMethods.ALLOW_ALL,
        cachePolicy: cf.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: forwardAll,
        functionAssociations: [
          {
            eventType: cf.FunctionEventType.VIEWER_REQUEST,
            function: new cf.Function(this, "WwwRedirect", { code: cf.FunctionCode.fromInline(WWW_REDIRECT) }),
          },
        ],
      },
      additionalBehaviors: {
        "/_next/static/*": {
          origin,
          viewerProtocolPolicy: cf.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cf.CachePolicy.CACHING_OPTIMIZED,
        },
      },
    });
    for (const name of [domain, `www.${domain}`]) {
      const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(distribution));
      new route53.ARecord(this, `A-${name}`, { zone, recordName: name, target });
      new route53.AaaaRecord(this, `AAAA-${name}`, { zone, recordName: name, target });
    }
  }
}
