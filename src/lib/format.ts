const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

export function money(value: string | null) {
  if (value === null) return "Unavailable";
  const numeric = Number(value);
  if (numeric !== 0 && Math.abs(numeric) < 0.000001)
    return `$${numeric.toExponential(3)}`;
  if (numeric !== 0 && Math.abs(numeric) < 1)
    return `$${numeric.toPrecision(5)}`;
  return usd.format(numeric);
}

export function percent(value: string) {
  if (/^-?0(?:\.0+)?$/.test(value)) return "0%";
  const numeric = Number(value);
  if (Math.abs(numeric) < 0.01)
    return value.startsWith("-") ? "Down <0.01%" : "Up <0.01%";
  return `${numeric > 0 ? "+" : ""}${new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(numeric)}%`;
}

export function clockLabel(
  seconds: number,
  showHours = seconds >= 3600,
): string {
  if (showHours) {
    return `${Math.floor(seconds / 3600)
      .toString()
      .padStart(2, "0")}:${clockLabel(seconds % 3600, false)}`;
  }
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
}

export function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-5)}`;
}
