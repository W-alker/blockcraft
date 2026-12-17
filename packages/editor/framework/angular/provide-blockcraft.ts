import {
  EnvironmentProviders,
  InjectionToken,
  Provider,
  Type,
  makeEnvironmentProviders,
} from '@angular/core';
import {
  BLOCK_CREATOR_SERVICE_TOKEN,
  DOC_ADAPTER_SERVICE_TOKEN,
  DOC_FILE_SERVICE_TOKEN,
  DOC_LINK_PREVIEWER_SERVICE_TOKEN,
  DOC_MESSAGE_SERVICE_TOKEN,
  DOC_WEATHER_SERVICE_TOKEN,
} from './host-service-tokens';
import {BLOCK_EXPANSION_HOST} from '../doc/view/block-expansion-host';

type TokenValue<T> = T extends InjectionToken<infer V> ? V : never;

export type BlockCraftServiceProvider<T> =
  | Type<T>
  | {useClass: Type<T>}
  | {useValue: T}
  | {useFactory: (...args: any[]) => T; deps?: any[]}
  | {useExisting: any};

export interface BlockCraftProviderOptions {
  fileService?: BlockCraftServiceProvider<TokenValue<typeof DOC_FILE_SERVICE_TOKEN>>;
  messageService?: BlockCraftServiceProvider<TokenValue<typeof DOC_MESSAGE_SERVICE_TOKEN>>;
  blockCreator?: BlockCraftServiceProvider<TokenValue<typeof BLOCK_CREATOR_SERVICE_TOKEN>>;
  adapterService?: BlockCraftServiceProvider<TokenValue<typeof DOC_ADAPTER_SERVICE_TOKEN>>;
  linkPreviewer?: BlockCraftServiceProvider<TokenValue<typeof DOC_LINK_PREVIEWER_SERVICE_TOKEN>>;
  weatherService?: BlockCraftServiceProvider<TokenValue<typeof DOC_WEATHER_SERVICE_TOKEN>>;
  expansionHost?: BlockCraftServiceProvider<TokenValue<typeof BLOCK_EXPANSION_HOST>>;
  /** Additional host-specific providers (e.g. LINK_BLOCK_RESOLVER or custom loggers). */
  providers?: Provider[];
}

function toProvider<T>(
  token: InjectionToken<T>,
  spec: BlockCraftServiceProvider<T>,
): Provider {
  if (typeof spec === 'function') {
    return {provide: token, useClass: spec};
  }
  if ('useValue' in spec) {
    return {provide: token, useValue: spec.useValue};
  }
  if ('useFactory' in spec) {
    return {provide: token, useFactory: spec.useFactory, deps: spec.deps};
  }
  if ('useExisting' in spec) {
    return {provide: token, useExisting: spec.useExisting};
  }
  return {provide: token, useClass: spec.useClass};
}

/**
 * Returns plain Angular `Provider[]` for BlockCraft host service tokens.
 * Use this inside component-scoped `@Component({ providers: [...] })` arrays.
 */
export function provideBlockCraftProviders(
  options: BlockCraftProviderOptions = {},
): Provider[] {
  const providers: Provider[] = [];
  if (options.fileService) {
    providers.push(toProvider(DOC_FILE_SERVICE_TOKEN, options.fileService));
  }
  if (options.messageService) {
    providers.push(toProvider(DOC_MESSAGE_SERVICE_TOKEN, options.messageService));
  }
  if (options.blockCreator) {
    providers.push(toProvider(BLOCK_CREATOR_SERVICE_TOKEN, options.blockCreator));
  }
  if (options.adapterService) {
    providers.push(toProvider(DOC_ADAPTER_SERVICE_TOKEN, options.adapterService));
  }
  if (options.linkPreviewer) {
    providers.push(toProvider(DOC_LINK_PREVIEWER_SERVICE_TOKEN, options.linkPreviewer));
  }
  if (options.weatherService) {
    providers.push(toProvider(DOC_WEATHER_SERVICE_TOKEN, options.weatherService));
  }
  if (options.expansionHost) {
    providers.push(toProvider(BLOCK_EXPANSION_HOST, options.expansionHost));
  }
  if (options.providers?.length) {
    providers.push(...options.providers);
  }
  return providers;
}

/**
 * Functional Angular 20 environment provider helper for registering BlockCraft
 * host services in `bootstrapApplication` or route `providers`.
 */
export function provideBlockCraft(
  options: BlockCraftProviderOptions = {},
): EnvironmentProviders {
  return makeEnvironmentProviders(provideBlockCraftProviders(options));
}
