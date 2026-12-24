export const shopSetupGuideActiveKey = (merchantId: string) =>
  `mystore:shop-setup-guide:${merchantId}:active`;

export const shopSetupGuideStepKey = (merchantId: string, step: string) =>
  `mystore:shop-setup-guide:${merchantId}:${step}`;
