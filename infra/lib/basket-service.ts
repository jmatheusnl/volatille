import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Construct } from 'constructs';
import { applyHttpApiThrottling } from './http-api-throttle';

type BasketServiceProps = {
  priceLookup: lambda.IFunction;
  eventBus: events.IEventBus;
  originVerifySecret: cdk.SecretValue;
};

export class BasketService extends Construct {
  readonly httpApi: apigwv2.HttpApi;

  constructor(scope: Construct, id: string, props: BasketServiceProps) {
    super(scope, id);

    const table = new dynamodb.TableV2(this, 'Table', {
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      timeToLiveAttribute: 'expiresAt',
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const httpFn = new NodejsFunction(this, 'HttpFn', {
      entry: join(__dirname, '..', 'lambda/basket/http.ts'),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 128,
      timeout: cdk.Duration.seconds(10),
      logGroup: new logs.LogGroup(this, 'HttpFnLogs', {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
      bundling: {
        minify: true,
        target: 'node22',
      },
    });

    table.grantReadWriteData(httpFn);
    props.priceLookup.grantInvoke(httpFn);
    props.eventBus.grantPutEventsTo(httpFn);
    httpFn.addEnvironment('TABLE_NAME', table.tableName);
    httpFn.addEnvironment('PRICE_LOOKUP_FUNCTION_NAME', props.priceLookup.functionName);
    httpFn.addEnvironment('EVENT_BUS_NAME', props.eventBus.eventBusName);
    httpFn.addEnvironment('ORIGIN_VERIFY_SECRET', props.originVerifySecret.unsafeUnwrap());

    const httpApi = new apigwv2.HttpApi(this, 'HttpApi');
    applyHttpApiThrottling(httpApi, 20, 40);
    const integration = new HttpLambdaIntegration('HttpIntegration', httpFn, {
      scopePermissionToRoute: false,
    });

    httpApi.addRoutes({
      path: '/api/basket/{id}',
      methods: [
        apigwv2.HttpMethod.GET,
        apigwv2.HttpMethod.PUT,
        apigwv2.HttpMethod.DELETE,
      ],
      integration,
    });

    httpApi.addRoutes({
      path: '/api/basket/{id}/checkout',
      methods: [apigwv2.HttpMethod.POST],
      integration,
    });

    this.httpApi = httpApi;
  }
}
