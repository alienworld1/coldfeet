import { z } from "zod";

export const disclosureMask = z.strictObject({
  note: z.boolean(),
  amount: z.boolean(),
  address: z.boolean(),
  signature: z.boolean(),
});

export const withdrawalInput = z.strictObject({
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
});

export const publicationInput = withdrawalInput.extend({
  fields: disclosureMask,
  blindConsent: z.boolean(),
});

export const receiptInput = z.strictObject({
  fields: disclosureMask,
  kind: z.enum(["standard", "confession"]),
});

export type DisclosureMask = z.infer<typeof disclosureMask>;
export type PublicationInput = z.infer<typeof publicationInput>;
export type PublicationState = {
  revision: string | null;
  settings: (Omit<PublicationInput, "revision"> & { slug: string }) | null;
};
export type ReceiptInput = z.infer<typeof receiptInput>;
