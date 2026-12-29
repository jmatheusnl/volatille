import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { InfraStack } from '../lib/infra-stack';

describe('InfraStack', () => {
  const app = new cdk.App();
  const stack = new InfraStack(app, 'TestInfraStack');
  const template = Template.fromStack(stack);

  test('cria bucket do site privado com bloqueio de acesso público', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  test('cria tabelas DynamoDB para product, basket (com TTL) e ordering', () => {
    template.resourceCountIs('AWS::DynamoDB::GlobalTable', 3);

    template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      TimeToLiveSpecification: {
        AttributeName: 'expiresAt',
        Enabled: true,
      },
    });

    template.hasResourceProperties('AWS::DynamoDB::GlobalTable', {
      KeySchema: [{ AttributeName: 'orderId', KeyType: 'HASH' }],
    });
  });

  test('cria HTTP APIs para os quatro serviços', () => {
    template.resourceCountIs('AWS::ApiGatewayV2::Api', 4);
  });

  test('configura EventBus, regra CheckoutRequested e fila SQS com DLQ', () => {
    template.resourceCountIs('AWS::Events::EventBus', 1);

    template.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        source: ['volatille.basket'],
        'detail-type': ['CheckoutRequested'],
      },
    });

    template.hasResourceProperties('AWS::SQS::Queue', {
      VisibilityTimeout: 30,
      RedrivePolicy: Match.objectLike({
        maxReceiveCount: 3,
      }),
    });

    template.hasResourceProperties('AWS::SQS::Queue', {
      MessageRetentionPeriod: 1209600,
    });
  });

  test('configura consumidor de pedidos com ReportBatchItemFailures e Lambdas Node 22 ARM64', () => {
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      BatchSize: 10,
      FunctionResponseTypes: ['ReportBatchItemFailures'],
    });

    const functions = template.findResources('AWS::Lambda::Function', {
      Properties: {
        Runtime: 'nodejs22.x',
        Architectures: ['arm64'],
      },
    });

    expect(Object.keys(functions).length).toBeGreaterThanOrEqual(5);
  });

  test('cria distribuição CloudFront com comportamentos para site e /api/*', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: 'index.html',
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: 'redirect-to-https',
        }),
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({ PathPattern: '/api/products*' }),
          Match.objectLike({ PathPattern: '/api/basket*' }),
          Match.objectLike({ PathPattern: '/api/orders*' }),
          Match.objectLike({ PathPattern: '/api/search*' }),
          Match.objectLike({ PathPattern: '/api/chat*' }),
        ]),
      }),
    });

    template.hasOutput('SiteUrl', {});
  });

  test('protege acesso direto às APIs com Secrets Manager, custom header no CloudFront e env nas Lambdas HTTP', () => {
    template.resourceCountIs('AWS::SecretsManager::Secret', 1);

    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        Origins: Match.arrayWith([
          Match.objectLike({
            OriginCustomHeaders: Match.arrayWith([
              Match.objectLike({
                HeaderName: 'x-origin-verify',
              }),
            ]),
          }),
        ]),
      }),
    });

    const httpLambdasWithSecret = template.findResources('AWS::Lambda::Function', {
      Properties: {
        Environment: {
          Variables: Match.objectLike({
            ORIGIN_VERIFY_SECRET: Match.anyValue(),
          }),
        },
      },
    });

    expect(Object.keys(httpLambdasWithSecret)).toHaveLength(5);
  });

  test('configura política de cabeçalhos de segurança no CloudFront com CSP para YouTube e Google Fonts', () => {
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          ContentSecurityPolicy: Match.objectLike({
            ContentSecurityPolicy: Match.stringLikeRegexp(
              'https://fonts\\.googleapis\\.com.*https://fonts\\.gstatic\\.com.*https://www\\.youtube\\.com',
            ),
            Override: true,
          }),
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ReferrerPolicy: {
            ReferrerPolicy: 'strict-origin-when-cross-origin',
            Override: true,
          },
          StrictTransportSecurity: {
            AccessControlMaxAgeSec: 31536000,
            IncludeSubdomains: true,
            Override: true,
          },
        }),
      }),
    });

    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        DefaultCacheBehavior: Match.objectLike({
          ResponseHeadersPolicyId: Match.anyValue(),
        }),
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: '/api/products*',
            ResponseHeadersPolicyId: Match.anyValue(),
          }),
          Match.objectLike({
            PathPattern: '/api/basket*',
            ResponseHeadersPolicyId: Match.anyValue(),
          }),
          Match.objectLike({
            PathPattern: '/api/orders*',
            ResponseHeadersPolicyId: Match.anyValue(),
          }),
          Match.objectLike({
            PathPattern: '/api/search*',
            ResponseHeadersPolicyId: Match.anyValue(),
          }),
          Match.objectLike({
            PathPattern: '/api/chat*',
            ResponseHeadersPolicyId: Match.anyValue(),
          }),
        ]),
      }),
    });
  });

  test('configura ChatFn com timeout de 30 s, maxTokens 700 e rota POST /api/chat', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 30,
      Environment: {
        Variables: Match.objectLike({
          CHAT_MODEL_ID: 'global.anthropic.claude-haiku-4-5-20251001-v1:0',
          MAX_TOKENS: '700',
        }),
      },
    });

    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /api/chat',
    });
  });

  test('configura throttling no stage padrão das quatro HTTP APIs', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: {
        ThrottlingRateLimit: 50,
        ThrottlingBurstLimit: 100,
      },
    });

    const writeApiStages = template.findResources('AWS::ApiGatewayV2::Stage', {
      Properties: {
        StageName: '$default',
        DefaultRouteSettings: {
          ThrottlingRateLimit: 20,
          ThrottlingBurstLimit: 40,
        },
      },
    });

    expect(Object.keys(writeApiStages)).toHaveLength(2);

    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: {
        ThrottlingRateLimit: 10,
        ThrottlingBurstLimit: 20,
      },
    });
  });

  test('cria alarme CloudWatch para a DLQ com notificação via SNS', () => {
    template.resourceCountIs('AWS::SNS::Topic', 1);

    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'ApproximateNumberOfMessagesVisible',
      Namespace: 'AWS/SQS',
      Threshold: 1,
      EvaluationPeriods: 1,
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      TreatMissingData: 'notBreaching',
      AlarmActions: [Match.objectLike({ Ref: Match.stringLikeRegexp('OrderingDlqAlarmTopic') })],
    });
  });
});
