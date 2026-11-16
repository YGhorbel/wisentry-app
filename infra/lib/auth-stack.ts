import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import type { Construct } from "constructs";

/** Where Cognito may send a signed-in browser back to, and where a sign-out may land. The site first, localhost for development. */
export const AUTH_CALLBACK_URLS = ["https://wisentry.us/api/auth/callback", "http://localhost:3000/api/auth/callback"] as const;
export const AUTH_LOGOUT_URLS = ["https://wisentry.us/", "http://localhost:3000/"] as const;

/**
 * Sign-in for founders (brick 8g, decision D3): an Amazon Cognito user pool with email sign-in and the hosted sign-in page (so no sign-in screen to build),
 * and one public app client using the authorization-code flow with PKCE (no client secret to store). Standalone on purpose, like the eval stack: it
 * imports nothing from the live stacks and CI never deploys it (deploy.yml deploys WisentryWeb only). Deploy by hand, after approval:
 * `npx cdk deploy WisentryAuth --exclusively`. Cost: Cognito's free tier covers the first 10,000 monthly active users; the default email sender is limited to
 * 50 messages a day, which is enough for the pilot and is replaced by SES before real launch.
 */
export class AuthStack extends Stack {
  readonly pool: cognito.UserPool;
  readonly client: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    this.pool = new cognito.UserPool(this, "Founders", {
      userPoolName: "wisentry-founders",
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: false } },
      passwordPolicy: { minLength: 12, requireLowercase: true, requireUppercase: true, requireDigits: true, requireSymbols: false },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN, // the users are the product's data: never deleted with the stack
    });
    this.client = this.pool.addClient("Web", {
      userPoolClientName: "wisentry-web",
      generateSecret: false, // a public client: the code is bound to the browser by PKCE, not by a secret
      authFlows: {}, // no password flows through our own code: only the hosted page
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [...AUTH_CALLBACK_URLS],
        logoutUrls: [...AUTH_LOGOUT_URLS],
      },
      supportedIdentityProviders: [cognito.UserPoolClientIdentityProvider.COGNITO],
      preventUserExistenceErrors: true,
      idTokenValidity: Duration.hours(1),
      accessTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
      enableTokenRevocation: true,
    });
    const domain = this.pool.addDomain("Hosted", { cognitoDomain: { domainPrefix: `wisentry-founders-${this.account}` } });
    new CfnOutput(this, "Issuer", { value: `https://cognito-idp.${this.region}.amazonaws.com/${this.pool.userPoolId}`, description: "COGNITO_ISSUER" });
    new CfnOutput(this, "ClientId", { value: this.client.userPoolClientId, description: "COGNITO_CLIENT_ID" });
    new CfnOutput(this, "HostedDomain", { value: domain.baseUrl(), description: "COGNITO_DOMAIN" });
  }
}
