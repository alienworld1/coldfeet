import { type DisclosureField, disclosureFields } from "@/lib/sharing";
import type { DisclosureMask } from "@/server/sharing-input";

const privateFields = Object.keys(disclosureFields) as DisclosureField[];
const none: DisclosureMask = {
  note: false,
  amount: false,
  address: false,
  signature: false,
};

export function readDisclosure(fields: FormData): DisclosureMask {
  return {
    note: fields.has("note"),
    amount: fields.has("amount"),
    address: fields.has("address"),
    signature: fields.has("signature"),
  };
}

export function DisclosureOptions({
  available,
  defaults = none,
}: {
  available: DisclosureMask;
  defaults?: DisclosureMask;
}) {
  if (!privateFields.some((field) => available[field])) return null;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold">
        Include private fields
      </legend>
      {privateFields.map(
        (field) =>
          (available[field] || defaults[field]) && (
            <label
              key={field}
              className="flex min-h-8 items-center gap-2 text-sm"
            >
              <input
                type="checkbox"
                name={field}
                defaultChecked={defaults[field]}
              />
              {disclosureFields[field]}
            </label>
          ),
      )}
    </fieldset>
  );
}
