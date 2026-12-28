import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as snsSubscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { applyHttpApiThrottling } from './http-api-throttle';

type OrderingServiceProps = {
  eventBus: events.IEventBus;
  originVerifySecret: cdk.SecretValue;
};

export class OrderingService extends Construct {
  readonly httpApi: apigwv2.HttpApi;

  constructor(scope: Construct, id: string, props: OrderingServiceProps) {
    super(scope, id);

    const table = new dynamodb.TableV2(this, 'Table', {
      partitionKey: { name: 'orderId', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const dlq = new sqs.Queue(this, 'Dlq', {
      retentionPeriod: cdk.Duration.days(14),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const dlqAlarmTopic = new sns.Topic(this, 'DlqAlarmTopic');
    const alertEmail = process.env.ALERT_EMAIL?.trim();
    if (alertEmail) {
      dlqAlarmTopic.addSubscription(new snsSubscriptions.EmailSubscription(alertEmail));
    }

    const dlqAlarm = new cloudwatch.Alarm(this, 'DlqAlarm', {
      alarmDescription: 'Dispara quando há mensagens na DLQ de pedidos',
      metric: dlq.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(1),
        statistic: 'Maximum',
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    dlqAlarm.addAlarmAction(new cloudwatchActions.SnsAction(dlqAlarmTopic));

    const queue = new sqs.Queue(this, 'Queue', {
      visibilityTimeout: cdk.Duration.seconds(30),
      deadLetterQueue: {
        queue: dlq,
        maxReceiveCount: 3,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new events.Rule(this, 'CheckoutRequestedRule', {
      eventBus: props.eventBus,
      eventPattern: {
        source: ['volatille.basket'],
        detailType: ['CheckoutRequested'],
      },
      targets: [new targets.SqsQueue(queue)],
    });

    const consumerFn = this.serviceFunction('ConsumerFn', 'lambda/ordering/consumer.ts');
    const httpFn = this.serviceFunction('HttpFn', 'lambda/ordering/http.ts');

    table.grantWriteData(consumerFn);
    table.grantReadData(httpFn);
    consumerFn.addEnvironment('TABLE_NAME', table.tableName);
    httpFn.addEnvironment('TABLE_NAME', table.tableName);
    httpFn.addEnvironment('ORIGIN_VERIFY_SECRET', props.originVerifySecret.unsafeUnwrap());

    consumerFn.addEventSource(
      new SqsEventSource(queue, {
        batchSize: 10,
        reportBatchItemFailures: true,
      }),
    );

    const httpApi = new apigwv2.HttpApi(this, 'HttpApi');
    applyHttpApiThrottling(httpApi, 20, 40);
    const integration = new HttpLambdaIntegration('HttpIntegration', httpFn, {
      scopePermissionToRoute: false,
    });

    httpApi.addRoutes({
      path: '/api/orders/{id}',
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });

    this.httpApi = httpApi;
  }

  private serviceFunction(id: string, entry: string): NodejsFunction {
    return new NodejsFunction(this, id, {
      entry: join(__dirname, '..', entry),
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 128,
      timeout: cdk.Duration.seconds(10),
      logGroup: new logs.LogGroup(this, `${id}Logs`, {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
      bundling: {
        minify: true,
        target: 'node22',
      },
    });
  }
}
