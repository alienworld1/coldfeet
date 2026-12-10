"use client";

import { Snowflake } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function HoldButton({
  submit,
  disabled,
  busy = false,
}: {
  submit: () => void;
  disabled: boolean;
  busy?: boolean;
}) {
  const timer = useRef<number | null>(null);
  const pointerId = useRef<number | null>(null);
  const [holding, setHolding] = useState(false);

  function cancel() {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
    pointerId.current = null;
    setHolding(false);
  }

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  return (
    <button
      type="button"
      className="action action-primary hold-button"
      aria-label="Put it on ice"
      aria-describedby="hold-instructions"
      data-holding={holding}
      disabled={disabled}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointerId.current = event.pointerId;
        setHolding(true);
        timer.current = window.setTimeout(() => {
          cancel();
          submit();
        }, 1000);
      }}
      onPointerMove={(event) => {
        if (pointerId.current !== event.pointerId) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < box.left ||
          event.clientX > box.right ||
          event.clientY < box.top ||
          event.clientY > box.bottom
        )
          cancel();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onBlur={cancel}
      onClick={(event) => {
        if (event.detail === 0) submit();
      }}
    >
      <span>
        <Snowflake
          size={18}
          aria-hidden="true"
          className={busy ? "animate-spin" : undefined}
        />{" "}
        {busy
          ? "Putting it on ice…"
          : holding
            ? "Keep holding…"
            : "Put it on ice"}
      </span>
    </button>
  );
}
