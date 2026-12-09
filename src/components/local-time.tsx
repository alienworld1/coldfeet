"use client";

import { useSyncExternalStore } from "react";

const subscribeToClock = () => () => {};

export function LocalTime({ value }: { value: string }) {
  const localized = useSyncExternalStore(
    subscribeToClock,
    () => true,
    () => false,
  );
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
        timeZone: localized ? undefined : "UTC",
      }).format(new Date(value))}
    </time>
  );
}
