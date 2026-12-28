import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as cr from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { applyHttpApiThrottling } from './http-api-throttle';

type ProductFaq = {
  question: string;
  answer: string;
};

type CatalogProduct = {
  id: string;
  scent: string;
  description: string;
  size: string;
  price: number;
  categories: string[];
  image: string;
  longDescription: string;
  olfactoryNotes: string[];
  recommendedSpaces: string[];
  occasions: string[];
  faqs: ProductFaq[];
  keywords: string[];
};

type ProductServiceProps = {
  originVerifySecret: cdk.SecretValue;
};

export class ProductService extends Construct {
  readonly httpApi: apigwv2.HttpApi;
  readonly priceLookup: lambda.IFunction;

  constructor(scope: Construct, id: string, props: ProductServiceProps) {
    super(scope, id);

    const catalog = loadCatalog();

    const table = new dynamodb.TableV2(this, 'Table', {
      partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
      billing: dynamodb.Billing.onDemand(),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const httpFn = this.serviceFunction('HttpFn', 'lambda/product/http.ts');
    const priceFn = this.serviceFunction('PriceFn', 'lambda/product/prices.ts');

    table.grantReadData(httpFn);
    table.grantReadData(priceFn);
    httpFn.addEnvironment('TABLE_NAME', table.tableName);
    httpFn.addEnvironment('ORIGIN_VERIFY_SECRET', props.originVerifySecret.unsafeUnwrap());
    priceFn.addEnvironment('TABLE_NAME', table.tableName);

    this.priceLookup = priceFn;

    const httpApi = new apigwv2.HttpApi(this, 'HttpApi');
    applyHttpApiThrottling(httpApi, 50, 100);
    const integration = new HttpLambdaIntegration('HttpIntegration', httpFn, {
      scopePermissionToRoute: false,
    });

    httpApi.addRoutes({
      path: '/api/products',
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });
    httpApi.addRoutes({
      path: '/api/products/{id}',
      methods: [apigwv2.HttpMethod.GET],
      integration,
    });

    this.httpApi = httpApi;
    this.seedTable(table, catalog);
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

  private seedTable(table: dynamodb.TableV2, catalog: CatalogProduct[]): void {
    const hash = createHash('sha256')
      .update(JSON.stringify(catalog))
      .digest('hex')
      .slice(0, 16);

    const requestItems = catalog.map((product, index) => ({
      PutRequest: {
        Item: {
          id: { S: product.id },
          scent: { S: product.scent },
          description: { S: product.description },
          size: { S: product.size },
          price: { N: String(product.price) },
          categories: { L: product.categories.map((name) => ({ S: name })) },
          image: { S: product.image },
          longDescription: { S: product.longDescription },
          olfactoryNotes: { L: product.olfactoryNotes.map((note) => ({ S: note })) },
          recommendedSpaces: { L: product.recommendedSpaces.map((space) => ({ S: space })) },
          occasions: { L: product.occasions.map((occasion) => ({ S: occasion })) },
          faqs: {
            L: product.faqs.map((faq) => ({
              M: {
                question: { S: faq.question },
                answer: { S: faq.answer },
              },
            })),
          },
          keywords: { L: product.keywords.map((keyword) => ({ S: keyword })) },
          sortOrder: { N: String(index) },
        },
      },
    }));

    const call: cr.AwsSdkCall = {
      service: 'dynamodb',
      action: 'BatchWriteItem',
      parameters: {
        RequestItems: {
          [table.tableName]: requestItems,
        },
      },
      physicalResourceId: cr.PhysicalResourceId.of(`product-seed-${hash}`),
    };

    new cr.AwsCustomResource(this, 'Seed', {
      onCreate: call,
      onUpdate: call,
      policy: cr.AwsCustomResourcePolicy.fromSdkCalls({
        resources: [table.tableArn],
      }),
      installLatestAwsSdk: false,
      timeout: cdk.Duration.minutes(2),
      logGroup: new logs.LogGroup(this, 'SeedLogs', {
        retention: logs.RetentionDays.ONE_WEEK,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });
  }
}

export function loadCatalog(): CatalogProduct[] {
  const catalogPath = join(__dirname, '..', '..', 'public', 'products.json');
  const data: unknown = JSON.parse(readFileSync(catalogPath, 'utf8'));

  if (!Array.isArray(data) || data.length === 0 || data.length > 25 || !data.every(isCatalogProduct)) {
    throw new Error('public/products.json deve ter de 1 a 25 produtos no formato esperado');
  }

  return data;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isProductFaq(value: unknown): value is ProductFaq {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const faq = value as Record<string, unknown>;
  return typeof faq.question === 'string' && typeof faq.answer === 'string';
}

function isCatalogProduct(value: unknown): value is CatalogProduct {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const product = value as Record<string, unknown>;
  return (
    typeof product.id === 'string' &&
    typeof product.scent === 'string' &&
    typeof product.description === 'string' &&
    typeof product.size === 'string' &&
    typeof product.price === 'number' &&
    isStringArray(product.categories) &&
    typeof product.image === 'string' &&
    typeof product.longDescription === 'string' &&
    isStringArray(product.olfactoryNotes) &&
    isStringArray(product.recommendedSpaces) &&
    isStringArray(product.occasions) &&
    Array.isArray(product.faqs) &&
    product.faqs.every(isProductFaq) &&
    isStringArray(product.keywords)
  );
}
