import { z } from "zod";

export const disclosureMask = z.strictObject({
  note: z.boolean(),
  amount: z.boolean(),
  address: z.boolean(),
  signature: z.boolean(),
});

export const publicationInput = z.strictObject({
  fields: disclosureMask,
  blindConsent: z.boolean(),
});

export const receiptInput = z.strictObject({
  fields: disclosureMask,
  kind: z.enum(["standard", "confession"]),
});

export type DisclosureMask = z.infer<typeof disclosureMask>;
export type PublicationInput = z.infer<typeof publicationInput>;
export type PublicationSettings = PublicationInput & { slug: string };
export type ReceiptInput = z.infer<typeof receiptInput>;
