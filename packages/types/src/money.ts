export const DEFAULT_TAX_RATE_BPS = 800; // 8.00%

export function parsePriceToCents(price: string | number, decimalPlaces = 2): number {
  const raw = typeof price === "number" ? price.toFixed(decimalPlaces) : price.trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid monetary amount: "${price}"`);
  }

  const negative = raw.startsWith("-");
  const unsigned = negative ? raw.slice(1) : raw;
  const [wholePart = "0", fracPart = ""] = unsigned.split(".");
  const paddedFrac = (fracPart + "0".repeat(decimalPlaces)).slice(0, decimalPlaces);
  const scale = 10 ** decimalPlaces;
  const cents = Number(wholePart) * scale + Number(paddedFrac || "0");
  return negative ? -cents : cents;
}

export function centsToDecimalString(cents: number, decimalPlaces = 2): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const scale = 10 ** decimalPlaces;
  const whole = Math.floor(abs / scale);
  if (decimalPlaces === 0) {
    return `${negative ? "-" : ""}${whole}`;
  }
  const frac = String(abs % scale).padStart(decimalPlaces, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
}

export function calculateTaxCents(
  subtotalCents: number,
  taxRateBps: number,
  taxInclusive = false,
): number {
  if (taxRateBps <= 0 || subtotalCents <= 0) return 0;
  if (taxInclusive) {
    return Math.round((subtotalCents * taxRateBps) / (10000 + taxRateBps));
  }
  return Math.round((subtotalCents * taxRateBps) / 10000);
}

export function formatCurrency(
  amount: number | string,
  currency = "USD",
  locale = "en-US",
  isCents = false,
): string {
  const value =
    typeof amount === "string"
      ? parsePriceToCents(amount) / 100
      : isCents
        ? amount / 100
        : amount;

  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
  }).format(value);
}
