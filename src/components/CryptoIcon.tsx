import React, { useEffect, useState } from 'react';

export interface CryptoIconProps {
  symbol: string;
  size?: number;
  className?: string;
}

const SYMBOL_ALIASES: Record<string, string> = {
  ETH2: 'eth',
  WETH: 'weth',
  STETH: 'steth',
  CGLD: 'celo',
  REPV2: 'rep',
  RENDER: 'rndr',
};

export function getCryptoIconPath(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  const mapped = SYMBOL_ALIASES[clean] ?? clean.toLowerCase();
  const safeSlug = mapped.replace(/[^a-z0-9-]/g, '');
  return `/crypto-icons/${safeSlug || 'btc'}.svg`;
}

export const CryptoIcon: React.FC<CryptoIconProps> = ({
  symbol,
  size = 32,
  className = '',
}) => {
  const clean = symbol.trim().toUpperCase() || '?';
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [clean]);

  if (hasError) {
    return (
      <div
        className={`lt-badge-info rounded-xl flex items-center justify-center font-display text-xs font-extrabold shrink-0 ${className}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        {clean.substring(0, 3)}
      </div>
    );
  }

  return (
    <div
      className={`rounded-full flex items-center justify-center shrink-0 overflow-hidden ${className}`}
      style={{ width: size, height: size }}
    >
      <img
        src={getCryptoIconPath(clean)}
        alt={clean}
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={() => setHasError(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
};
