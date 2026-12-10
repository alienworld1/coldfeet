"use client";

import { useId, useRef } from "react";

export function ConfirmAction({
  label,
  description,
  onConfirm,
  disabled,
  destructive = false,
}: {
  label: string;
  description: string;
  onConfirm: () => void;
  disabled: boolean;
  destructive?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const details = useId();
  return (
    <>
      <button
        type="button"
        className={destructive ? "text-action action-danger" : "text-action"}
        disabled={disabled}
        onClick={() => dialog.current?.showModal()}
      >
        {label}
      </button>
      <dialog
        ref={dialog}
        className="confirmation"
        aria-labelledby={title}
        aria-describedby={details}
        onClose={(event) => {
          const confirmed = event.currentTarget.returnValue === "confirm";
          event.currentTarget.returnValue = "";
          if (confirmed) onConfirm();
        }}
      >
        <h1 id={title} className="section-heading">
          {label}?
        </h1>
        <p id={details} className="mt-2 text-sm text-muted">
          {description}
        </p>
        <form method="dialog" className="mt-5 flex flex-wrap justify-end gap-2">
          <button value="cancel" autoFocus className="action action-secondary">
            Cancel
          </button>
          <button value="confirm" className="action action-primary">
            {label}
          </button>
        </form>
      </dialog>
    </>
  );
}
