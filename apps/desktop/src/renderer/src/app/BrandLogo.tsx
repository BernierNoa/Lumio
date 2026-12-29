import type { Provider } from '@lumio/protocol';
import { BRAND_ASSETS, PROVIDER_BRAND, brandOfModel } from './brands';

/** Logo décoratif : toujours accompagné du nom en toutes lettres. */
function BrandLogo({
  brand,
  className = 'size-3.5',
}: {
  brand: string | null;
  className?: string;
}) {
  const asset = brand ? BRAND_ASSETS.get(brand) : undefined;
  if (!asset) return null;
  if (!asset.mono)
    return (
      <img
        src={asset.url}
        alt=""
        aria-hidden
        draggable={false}
        data-brand={brand}
        className={`inline-block shrink-0 ${className}`}
      />
    );
  const mask = `url("${asset.url}") center / contain no-repeat`;
  return (
    <span
      aria-hidden
      data-brand={brand}
      className={`inline-block shrink-0 bg-fg ${className}`}
      style={{ mask, WebkitMask: mask }}
    />
  );
}

export function ProviderLogo({ provider, className }: { provider: Provider; className?: string }) {
  return <BrandLogo brand={PROVIDER_BRAND[provider]} className={className} />;
}

export function ModelLogo({
  model,
  provider,
  className,
}: {
  model: string | null | undefined;
  provider?: Provider;
  className?: string;
}) {
  return <BrandLogo brand={brandOfModel(model, provider)} className={className} />;
}
