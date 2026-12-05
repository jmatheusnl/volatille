#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { GithubOidcStack } from '../lib/github-oidc-stack';
import { InfraStack } from '../lib/infra-stack';

const app = new cdk.App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'sa-east-1' };

new InfraStack(app, 'InfraStack', { env });

new GithubOidcStack(app, 'GithubOidcStack', {
  env,
  repository: 'jmatheusnl/volatille',
  branch: 'main',
});
