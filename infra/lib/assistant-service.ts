import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { applyHttpApiThrottling } from './http-api-throttle';

type AssistantServiceProps = {
  originVerifySecret: cdk.SecretValue;
};

const COHERE_EMBED_MODEL_ID = 'cohere.embed-multilingual-v3';

export class AssistantService extends Construct {
  readonly httpApi: apigwv2.HttpApi;

  constructor(scope: Construct, id: string, props: AssistantServiceProps) {
    super(scope, id);

    const searchFn = new NodejsFunction(this, 'SearchFn', {
      entry: join(__dirname, '..', 'lambda/assistant/search.ts'),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 128,
      timeout: cdk.Duration.seconds(10),
      logGroup: new logs.LogGroup(this, 'SearchFnLogs', {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
      bundling: {
        minify: true,
        target: 'node22',
      },
      environment: {
        ORIGIN_VERIFY_SECRET: props.originVerifySecret.unsafeUnwrap(),
        EMBEDDING_MODEL_ID: COHERE_EMBED_MODEL_ID,
        MIN_SIMILARITY: '0.38',
        MAX_RESULTS: '4',
      },
    });

    searchFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [
          `arn:aws:bedrock:${cdk.Aws.REGION}::foundation-model/${COHERE_EMBED_MODEL_ID}`,
        ],
      }),
    );

    const httpApi = new apigwv2.HttpApi(this, 'HttpApi');
    // Throttling mais restritivo para proteger chamadas pagas ao Bedrock
    applyHttpApiThrottling(httpApi, 10, 20);

    const searchIntegration = new HttpLambdaIntegration('SearchIntegration', searchFn, {
      scopePermissionToRoute: false,
    });

    httpApi.addRoutes({
      path: '/api/search',
      methods: [apigwv2.HttpMethod.GET],
      integration: searchIntegration,
    });

    this.httpApi = httpApi;
  }
}
