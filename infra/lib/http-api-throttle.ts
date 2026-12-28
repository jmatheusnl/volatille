import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';

/**
 * Configures stage-level throttling on the default stage of an HTTP API
 * without replacing the CDK-managed $default stage resource.
 */
export function applyHttpApiThrottling(
  httpApi: apigwv2.HttpApi,
  rateLimit: number,
  burstLimit: number,
): void {
  const defaultStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
  if (!defaultStage) {
    throw new Error('HTTP API default stage não encontrado para configurar throttling');
  }

  defaultStage.defaultRouteSettings = {
    throttlingRateLimit: rateLimit,
    throttlingBurstLimit: burstLimit,
  };
}
