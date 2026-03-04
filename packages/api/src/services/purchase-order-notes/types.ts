import { z } from 'zod';

/**
 * SAP PO header text types.
 * F01 = Header Text (printed on PO sent to supplier)
 * F02 = Header Note (internal buyer memo)
 */
export const PO_TEXT_TYPES = {
  F01: 'Header Text',
  F02: 'Header Note',
} as const;

export const TextObjectTypeSchema = z
  .enum(['F01', 'F02'])
  .describe('SAP text object type: F01 (supplier-facing) or F02 (internal)');

export const LanguageSchema = z
  .string()
  .length(2)
  .toUpperCase()
  .describe('ISO 639-1 language code, e.g. EN');

export const CreatePONoteInputSchema = z.object({
  textObjectType: TextObjectTypeSchema,
  language: LanguageSchema,
  plainLongText: z.string().min(1),
});

export const UpdatePONoteInputSchema = z.object({
  plainLongText: z.string().min(1),
});

export const CreatePOItemNoteInputSchema = z.object({
  textObjectType: TextObjectTypeSchema,
  language: LanguageSchema,
  plainLongText: z.string().min(1),
});

export const UpdatePOItemNoteInputSchema = z.object({
  plainLongText: z.string().min(1),
});

export type CreatePONoteInput = z.infer<typeof CreatePONoteInputSchema>;
export type UpdatePONoteInput = z.infer<typeof UpdatePONoteInputSchema>;
export type CreatePOItemNoteInput = z.infer<typeof CreatePOItemNoteInputSchema>;
export type UpdatePOItemNoteInput = z.infer<typeof UpdatePOItemNoteInputSchema>;
